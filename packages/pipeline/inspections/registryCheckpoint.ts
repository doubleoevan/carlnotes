import type { PackageEcosystem } from "@carlnotes/contracts/inspectionPackageChanges"
import { db } from "@carlnotes/db"
import { inspectionSteps, inspections } from "@carlnotes/db/schema/inspections"
import { and, eq, gt, like, sql } from "drizzle-orm"
import { appendItems } from "./appendItems"
import type { PackageChangeRead } from "./packageChangeFinder"
import type { PackageChangeList } from "./packageChangeList"
import type { PackageDependency } from "./packageDependencies"
import {
	type PackageReleaseEvidence,
	type ReleaseEnginesReader,
	restoreReleaseEnginesReader,
} from "./packageReleaseEvidence"

const PACKAGES_PER_STEP = 10
type ReplacementRead = [string, PackageReleaseEvidence | null]
type RegistryBatch = PackageChangeList & {
	finished: {
		packageName: string
		dependencies: { installedPackageVersion: string; engines?: ReleaseEnginesReader["savedVersions"] }[]
	}[]
	replacements: ReplacementRead[]
	outageReason?: string
	hasEvidence: boolean
}
type RegistryRead = {
	ecosystem: PackageEcosystem
	checkedPackages: [string, PackageDependency[]][]
	packageChangeRead: PackageChangeRead
	packageChangeList: PackageChangeList
	result: { hasEvidence: boolean }
	replacements: Map<string, PackageReleaseEvidence | null>
	outage: { reason?: string }
}

function registryStepPrefix({ ecosystem, checkedPackages, packageChangeRead }: RegistryRead, commitSha: string) {
	// Bind the completed prefix to the exact ordered inputs, including partial manifest reads.
	const digest = new Bun.CryptoHasher("sha256").update(
		JSON.stringify([commitSha, packageChangeRead.asOf, packageChangeRead.isPrivate]),
	)
	// Include every selected workspace and its sites.
	for (const [packageName, dependencies] of checkedPackages) {
		digest.update(packageName)
		for (const { installedPackageVersion, workspace, declarationPath, lockCommit, packageCallSites } of dependencies) {
			digest.update(JSON.stringify([installedPackageVersion, workspace, declarationPath, lockCommit, packageCallSites]))
		}
	}
	// Keep private names out of the key.
	return `registry:1:${ecosystem}:${digest.digest("hex")}:`
}

function restoreRegistryBatch(read: RegistryRead, start: number, batch: RegistryBatch) {
	const { packageChangeList, checkedPackages, replacements, outage, result } = read
	// Restore each workspace's normalized release and runtime checks before grouping changes.
	for (const [index, finished] of batch.finished.entries()) {
		const checked = checkedPackages[start + index]
		if (!checked || checked[0] !== finished.packageName || checked[1].length !== finished.dependencies.length) {
			throw new Error("Registry checkpoint does not match the pinned package list")
		}
		// Match workspaces in declaration order.
		for (const [position, dependency] of checked[1].entries()) {
			const saved = finished.dependencies[position]
			if (!saved) {
				throw new Error("Missing registry checkpoint dependency")
			}
			// Rebuild the lookup without keeping every release.
			dependency.installedPackageVersion = saved.installedPackageVersion
			if (saved.engines) {
				dependency.readReleaseEngines = restoreReleaseEnginesReader(saved.engines)
			}
		}
	}
	// Keep the original order, budget, replacement cache and outage policy.
	appendItems(packageChangeList.packageChanges, batch.packageChanges)
	appendItems(packageChangeList.packageCoverageGaps, batch.packageCoverageGaps)
	packageChangeList.remainingSteps = batch.remainingSteps
	result.hasEvidence = batch.hasEvidence
	outage.reason = batch.outageReason
	// Restore shared replacement reads.
	for (const [name, evidence] of batch.replacements) {
		replacements.set(name, evidence)
	}
	return start + batch.finished.length
}

type Scope = NonNullable<PackageChangeRead["registryCheckpoint"]>

async function resumePackages(read: RegistryRead, { inspectionId, topicId }: Scope, prefix: string) {
	// Resume only a contiguous series of encrypted batches from this attempt's pinned inputs.
	let start = 0
	let previousKey = prefix
	const { stepKey, payload } = inspectionSteps
	while (start < read.checkedPackages.length) {
		// Bound the number of encrypted payloads read at once.
		const batches = await db
			.select({ stepKey, payload })
			.from(inspectionSteps)
			.where(
				and(
					eq(inspectionSteps.inspectionId, inspectionId),
					eq(inspectionSteps.topicId, topicId),
					// Stay inside this registry and commit.
					like(stepKey, `${prefix}%`),
					gt(stepKey, previousKey),
				),
			)
			.orderBy(stepKey)
			.limit(10)
		// Reject a missing batch before appending later results.
		for (const row of batches) {
			if (row.stepKey !== prefix + String(start).padStart(4, "0")) {
				throw new Error("Missing registry checkpoint batch")
			}
			start = restoreRegistryBatch(read, start, row.payload as RegistryBatch)
			previousKey = row.stepKey
		}
		// Stop at the end of the saved prefix.
		if (batches.length < 10) {
			break
		}
	}
	return start
}

async function storeBatch({ inspectionId, topicId, commitSha }: Scope, stepKey: string, batch: RegistryBatch) {
	// Guard the encrypted insert against a closed Inspection or a competing attempt at this offset.
	const saved = await db.execute(sql`insert into ${inspectionSteps} (inspection_id,topic_id,step_key,revision,payload)
 select id,topic_id,${stepKey},0,${sql.param(batch, inspectionSteps.payload)}
 from ${inspections} where id=${inspectionId} and topic_id=${topicId} and commit_sha=${commitSha}
 and status='running' and findings_written_at is null
 on conflict do nothing returning step_key`)
	if (!saved.rows.length) {
		throw new Error("Inspection registry checkpoint changed")
	}
}

/** Persist batches of completed packages, excluding any partially read package on cancellation. */
export async function resumeRegistryRead(read: RegistryRead) {
	const scope = read.packageChangeRead.registryCheckpoint
	if (!scope || !read.checkedPackages.length) {
		return
	}
	// Leave gaps produced before the registry loop to the manifest and list checks.
	const prefix = registryStepPrefix(read, scope.commitSha)
	let start = await resumePackages(read, scope, prefix)
	const { packageChangeList, checkedPackages, result, replacements, outage } = read
	const { packageCoverageGaps, packageChanges } = packageChangeList
	let changeStart = packageChanges.length
	let gapStart = packageCoverageGaps.length
	let replacementStart = replacements.size
	let completed = start
	// Snapshot only the ends of completed lists until a flush.
	function completedBoundary() {
		return {
			changes: packageChanges.length,
			gaps: packageCoverageGaps.length,
			replacements: replacements.size,
			remainingSteps: packageChangeList.remainingSteps,
			hasEvidence: result.hasEvidence,
			outageReason: outage.reason,
		}
	}
	// Keep a boundary only when there is unwritten work.
	let boundary: ReturnType<typeof completedBoundary> | undefined
	async function flush() {
		if (!boundary || !scope) {
			return
		}
		// Write only the changes, gaps and new replacement evidence in this batch.
		const finished = checkedPackages.slice(start, completed).map(([packageName, dependencies]) => ({
			packageName,
			dependencies: dependencies.map(({ installedPackageVersion, readReleaseEngines }) => ({
				installedPackageVersion,
				engines: readReleaseEngines?.savedVersions,
			})),
		}))
		// Exclude later partial results, including an interrupted replacement.
		await storeBatch(scope, prefix + String(start).padStart(4, "0"), {
			finished,
			packageChanges: packageChanges.slice(changeStart, boundary.changes),
			packageCoverageGaps: packageCoverageGaps.slice(gapStart, boundary.gaps),
			replacements: [...replacements].slice(replacementStart, boundary.replacements),
			// Carry the cumulative budget and lookup state.
			remainingSteps: boundary.remainingSteps,
			hasEvidence: boundary.hasEvidence,
			outageReason: boundary.outageReason,
		})
		// Advance after the write succeeds.
		start = completed
		changeStart = boundary.changes
		gapStart = boundary.gaps
		replacementStart = boundary.replacements
		boundary = undefined
	}
	return {
		start,
		flush,
		async finishPackage() {
			// Record the boundary before a later package can fail partway through its workspaces.
			completed++
			boundary = completedBoundary()
			if (completed - start === PACKAGES_PER_STEP) {
				await flush()
			}
		},
	}
}
