import {
	type InspectionPackageChange,
	type PackageCoverageGap,
	selectInspectionPackageChanges,
} from "@carlnotes/contracts/inspectionPackageChanges"
import { closedInspectionPass } from "@carlnotes/db/inspectionDispatchLimits"
import type { InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
import type { InspectionFinderOptions } from "./inspectionFinder"
import { toInspectionFindingFingerprint } from "./inspectionFindingFingerprint"
import { isKnownPublicPackageVersion } from "./npmRegistry"
import { groupPackageChanges, packageChangeCandidates } from "./packageChangeCandidates"
import { packageRegistryFailureReason, packageReleaseCoverageReasons } from "./packageCoverage"
import { type PackageDependency, readDependencies, toPackageVersionKey } from "./packageDependencies"
import { createPackageReleaseEvidenceReader, type PackageReleaseEvidence } from "./packageReleaseEvidence"
import { toPackageReplacementReason } from "./packageReleaseSupport"
import { type PerformanceSite, reviewedSource } from "./packageReplacementReviews"
import { rankPackageFeatureAdoptions } from "./rankPackageFeatureAdoptions"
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
	save: (
		rows: InspectionPackageChange[],
		incomplete: boolean,
		fixGuidanceByPackageChangeActionId: Record<string, string>,
		packageCoverageGaps: PackageCoverageGap[],
	) => Promise<void>
}

/** Builds a cited list before spending on the first twenty adoptions. */
export async function findPackageChangeFindings(
	options: InspectionFinderOptions,
): Promise<InspectionFindingPassCheckpoint> {
	const { packageChangeRead, snapshotFiles, pass, savePass, signal } = options
	if (!packageChangeRead) {
		throw new Error("Missing pinned dependency metadata")
	}
	// Verify manifest citations against the same commit as dependency resolution.
	const packageFiles = new Map([...snapshotFiles, ...packageChangeRead.metadata])
	const { dependencies, packageCoverageGaps } = readDependencies(packageFiles)
	if (!dependencies.length && !packageCoverageGaps.length) {
		packageCoverageGaps.push({ packageCoverageReason: "No direct registry dependencies could be checked." })
	}
	const rows = await loadPackageChanges(dependencies, packageChangeRead, packageCoverageGaps, signal)
	const rankedPackageChanges = groupPackageChanges(rows, dependencies)
	// Deterministic package evidence remains publishable even if the optional ranking cannot start.
	let ending: "finished" | "partial" | "stoppedAtBudget" = "finished"
	let packageRankingResult: Awaited<ReturnType<typeof rankPackageFeatureAdoptions>> = { packageRankingCostDollars: 0 }
	try {
		// Retain verified package evidence when ranking is stopped.
		if (await options.stopRequested?.()) {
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
	const { inspectionFindings, fixGuidanceByPackageChangeActionId } = verifyPackageChanges(
		orderedPackageChanges,
		dependencies,
		packageFiles,
	)
	// collapse identical upstream gaps shared by several workspaces
	const uniquePackageCoverageGaps = new Map(packageCoverageGaps.map((gap) => [JSON.stringify(gap), gap]))
	await packageChangeRead.save(
		orderedPackageChanges,
		uniquePackageCoverageGaps.size > 0,
		fixGuidanceByPackageChangeActionId,
		[...uniquePackageCoverageGaps.values()],
	)
	const completedPass = {
		...pass,
		step: pass.step + 1,
		spentDollars,
		packageFeatureAdoptionRanking: undefined,
		upgradeRanking: undefined,
		findings: toUniqueInspectionFindings(inspectionFindings),
		ending: { status: ending, riskPlaces: [] },
	}
	await savePass(completedPass, 0)
	return completedPass
}

function toPackageEvidenceLoader(
	packageChangeRead: PackageChangeRead,
	packageCoverageGaps: PackageCoverageGap[],
	signal?: AbortSignal,
): (packageName: string) => Promise<PackageReleaseEvidence | null> {
	const readEvidence =
		packageChangeRead.loadPackageEvidence ?? createPackageReleaseEvidenceReader(undefined, packageChangeRead.asOf)
	// retain the first failure for a shared dependency or its proposed successor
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

	// Missing benchmark data affects only the packages that use it.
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

async function loadPackageChanges(
	dependencies: PackageDependency[],
	packageChangeRead: PackageChangeRead,
	packageCoverageGaps: PackageCoverageGap[],
	signal?: AbortSignal,
): Promise<InspectionPackageChange[]> {
	// keep lookup failures local to the affected packages
	const sources = new Map<string, PackageReleaseEvidence | null>()
	// preserve independent changes when benchmark evidence is unavailable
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
	const rows: InspectionPackageChange[] = []
	const packageRenames: InspectionPackageChange[] = []
	const loadPackageEvidence = toPackageEvidenceLoader(packageChangeRead, packageCoverageGaps, signal)
	const checkedPackageVersions = new Set<string>()
	// Look up each public package once for the selected commit.
	for (const dependency of dependencies) {
		signal?.throwIfAborted()
		if (packageChangeRead.isPrivate && !publicPackageNames.has(dependency.packageName)) {
			packageCoverageGaps.push({
				packageName: dependency.packageName,
				packageCoverageReason: "Skipped the registry lookup because the package wasn’t verified as public.",
			})
			continue
		}
		// load upstream evidence when available
		const upstreamEvidence = await loadPackage(dependency.packageName, sources, loadPackageEvidence)
		if (!upstreamEvidence) {
			continue
		}
		// choose the reviewed or upstream source
		const source = canUseReview(dependency, upstreamEvidence, packageChangeRead.isPrivate, publicPackageNames)
			? reviewedSource(dependency, upstreamEvidence, performanceCallSites, packageChangeRead.repositoryUrl)
			: upstreamEvidence
		// Workspaces on the same version share upstream release evidence.
		const packageVersionKey = toPackageVersionKey(dependency)
		if (!checkedPackageVersions.has(packageVersionKey)) {
			checkedPackageVersions.add(packageVersionKey)
			for (const packageCoverageReason of packageReleaseCoverageReasons(
				dependency,
				upstreamEvidence,
				packageChangeRead.asOf,
			)) {
				packageCoverageGaps.push({ packageName: dependency.packageName, packageCoverageReason })
			}
		}
		const replacementPackageName = await loadAlternative(
			dependency,
			source,
			sources,
			loadPackageEvidence,
			packageChangeRead.asOf,
		)
		const replacementEvidence = sources.get(replacementPackageName ?? "")
		recordReplacementPackageGaps(packageCoverageGaps, replacementPackageName, replacementEvidence)
		// Collect author-directed migrations separately from workspace-specific comparisons.
		const packageChanges = packageChangeCandidates(
			dependency,
			source,
			replacementPackageName,
			replacementEvidence ?? undefined,
			packageChangeRead.asOf,
		)
		const replacementFromNotice = readReplacementPackageName(dependency, source)
		appendPackageChanges(
			rows,
			packageRenames,
			packageChanges,
			replacementFromNotice,
			upstreamEvidence.packageRepositoryUrl,
		)
	}
	signal?.throwIfAborted()
	return [...rows, ...groupPackageRenames(packageRenames)]
}

function recordReplacementPackageGaps(
	packageCoverageGaps: PackageCoverageGap[],
	replacementPackageName: string | undefined,
	replacementEvidence: PackageReleaseEvidence | null | undefined,
): void {
	if (!replacementPackageName || !replacementEvidence?.incomplete) {
		return
	}

	// A partial lookup still needs an explanation when the provider supplied no details.
	const reasons = replacementEvidence.packageCoverageReasons
	for (const packageCoverageReason of reasons?.length ? reasons : ["Couldn’t verify the replacement package."]) {
		packageCoverageGaps.push({ packageName: replacementPackageName, packageCoverageReason })
	}
}

function appendPackageChanges(
	otherChanges: InspectionPackageChange[],
	packageRenames: InspectionPackageChange[],
	packageChanges: InspectionPackageChange[],
	replacementFromNotice?: string,
	packageRepositoryUrl?: string,
): void {
	for (const packageChange of packageChanges) {
		// Only an explicit author rename can merge different installed releases.
		packageChange.packageRepositoryUrl = packageRepositoryUrl
		const destination =
			replacementFromNotice && packageChange.replacementPackageName === replacementFromNotice
				? packageRenames
				: otherChanges
		destination.push(packageChange)
	}
}

// Prefer a verified call, then the oldest affected release and the first workspace alphabetically.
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

// Cite one installed version and describe the remaining versions with their own workspaces.
function groupPackageRenames(packageRenames: InspectionPackageChange[]): InspectionPackageChange[] {
	const renamesByPackage = Map.groupBy(packageRenames, (packageRename) =>
		JSON.stringify([packageRename.packageName, packageRename.replacementPackageName]),
	)
	const mergedRenames: InspectionPackageChange[] = []
	for (const matchingPackageChanges of renamesByPackage.values()) {
		// Pick the citation before merging the workspaces.
		matchingPackageChanges.sort(comparePackageChanges)
		const primaryPackageChange = matchingPackageChanges[0]
		if (!primaryPackageChange) {
			continue
		}

		// Keep all call sites and avoid recommending one version across incompatible peer ranges.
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

// A workspace comparison applies only to its own alternative, after the author's choice.
function canUseReview(
	dependency: PackageDependency,
	source: PackageReleaseEvidence,
	isPrivate: boolean,
	publicPackageNames: Set<string>,
): boolean {
	const review = dependency.review
	if (!review || (isPrivate && !publicPackageNames.has(review.replacementPackageName))) {
		return false
	}
	const replacementFromNotice = readReplacementPackageName(dependency, source)
	return !replacementFromNotice || replacementFromNotice === review.replacementPackageName
}

function readReplacementPackageName(dependency: PackageDependency, source: PackageReleaseEvidence): string | undefined {
	return source.packageMetadataByVersion[dependency.installedPackageVersion]?.deprecated?.match(
		/\b(?:use|migrate to|replaced by)\s+[`'"]?((?:@[\w.-]+\/)?[\w-]+(?:\.[\w-]+)*)[`'"]?(?=\s|[.,;!)]|$)/i,
	)?.[1]
}

// Only look up an external package after establishing a reason for switching.
async function loadAlternative(
	dependency: PackageDependency,
	source: PackageReleaseEvidence,
	sources: Map<string, PackageReleaseEvidence | null>,
	loadPackageEvidence: ReturnType<typeof toPackageEvidenceLoader>,
	now = new Date(),
): Promise<string | undefined> {
	// check whether a replacement can be examined
	const packageName = readReplacementPackageName(dependency, source) ?? source.replacementPackageName
	if (
		dependency.isPackageCallCoverageIncomplete ||
		!packageName ||
		packageName === dependency.packageName ||
		!toPackageReplacementReason(source, dependency.installedPackageVersion, now)
	) {
		// skip an ineligible successor
		return
	}
	// load the replacement package
	await loadPackage(packageName, sources, loadPackageEvidence)
	return packageName
}

async function loadPackage(
	packageName: string,
	sources: Map<string, PackageReleaseEvidence | null>,
	loadPackageEvidence: ReturnType<typeof toPackageEvidenceLoader>,
): Promise<PackageReleaseEvidence | null> {
	// A failed lookup also belongs to this read and must not be retried per workspace.
	if (!sources.has(packageName)) {
		sources.set(packageName, await loadPackageEvidence(packageName))
	}
	return sources.get(packageName) ?? null
}
