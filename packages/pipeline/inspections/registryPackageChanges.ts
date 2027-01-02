// find the package changes of one registry's packages with one lookup for each package
import { setImmediate as waitForOtherJobs } from "node:timers/promises"
import type {
	InspectionPackageChange,
	PackageCoverageGap,
	PackageEcosystem,
} from "@carlnotes/contracts/inspectionPackageChanges"
import { packageChangeCandidates } from "./packageChangeCandidates"
import type { PackageChangeRead } from "./packageChangeFinder"
import { addPackageChanges, createPackageChangeList } from "./packageChangeList"
import {
	createRegistryLookup,
	recordReleaseGaps,
	skippedPackagesReason,
	stoppedLookupsReason,
	unconfirmedPackageReason,
} from "./packageCoverage"
import type { PackageDependency } from "./packageDependencies"
import { createReleaseEnginesReader, type PackageReleaseEvidence } from "./packageReleaseEvidence"
import { toVersionRules } from "./packageVersions"
import { resumeRegistryRead } from "./registryCheckpoint"

// how many packages one Inspection looks up. every Inspection shares the registry's pace, so the others wait for a long
// list
const MAX_CHECKED_PACKAGES = 1_000

// one registry: how a report names what the registry lists, which of its packages are public, and how to read one
export type PackageRegistry = {
	ecosystem: PackageEcosystem
	// such as "crate version" and "replacement crate"
	versionLabel: string
	replacementLabel: string
	// both checks read the record of public packages and send no request
	isPublicVersion: (dependency: PackageDependency) => boolean
	isPublicName: (packageName: string) => boolean
	// reads a package's releases. a replacement is read with no installed version
	readEvidence: (packageName: string, installedVersions: string[]) => Promise<PackageReleaseEvidence>
}

type LoadRegistryPackageChangesOptions = {
	packageRegistry: PackageRegistry
	// the dependencies of every ecosystem. only the registry's own ones are read
	dependencies: PackageDependency[]
	packageChangeRead: PackageChangeRead
	packageCoverageGaps: PackageCoverageGap[]
	stopRequested?: () => Promise<boolean>
	signal?: AbortSignal
}

type RegistryPackageChanges = {
	packageChanges: InspectionPackageChange[]
	// the registry listed the installed version of at least one package
	hasEvidence: boolean
}

// reads a package's evidence, or returns null after recording the gap of a package that could not be read
type PackageEvidenceLoader = (
	packageName: string,
	installedVersions: string[],
) => Promise<PackageReleaseEvidence | null>

/**
 * Collects the changes of each package. A package that cannot be read leaves a gap and every other package stays.
 */
export async function loadRegistryPackageChanges({
	packageRegistry,
	dependencies: repositoryDependencies,
	packageChangeRead,
	packageCoverageGaps,
	stopRequested,
	signal,
}: LoadRegistryPackageChangesOptions): Promise<RegistryPackageChanges> {
	const { ecosystem: packageEcosystem, versionLabel, isPublicVersion } = packageRegistry
	const { asOf, isPrivate } = packageChangeRead
	const replacements = new Map<string, PackageReleaseEvidence | null>()
	const outage: { reason?: string } = {}
	const loadPackageEvidence = createPackageEvidenceLoader(
		{ packageRegistry, packageCoverageGaps, signal },
		replacements,
		outage,
	)
	const packageChangeList = createPackageChangeList(packageCoverageGaps)
	const registryPackageChanges = { packageChanges: packageChangeList.packageChanges, hasEvidence: false }

	// look each package up once no matter how many workspaces require it
	const checkedPackages = listCheckedPackages({
		packageEcosystem,
		dependencies: repositoryDependencies,
		packageCoverageGaps,
	})
	const progress = await resumeRegistryRead({
		ecosystem: packageEcosystem,
		packageChangeRead,
		checkedPackages,
		packageChangeList,
		result: registryPackageChanges,
		replacements,
		outage,
	})
	if (packageChangeList.remainingSteps <= 0) {
		return registryPackageChanges
	}
	try {
		for (const [packageName, packageDependencies] of checkedPackages.slice(progress?.start ?? 0)) {
			signal?.throwIfAborted()
			// Keep completed lookups when the reader stops the Inspection.
			if (await stopRequested?.()) {
				packageCoverageGaps.push({ packageCoverageReason: stoppedLookupsReason(packageEcosystem) })
				break
			}

			// Record a package only after its last workspace.
			const full = await checkPackage(packageName, packageDependencies)
			await progress?.finishPackage()
			if (full) {
				break
			}
		}
	} finally {
		// Flush the last completed packages on cancellation too.
		await progress?.flush()
	}
	return registryPackageChanges

	async function checkPackage(packageName: string, packageDependencies: PackageDependency[]): Promise<boolean> {
		// look up a private repository's package only at a version that is on record as public
		const dependenciesToCheck = packageDependencies.filter(
			(packageDependency) => !isPrivate || isPublicVersion(packageDependency),
		)
		if (dependenciesToCheck.length !== packageDependencies.length) {
			const packageCoverageReason = unconfirmedPackageReason(packageEcosystem, versionLabel)
			packageCoverageGaps.push(privatePackageGap(packageEcosystem, packageCoverageReason, packageName))
		}
		if (!dependenciesToCheck.length) {
			return false
		}

		// read the package's releases once for every installed version
		const installedVersions = new Set(
			dependenciesToCheck.map((packageDependency) => packageDependency.installedPackageVersion),
		)
		const releaseEvidence = await loadPackageEvidence(packageName, [...installedVersions])
		if (!releaseEvidence) {
			return false
		}

		// add the coverage reasons and the changes of each workspace that requires the package
		await nameListedVersions(dependenciesToCheck, releaseEvidence)
		await recordReleaseGaps({ packageCoverageGaps, dependencies: dependenciesToCheck, releaseEvidence, asOf })
		const { packageRepositoryUrl } = releaseEvidence
		for (const packageDependency of dependenciesToCheck) {
			const packageChanges = await findPackageChanges({
				packageRegistry,
				packageDependency,
				releaseEvidence,
				loadPackageEvidence,
				packageChangeRead,
				packageCoverageGaps,
			})
			registryPackageChanges.hasEvidence ||= packageChanges !== null

			// stop once the list is full
			if (packageChanges && !(await addPackageChanges({ packageChangeList, packageChanges, packageRepositoryUrl }))) {
				return true
			}
		}
		return false
	}
}

type ListCheckedPackagesOptions = Pick<LoadRegistryPackageChangesOptions, "dependencies" | "packageCoverageGaps"> & {
	packageEcosystem: PackageEcosystem
}

// list each package of the registry with its dependencies, up to the limit. a longer list leaves one gap
function listCheckedPackages({
	packageEcosystem,
	dependencies: repositoryDependencies,
	packageCoverageGaps,
}: ListCheckedPackagesOptions): [string, PackageDependency[]][] {
	const registryDependencies = repositoryDependencies.filter(
		(packageDependency) => packageDependency.ecosystem === packageEcosystem,
	)
	const dependenciesByName = Map.groupBy(registryDependencies, (packageDependency) => packageDependency.packageName)

	// say how many packages stay unchecked
	if (dependenciesByName.size > MAX_CHECKED_PACKAGES) {
		const packageCoverageReason = skippedPackagesReason(packageEcosystem, MAX_CHECKED_PACKAGES, dependenciesByName.size)
		packageCoverageGaps.push({ packageCoverageReason })
	}
	return [...dependenciesByName].slice(0, MAX_CHECKED_PACKAGES)
}

// name each installed version as the registry lists it. the workspaces on one version share the search
async function nameListedVersions(
	packageDependencies: PackageDependency[],
	releaseEvidence: PackageReleaseEvidence,
): Promise<void> {
	const dependenciesByVersion = Map.groupBy(
		packageDependencies,
		({ installedPackageVersion }) => installedPackageVersion,
	)
	for (const versionDependencies of dependenciesByVersion.values()) {
		// let the worker's other jobs run. a version that the registry does not list is compared with every release
		await waitForOtherJobs()
		const listedVersion = versionDependencies[0] && toListedVersion(versionDependencies[0], releaseEvidence)
		for (const versionDependency of versionDependencies) {
			versionDependency.installedPackageVersion = listedVersion ?? versionDependency.installedPackageVersion
		}
	}
}

// a version that no lock confirms can have another form than the registry's, as 7.4.0 has for the release v7.4.0
function toListedVersion(
	{ ecosystem: packageEcosystem, installedPackageVersion }: PackageDependency,
	{ packageMetadataByVersion }: PackageReleaseEvidence,
): string {
	if (Object.hasOwn(packageMetadataByVersion, installedPackageVersion)) {
		return installedPackageVersion
	}
	const { compareVersions } = toVersionRules(packageEcosystem)
	const listedVersion = Object.keys(packageMetadataByVersion).find(
		(packageVersion) => compareVersions(packageVersion, installedPackageVersion) === 0,
	)
	return listedVersion ?? installedPackageVersion
}

type FindPackageChangesOptions = {
	packageRegistry: PackageRegistry
	packageDependency: PackageDependency
	releaseEvidence: PackageReleaseEvidence
	loadPackageEvidence: PackageEvidenceLoader
	packageChangeRead: PackageChangeRead
	packageCoverageGaps: PackageCoverageGap[]
}

// collect one workspace's changes of a package, or return null if the registry does not list the installed version
async function findPackageChanges({
	packageRegistry: { ecosystem: packageEcosystem, replacementLabel, isPublicName },
	packageDependency,
	releaseEvidence,
	loadPackageEvidence,
	packageChangeRead: { asOf, isPrivate },
	packageCoverageGaps,
}: FindPackageChangesOptions): Promise<InspectionPackageChange[] | null> {
	if (
		packageEcosystem === "swift" &&
		packageDependency.lockCommit &&
		releaseEvidence.swiftCommits?.[packageDependency.installedPackageVersion] !== packageDependency.lockCommit
	) {
		packageCoverageGaps.push({
			filePath: packageDependency.declarationPath,
			packageCoverageReason: "The locked Swift revision does not match its release tag.",
		})
		return null
	}
	// skip a version that the registry does not list, which has no release to compare with
	const installedMetadata = releaseEvidence.packageMetadataByVersion[packageDependency.installedPackageVersion]
	if (!installedMetadata) {
		return null
	}

	// only the installed release names a replacement. a private repository asks about one that is on record as public
	let replacementPackageName = installedMetadata.replacementPackageName
	if (replacementPackageName === packageDependency.packageName) {
		replacementPackageName = undefined
	}
	if (replacementPackageName && isPrivate && !isPublicName(replacementPackageName)) {
		packageCoverageGaps.push({
			packageName: packageDependency.packageName,
			packageCoverageReason: unconfirmedPackageReason(packageEcosystem, replacementLabel),
		})
		replacementPackageName = undefined
	}

	// keep the review of the installed release if the replacement cannot be read. the replacement leaves its own gap
	const replacementEvidence = replacementPackageName ? await loadPackageEvidence(replacementPackageName, []) : null
	const packageChanges = packageChangeCandidates(
		packageDependency,
		releaseEvidence,
		replacementPackageName,
		replacementEvidence ?? undefined,
		asOf,
	)
	packageDependency.readReleaseEngines = createReleaseEnginesReader({
		packageChanges,
		releaseEvidence,
		replacementEvidence,
	})
	return packageChanges
}

function createPackageEvidenceLoader(
	{
		packageRegistry: { ecosystem: packageEcosystem, readEvidence },
		packageCoverageGaps,
		signal,
	}: Pick<LoadRegistryPackageChangesOptions, "packageRegistry" | "packageCoverageGaps" | "signal">,
	replacementEvidenceByName: Map<string, PackageReleaseEvidence | null>,
	outage: { reason?: string },
): PackageEvidenceLoader {
	const lookUpPackage = createRegistryLookup({ ecosystem: packageEcosystem, packageCoverageGaps, signal, outage })
	// keep the read of a replacement, so several packages that name one replacement ask about it once. a package's own
	// read is not kept, so its release notes are freed after the package
	return async (packageName, installedVersions) => {
		// return the read of a replacement if it already ended, with or without evidence. a replacement is read with no
		// installed version
		const isReplacementRead = installedVersions.length === 0
		const replacementEvidence = isReplacementRead ? replacementEvidenceByName.get(packageName) : undefined
		if (replacementEvidence !== undefined) {
			return replacementEvidence
		}

		// look the package up and keep the read of a replacement
		const releaseEvidence = await lookUpPackage(packageName, () => readEvidence(packageName, installedVersions))
		if (isReplacementRead) {
			replacementEvidenceByName.set(packageName, releaseEvidence)
		}
		return releaseEvidence
	}
}

function privatePackageGap(
	ecosystem: PackageEcosystem,
	packageCoverageReason: string,
	packageName: string,
): PackageCoverageGap {
	return ecosystem === "swift" || ecosystem === "cocoapods"
		? { packageCoverageReason }
		: { packageName, packageCoverageReason }
}
