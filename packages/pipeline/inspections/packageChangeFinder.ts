import { posix } from "node:path"
import {
	type InspectionPackageChange,
	type PackageCoverageGap,
	type PackageEcosystem,
	selectInspectionPackageChanges,
} from "@carlnotes/contracts/inspectionPackageChanges"
import type { SourceReaderPackageManifest } from "@carlnotes/contracts/sourceReader"
import { closedInspectionPass } from "@carlnotes/db/inspectionDispatchLimits"
import { reportErrorName } from "@carlnotes/server/monitoring"
import type { GoModuleEvidenceReader } from "./goModuleEvidence"
import { loadGoModuleChanges } from "./goPackageChanges"
import type { InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
import { recordDecision } from "./inspectionDecisions"
import type { InspectionFinderOptions } from "./inspectionFinder"
import { readInspectionSource } from "./inspectionSourceReader"
import type { MavenCentralReader } from "./mavenCentralReader"
import { loadMavenPackageChanges } from "./mavenPackageChanges"
import type { MavenEvidenceReader } from "./mavenPackageEvidence"
import { loadNpmPackageChanges } from "./npmPackageChanges"
import { groupPackageChanges } from "./packageChangeCandidates"
import { listReportedGaps } from "./packageCoverage"
import { type PackageDependency, readDependencies } from "./packageDependencies"
import { isCargoManifest, isJvmBuildFile, isPackageManifestPath } from "./packageManifestPaths"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import type { PerformanceSite } from "./packageReplacementReviews"
import { createPackagistRegistry, type PackagistEvidenceReader } from "./packagistRegistry"
import { loadPythonPackageChanges } from "./pythonPackageChanges"
import type { PythonEvidenceReader } from "./pythonRegistry"
import { rankPackageFeatureAdoptions, readSavedRanking } from "./rankPackageFeatureAdoptions"
import { loadRegistryPackageChanges } from "./registryPackageChanges"
import { UNVERIFIED_CRATE_REASON } from "./rustDependencies"
import { createCratesIoRegistry, type RustEvidenceReader } from "./rustRegistry"
import { addCandidates } from "./staticCheckCounts"
import { toUniqueInspectionFindings } from "./verifyInspectionFinding"
import { verifyPackageChanges } from "./verifyPackageChanges"

export type PackageChangeRead = {
	// identify the repository and ranking scope
	repositoryUrl?: string
	performanceSites?: () => Promise<PerformanceSite[]>
	rankScope?: string
	asOf?: Date
	// supply the evidence and checkpoint operations
	metadata: Map<string, string>
	isPrivate: boolean
	loadPackageEvidence?: (packageName: string) => Promise<PackageReleaseEvidence>
	loadGoModuleEvidence?: GoModuleEvidenceReader
	loadPythonEvidence?: PythonEvidenceReader
	loadRustEvidence?: RustEvidenceReader
	loadPackagistEvidence?: PackagistEvidenceReader
	// a Maven or Gradle build needs published POMs to decide its versions before any release is read
	mavenCentralReader?: MavenCentralReader
	loadMavenEvidence?: MavenEvidenceReader
	save: (
		packageChanges: InspectionPackageChange[],
		incomplete: boolean,
		fixGuidanceByPackageChangeActionId: Record<string, string>,
		packageCoverageGaps: PackageCoverageGap[],
	) => Promise<void>
}

// why an action of these ecosystems is left out if no declaration or call site of the package could be verified
const UNVERIFIED_ACTION_REASONS: Partial<Record<PackageEcosystem, string>> = {
	pypi: "Couldn’t verify the Python declaration or call site.",
	cargo: UNVERIFIED_CRATE_REASON,
	maven: "Couldn’t verify the line that declares this package or its call site.",
	composer: "Couldn’t verify the line that requires this package or its call site.",
}

/**
 * Builds the cited list of package changes before a paid ranking of the first twenty adoptions.
 */
export async function findPackageChangeFindings(
	options: Omit<InspectionFinderOptions, "modelFiles">,
): Promise<InspectionFindingPassCheckpoint> {
	const { packageChangeRead, snapshotFiles, sourceRead, pass, savePass, signal } = options
	if (!packageChangeRead) {
		throw new Error("Missing pinned dependency metadata")
	}
	// Verify manifest citations against the same commit as dependency resolution.
	const packageFiles = new Map([...snapshotFiles, ...packageChangeRead.metadata])
	const metadataManifests = await readMetadataManifests(packageChangeRead.metadata, snapshotFiles, signal)
	const packageManifests = [...sourceRead.packageManifests, ...metadataManifests]
	const packageUsage = { ...sourceRead, packageManifests }
	const { dependencies, packageCoverageGaps } = readDependencies(packageFiles, packageUsage)
	// Dispatch only legacy and npm dependencies to npm.
	const npmDependencies = dependencies.filter(({ ecosystem }) => (ecosystem ?? "npm") === "npm")
	const goDependencies = dependencies.filter(({ ecosystem }) => ecosystem === "go")
	const packageChanges = await loadNpmPackageChanges({
		dependencies: npmDependencies,
		packageChangeRead,
		packageCoverageGaps,
		signal,
	})
	packageChanges.push(
		...(await loadGoModuleChanges({ dependencies: goDependencies, packageChangeRead, packageCoverageGaps, signal })),
	)
	const pythonPackageChanges = await loadPythonPackageChanges(
		dependencies,
		packageChangeRead,
		packageCoverageGaps,
		signal,
	)
	packageChanges.push(...pythonPackageChanges.changes)
	let hasRegistryEvidence = pythonPackageChanges.hasEvidence
	for (const createPackageRegistry of [createCratesIoRegistry, createPackagistRegistry]) {
		const registryPackageChanges = await loadRegistryPackageChanges({
			packageRegistry: createPackageRegistry(packageChangeRead, signal),
			dependencies,
			packageChangeRead,
			packageCoverageGaps,
			stopRequested: options.stopRequested,
			signal,
		})
		packageChanges.push(...registryPackageChanges.packageChanges)
		hasRegistryEvidence ||= registryPackageChanges.hasEvidence
	}

	// a parent or a BOM on Maven Central can decide a version, so these dependencies are read with their changes
	const mavenPackageChanges = await loadMavenPackageChanges({
		files: packageFiles,
		packageUsage,
		packageChangeRead,
		packageCoverageGaps,
		signal,
	})
	const allPackageChanges = [...packageChanges, ...mavenPackageChanges.packageChanges]
	const allDependencies = [...dependencies, ...mavenPackageChanges.dependencies]
	addCandidates(mavenPackageChanges.dependencies.length)
	if (!allDependencies.length && !packageCoverageGaps.length) {
		packageCoverageGaps.push({ packageCoverageReason: "No direct registry dependencies could be checked." })
	}

	// Keep an exhausted Python, Rust, Composer or Maven lookup ungraded through publication and recovery.
	const isStackHealthUngraded = isUngradedStack({
		dependencies: allDependencies,
		hasUnknownPackages: mavenPackageChanges.hasUnknownPackages,
		hasRegistryEvidence: hasRegistryEvidence || mavenPackageChanges.hasEvidence,
	})
	const rankedPackageChanges = groupPackageChanges(allPackageChanges, allDependencies)
	// Deterministic package evidence remains publishable even if the optional ranking cannot start.
	let ending: "finished" | "partial" | "stoppedAtBudget" = "finished"
	let packageRankingResult: Awaited<ReturnType<typeof rankPackageFeatureAdoptions>> = { packageRankingCostDollars: 0 }
	try {
		// skip the ranking after Stop. a saved ranking is already paid for and costs nothing to apply
		if (!readSavedRanking(pass) && (await options.stopRequested?.())) {
			ending = "partial"
		} else {
			packageRankingResult = await rankPackageFeatureAdoptions(rankedPackageChanges, options)
		}
	} catch (error) {
		// Distinguish a rejected authorization from a provider error.
		const inspectionPassClosedError = closedInspectionPass(error)
		if (!inspectionPassClosedError) {
			throw error
		}
		ending = inspectionPassClosedError.reason === "budget" ? "stoppedAtBudget" : "partial"
	}
	const { packageRankingCostDollars, ranking, cachePackageRankingScores } = packageRankingResult
	// The charged checkpoint must survive either a list write failure or a lost completion write.
	const spentDollars = pass.spentDollars + packageRankingCostDollars
	if (packageRankingCostDollars > 0) {
		await savePass(
			{ ...pass, spentDollars, packageFeatureAdoptionRanking: ranking, upgradeRanking: undefined },
			packageRankingCostDollars,
		)
	}
	cachePackageRankingScores?.()
	// Attach verified Inspection Finding fingerprints to the ordered actions.
	const orderedPackageChanges = selectInspectionPackageChanges(rankedPackageChanges)
	const { inspectionFindings, fixGuidanceByPackageChangeActionId } = verifyPackageChanges({
		orderedPackageChanges,
		onRefusal: (decision) => recordDecision(pass, decision),
		dependencies: allDependencies,
		snapshotFiles: packageFiles,
		packageManifests,
	})
	// Publish a Python, Rust, Composer or Maven action only with verified Fix Prompt evidence.
	const publishablePackageChanges = orderedPackageChanges.filter((row) => {
		const unverifiedReason = row.ecosystem && UNVERIFIED_ACTION_REASONS[row.ecosystem]
		if (!unverifiedReason || row.inspectionFindingFingerprint) {
			return true
		}
		packageCoverageGaps.push({ packageName: row.packageName, packageCoverageReason: unverifiedReason })
		return false
	})

	// save the rows with the gaps that a report can list
	await packageChangeRead.save(
		publishablePackageChanges,
		packageCoverageGaps.length > 0,
		fixGuidanceByPackageChangeActionId,
		listReportedGaps(packageCoverageGaps),
	)
	const completedPass = {
		...pass,
		step: pass.step + 1,
		spentDollars,
		packageFeatureAdoptionRanking: undefined,
		upgradeRanking: undefined,
		findings: toUniqueInspectionFindings(inspectionFindings),
		unfinishedSubjects: isStackHealthUngraded ? ["stackHealth"] : [],
		ending: { status: ending, riskPlaces: [] },
	}
	await savePass(completedPass, 0)
	return completedPass
}

type IsUngradedStackOptions = {
	dependencies: PackageDependency[]
	// A Maven or Gradle build file left a package or its version unknown.
	hasUnknownPackages: boolean
	// PyPI, crates.io, Packagist or Maven Central listed the version of at least one package.
	hasRegistryEvidence: boolean
}

// An npm or Go dependency always grades the stack. Any other package needs evidence from its registry.
function isUngradedStack({ dependencies, hasUnknownPackages, hasRegistryEvidence }: IsUngradedStackOptions): boolean {
	const hasPackages = dependencies.length > 0 || hasUnknownPackages
	const hasNpmOrGoPackage = dependencies.some(({ ecosystem = "npm" }) => ecosystem === "npm" || ecosystem === "go")
	return hasPackages && !hasNpmOrGoPackage && !hasRegistryEvidence
}

// the plan's read covers the selected files alone. read the manifests that Tech Stack added to the selection
async function readMetadataManifests(
	metadataFiles: Map<string, string>,
	snapshotFiles: ReadonlyMap<string, string>,
	signal?: AbortSignal,
): Promise<SourceReaderPackageManifest[]> {
	// keep the manifests with text. an oversized manifest is listed with no text
	const isManifest = (filePath: string): boolean =>
		isPackageManifestPath(filePath) || isJvmBuildFile(filePath) || posix.basename(filePath) === "go.work"
	const manifestFiles = new Map([...metadataFiles].filter(([filePath, fileText]) => fileText && isManifest(filePath)))
	if (!manifestFiles.size) {
		return []
	}
	// a Cargo workspace root resolves what its members inherit, so read the selected Cargo manifests again beside it
	if (manifestFiles.keys().some(isCargoManifest)) {
		for (const [filePath, fileText] of snapshotFiles) {
			if (isCargoManifest(filePath)) {
				manifestFiles.set(filePath, fileText)
			}
		}
	}

	// an unreadable manifest has no line to cite. every other change stays
	try {
		const { packageManifests } = await readInspectionSource({
			files: manifestFiles,
			inspectionKind: "upgrades",
			metrics: {},
			signal,
		})
		return packageManifests
	} catch (error) {
		signal?.throwIfAborted()
		reportErrorName(error, "inspection", { read: "packageManifests" })
		return []
	}
}
