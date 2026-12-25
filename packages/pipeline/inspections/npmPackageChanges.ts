// npm's package changes. each public dependency's releases and replacements are read from the registry once per package
import type { InspectionPackageChange, PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import { toInspectionFindingFingerprint } from "./inspectionFindingFingerprint"
import { isKnownPublicPackageVersion } from "./npmRegistry"
import { packageChangeCandidates } from "./packageChangeCandidates"
import type { PackageChangeRead } from "./packageChangeFinder"
import { addPackageChanges, createPackageChangeList, type PackageChangeList } from "./packageChangeList"
import { packageRegistryFailureReason, recordReleaseGaps } from "./packageCoverage"
import { type PackageDependency, toPackageVersionKey } from "./packageDependencies"
import { createPackageReleaseEvidenceReader, type PackageReleaseEvidence } from "./packageReleaseEvidence"
import { toPackageReplacementReason } from "./packageReleaseSupport"
import { type PerformanceSite, reviewedSource } from "./packageReplacementReviews"

/**
 * Looks up each npm dependency's releases on the registry and returns the changes that its call sites support.
 */
export async function loadNpmPackageChanges({
	dependencies,
	packageChangeRead,
	packageCoverageGaps,
	signal,
}: {
	dependencies: PackageDependency[]
	packageChangeRead: PackageChangeRead
	packageCoverageGaps: PackageCoverageGap[]
	signal?: AbortSignal
}): Promise<InspectionPackageChange[]> {
	// keep lookup failures local to the affected packages
	const releaseEvidenceByPackage = new Map<string, PackageReleaseEvidence | null>()
	// read the benchmark call sites. a failed read keeps every change that needs no benchmark
	const performanceCallSites = await readPackageBenchmarkSites(
		dependencies,
		packageChangeRead,
		packageCoverageGaps,
		signal,
	)
	const publicPackageNames = new Set(
		dependencies
			.filter(
				(dependency) =>
					dependency.hasPublicPackageArchive ||
					isKnownPublicPackageVersion(dependency.packageName, dependency.installedPackageVersion),
			)
			.map((dependency) => dependency.packageName),
	)
	const packageChangeList = createPackageChangeList(packageCoverageGaps)
	const packageRenames: InspectionPackageChange[] = []
	const loadPackageEvidence = toPackageEvidenceLoader(packageChangeRead, packageCoverageGaps, signal)
	const checkedPackageVersions = new Set<string>()
	// look up each public package once for the selected commit
	for (const dependency of dependencies) {
		signal?.throwIfAborted()
		if (packageChangeRead.isPrivate && !publicPackageNames.has(dependency.packageName)) {
			packageCoverageGaps.push({
				packageName: dependency.packageName,
				packageCoverageReason: "Skipped the registry lookup because the package wasn’t verified as public.",
			})
			continue
		}
		// load upstream evidence if available
		const upstreamEvidence = await loadPackage(dependency.packageName, releaseEvidenceByPackage, loadPackageEvidence)
		if (!upstreamEvidence) {
			continue
		}
		// choose the reviewed or upstream evidence
		const releaseEvidence = canUseReview(dependency, upstreamEvidence, packageChangeRead.isPrivate, publicPackageNames)
			? reviewedSource(dependency, upstreamEvidence, performanceCallSites, packageChangeRead.repositoryUrl)
			: upstreamEvidence
		// record the coverage gaps of each package version once. workspaces on the same version share the release evidence
		const packageVersionKey = toPackageVersionKey(dependency)
		if (!checkedPackageVersions.has(packageVersionKey)) {
			checkedPackageVersions.add(packageVersionKey)
			await recordReleaseGaps({
				packageCoverageGaps,
				dependencies: [dependency],
				releaseEvidence: upstreamEvidence,
				asOf: packageChangeRead.asOf,
			})
		}
		const replacementPackageName = await loadAlternative(
			dependency,
			releaseEvidence,
			releaseEvidenceByPackage,
			loadPackageEvidence,
			packageChangeRead.asOf,
		)
		const replacementEvidence = releaseEvidenceByPackage.get(replacementPackageName ?? "")
		recordReplacementPackageGaps(packageCoverageGaps, replacementPackageName, replacementEvidence)
		// collect the changes. keep a replacement that the author's deprecation notice names apart from the other changes
		const packageChanges = packageChangeCandidates(
			dependency,
			releaseEvidence,
			replacementPackageName,
			replacementEvidence ?? undefined,
			packageChangeRead.asOf,
		)
		const hasListRoom = await addChangesAndRenames({
			packageChangeList,
			packageRenames,
			packageChanges,
			replacementFromNotice: readReplacementPackageName(dependency, releaseEvidence),
			packageRepositoryUrl: upstreamEvidence.packageRepositoryUrl,
		})
		if (!hasListRoom) {
			break
		}
	}
	signal?.throwIfAborted()
	return [...packageChangeList.packageChanges, ...groupPackageRenames(packageRenames)]
}

function toPackageEvidenceLoader(
	packageChangeRead: PackageChangeRead,
	packageCoverageGaps: PackageCoverageGap[],
	signal?: AbortSignal,
): (packageName: string) => Promise<PackageReleaseEvidence | null> {
	const readEvidence =
		packageChangeRead.loadPackageEvidence ?? createPackageReleaseEvidenceReader(undefined, packageChangeRead.asOf)
	// record a failed lookup as a coverage gap and return null instead of throwing an error
	return async (packageName: string) => {
		try {
			return await readEvidence(packageName)
		} catch (error) {
			// preserve cancellation and record the coverage gap
			signal?.throwIfAborted()
			packageCoverageGaps.push({ packageName, packageCoverageReason: packageRegistryFailureReason(error) })
			return null
		}
	}
}

async function readPackageBenchmarkSites(
	dependencies: PackageDependency[],
	packageChangeRead: PackageChangeRead,
	packageCoverageGaps: PackageCoverageGap[],
	signal?: AbortSignal,
): Promise<PerformanceSite[]> {
	const dependenciesWithBenchmarks = dependencies.filter((dependency) => dependency.review?.packageReplacementBenchmark)
	if (!packageChangeRead.performanceSites || !dependenciesWithBenchmarks.length) {
		return []
	}

	// missing benchmark data affects only the packages that use the benchmark
	try {
		return await packageChangeRead.performanceSites()
	} catch {
		signal?.throwIfAborted()
		for (const dependency of dependenciesWithBenchmarks) {
			packageCoverageGaps.push({
				packageName: dependency.packageName,
				packageCoverageReason: "Couldn’t read the performance benchmark.",
			})
		}
		return []
	}
}

function recordReplacementPackageGaps(
	packageCoverageGaps: PackageCoverageGap[],
	replacementPackageName: string | undefined,
	replacementEvidence: PackageReleaseEvidence | null | undefined,
): void {
	if (!replacementPackageName || !replacementEvidence?.incomplete) {
		return
	}

	// record the reasons of a partial lookup, or a general reason if the lookup gave no reason
	const reasons = replacementEvidence.packageCoverageReasons
	for (const packageCoverageReason of reasons?.length ? reasons : ["Couldn’t verify the replacement package."]) {
		packageCoverageGaps.push({ packageName: replacementPackageName, packageCoverageReason })
	}
}

type AddChangesAndRenamesOptions = {
	packageChangeList: PackageChangeList
	packageRenames: InspectionPackageChange[]
	packageChanges: InspectionPackageChange[]
	// the replacement that the author's deprecation notice names
	replacementFromNotice: string | undefined
	packageRepositoryUrl: string | undefined
}

// add the changes of one workspace, or return false once the list is full
function addChangesAndRenames({
	packageChangeList,
	packageRenames,
	packageChanges,
	replacementFromNotice,
	packageRepositoryUrl,
}: AddChangesAndRenamesOptions): Promise<boolean> {
	// keep a rename from the author's deprecation notice apart, because only such a rename can merge different installed
	// releases
	const otherChanges: InspectionPackageChange[] = []
	for (const packageChange of packageChanges) {
		if (replacementFromNotice && packageChange.replacementPackageName === replacementFromNotice) {
			packageRenames.push({ ...packageChange, packageRepositoryUrl })
		} else {
			otherChanges.push(packageChange)
		}
	}

	// the renames of a repository need no limit, because a workspace has one for each package
	return addPackageChanges({ packageChangeList, packageChanges: otherChanges, packageRepositoryUrl })
}

// prefer a verified call, then the oldest affected release and the first workspace alphabetically
function comparePackageChanges(
	firstPackageChange: InspectionPackageChange,
	secondPackageChange: InspectionPackageChange,
): number {
	return (
		Number(!firstPackageChange.packageCallSites.length) - Number(!secondPackageChange.packageCallSites.length) ||
		Bun.semver.order(firstPackageChange.installedPackageVersion, secondPackageChange.installedPackageVersion) ||
		(firstPackageChange.declaringWorkspacePaths[0] ?? "").localeCompare(
			secondPackageChange.declaringWorkspacePaths[0] ?? "",
		)
	)
}

// cite one installed version and describe the remaining versions with their own workspaces
function groupPackageRenames(packageRenames: InspectionPackageChange[]): InspectionPackageChange[] {
	const renamesByPackage = Map.groupBy(packageRenames, (packageRename) =>
		JSON.stringify([packageRename.packageName, packageRename.replacementPackageName]),
	)
	const mergedRenames: InspectionPackageChange[] = []
	for (const matchingPackageChanges of renamesByPackage.values()) {
		// pick the citation before merging the workspaces
		matchingPackageChanges.sort(comparePackageChanges)
		const primaryPackageChange = matchingPackageChanges[0]
		if (!primaryPackageChange) {
			continue
		}

		// keep all call sites and avoid recommending one version across incompatible peer ranges
		const replacementPackageVersions = new Set(
			matchingPackageChanges.map((packageRename) => packageRename.replacementPackageVersion),
		)
		const renamesByPackageVersion = Map.groupBy(
			matchingPackageChanges,
			(packageRename) => packageRename.installedPackageVersion,
		)
		const workspaceDescriptions = Array.from(
			renamesByPackageVersion,
			([installedPackageVersion, changesForVersion]) => {
				const workspacePaths = [
					...new Set(changesForVersion.flatMap((packageRename) => packageRename.declaringWorkspacePaths)),
				].sort()
				return `${installedPackageVersion} in ${workspacePaths.join(", ")}`
			},
		)
		const replacementReason =
			replacementPackageVersions.size === 1
				? primaryPackageChange.packageChangeReason
				: `${primaryPackageChange.packageChangeSummary}. Check peer versions in each workspace.`
		mergedRenames.push({
			...primaryPackageChange,
			replacedReviewFingerprints: matchingPackageChanges.flatMap((packageRename) =>
				packageRename.declaringWorkspacePaths.map((workspace) =>
					toInspectionFindingFingerprint({
						inspectionKind: "upgrades",
						findingType: "reviewPackageChange",
						filePath: workspace === "." ? "package.json" : `${workspace}/package.json`,
						symbolName: packageRename.packageName,
					}),
				),
			),
			packageCallSites: matchingPackageChanges.flatMap((packageRename) => packageRename.packageCallSites),
			packageChangeReason: `${replacementReason} ${workspaceDescriptions.join(". ")}.`,
			replacementPackageVersion:
				replacementPackageVersions.size === 1 ? primaryPackageChange.replacementPackageVersion : undefined,
		})
	}
	return mergedRenames
}

// whether a workspace's review applies. the author's own replacement comes first
function canUseReview(
	dependency: PackageDependency,
	releaseEvidence: PackageReleaseEvidence,
	isPrivate: boolean,
	publicPackageNames: Set<string>,
): boolean {
	// require a review. a private repository's review may name only a public replacement
	const packageReplacementReview = dependency.review
	if (
		!packageReplacementReview ||
		(isPrivate && !publicPackageNames.has(packageReplacementReview.replacementPackageName))
	) {
		return false
	}

	// let the author's own replacement win over the workspace's review
	const replacementFromNotice = readReplacementPackageName(dependency, releaseEvidence)
	return !replacementFromNotice || replacementFromNotice === packageReplacementReview.replacementPackageName
}

function readReplacementPackageName(
	dependency: PackageDependency,
	releaseEvidence: PackageReleaseEvidence,
): string | undefined {
	return releaseEvidence.packageMetadataByVersion[dependency.installedPackageVersion]?.deprecated?.match(
		/\b(?:use|migrate to|replaced by)\s+[`'"]?((?:@[\w.-]+\/)?[\w-]+(?:\.[\w-]+)*)[`'"]?(?=\s|[.,;!)]|$)/i,
	)?.[1]
}

// looks up the replacement package only if the installed release gives a reason to switch
async function loadAlternative(
	dependency: PackageDependency,
	releaseEvidence: PackageReleaseEvidence,
	releaseEvidenceByPackage: Map<string, PackageReleaseEvidence | null>,
	loadPackageEvidence: ReturnType<typeof toPackageEvidenceLoader>,
	now = new Date(),
): Promise<string | undefined> {
	// check whether a replacement can be examined
	const packageName = readReplacementPackageName(dependency, releaseEvidence) ?? releaseEvidence.replacementPackageName
	if (
		dependency.isPackageCallCoverageIncomplete ||
		!packageName ||
		packageName === dependency.packageName ||
		!toPackageReplacementReason(releaseEvidence, dependency.installedPackageVersion, now)
	) {
		// skip an ineligible replacement
		return
	}
	// load the replacement package
	await loadPackage(packageName, releaseEvidenceByPackage, loadPackageEvidence)
	return packageName
}

async function loadPackage(
	packageName: string,
	releaseEvidenceByPackage: Map<string, PackageReleaseEvidence | null>,
	loadPackageEvidence: ReturnType<typeof toPackageEvidenceLoader>,
): Promise<PackageReleaseEvidence | null> {
	// load each package once for this read. a failed lookup is stored too and is not retried for each workspace
	if (!releaseEvidenceByPackage.has(packageName)) {
		releaseEvidenceByPackage.set(packageName, await loadPackageEvidence(packageName))
	}
	return releaseEvidenceByPackage.get(packageName) ?? null
}
