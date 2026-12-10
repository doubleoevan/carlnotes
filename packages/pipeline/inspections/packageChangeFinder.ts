import {
	type InspectionPackageChange,
	selectInspectionPackageChanges,
} from "@carlnotes/contracts/inspectionPackageChanges"
import type { InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
import type { InspectionFinderOptions } from "./inspectionFinder"
import { toInspectionFindingFingerprint } from "./inspectionFindingFingerprint"
import { isKnownPublicPackageVersion } from "./npmRegistry"
import { groupPackageChanges, isPackageReleaseNoteAvailable, packageChangeCandidates } from "./packageChangeCandidates"
import { type PackageDependency, readDependencies } from "./packageDependencies"
import {
	createPackageReleaseEvidenceReader,
	type PackageReleaseEvidence,
	toPackageReplacementReason,
} from "./packageReleaseEvidence"
import { type PerformanceSite, reviewedSource } from "./packageReplacementReviews"
import { rankPackageFeatureAdoptions } from "./rankPackageFeatureAdoptions"
import { toUniqueInspectionFindings } from "./verifyInspectionFinding"
import { verifyPackageChanges } from "./verifyPackageChanges"

export type PackageChangeRead = {
	repositoryUrl?: string
	performanceSites?: () => Promise<PerformanceSite[]>
	rankScope?: string
	asOf?: Date
	metadata: Map<string, string>
	isPrivate: boolean
	load?: (packageName: string) => Promise<PackageReleaseEvidence>
	save: (
		rows: InspectionPackageChange[],
		incomplete: boolean,
		fixGuidanceByPackageChangeActionId: Record<string, string>,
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
	const { dependencies, incomplete: isMetadataIncomplete } = readDependencies(packageFiles)
	const { rows, incomplete } = await loadChanges(dependencies, packageChangeRead, signal)
	const rankedPackageChanges = groupPackageChanges(rows, dependencies)
	const { packageRankingCostDollars, ranking, remember } = await rankPackageFeatureAdoptions(
		rankedPackageChanges,
		options,
	).catch(() => {
		signal?.throwIfAborted()
		return { packageRankingCostDollars: 0, ranking: undefined, remember: undefined }
	})
	// The charged checkpoint must survive either a list write failure or a lost completion write.
	const spentDollars = pass.spentDollars + packageRankingCostDollars
	if (packageRankingCostDollars > 0) {
		await savePass(
			{ ...pass, spentDollars, packageFeatureAdoptionRanking: ranking, upgradeRanking: undefined },
			packageRankingCostDollars,
		)
	}
	remember?.()
	// Attach verified Inspection Finding fingerprints to the ordered actions.
	const orderedPackageChanges = selectInspectionPackageChanges(rankedPackageChanges)
	const { inspectionFindings, fixGuidanceByPackageChangeActionId } = verifyPackageChanges(
		orderedPackageChanges,
		dependencies,
		packageFiles,
	)
	await packageChangeRead.save(
		orderedPackageChanges,
		isMetadataIncomplete || incomplete,
		fixGuidanceByPackageChangeActionId,
	)
	const completedPass = {
		...pass,
		step: pass.step + 1,
		spentDollars,
		packageFeatureAdoptionRanking: undefined,
		upgradeRanking: undefined,
		findings: toUniqueInspectionFindings(inspectionFindings),
		ending: { status: "finished" as const, riskPlaces: [] },
	}
	await savePass(completedPass, 0)
	return completedPass
}

// Most reads have no benchmarks and need no second lookup.
async function loadPerformanceSites(
	dependencies: PackageDependency[],
	packageChangeRead: PackageChangeRead,
): Promise<PerformanceSite[]> {
	if (
		!packageChangeRead.performanceSites ||
		!dependencies.some((dependency) => dependency.review?.packageReplacementBenchmark)
	) {
		return []
	}
	return packageChangeRead.performanceSites()
}

async function loadChanges(
	dependencies: PackageDependency[],
	packageChangeRead: PackageChangeRead,
	signal?: AbortSignal,
): Promise<{ rows: InspectionPackageChange[]; incomplete: boolean }> {
	let incomplete = dependencies.length === 0
	const sources = new Map<string, PackageReleaseEvidence | null>()
	// Losing optional benchmark evidence must not discard independent release actions.
	const performanceCallSites = await loadPerformanceSites(dependencies, packageChangeRead).catch(() => {
		signal?.throwIfAborted()
		incomplete = true
		return []
	})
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
	const load = packageChangeRead.load ?? createPackageReleaseEvidenceReader(undefined, packageChangeRead.asOf)
	// Look up each public package once for the selected commit.
	for (const dependency of dependencies) {
		signal?.throwIfAborted()
		if (packageChangeRead.isPrivate && !publicPackageNames.has(dependency.packageName)) {
			incomplete = true
			continue
		}
		const upstreamEvidence = await loadPackage(dependency.packageName, sources, load)
		if (!upstreamEvidence) {
			incomplete = true
			continue
		}
		const source = canUseReview(dependency, upstreamEvidence, packageChangeRead.isPrivate, publicPackageNames)
			? reviewedSource(dependency, upstreamEvidence, performanceCallSites, packageChangeRead.repositoryUrl)
			: upstreamEvidence
		incomplete ||= hasMissingRelease(dependency, source, packageChangeRead.asOf)
		const replacementPackageName = await loadAlternative(dependency, source, sources, load, packageChangeRead.asOf)
		const replacementEvidence = sources.get(replacementPackageName ?? "")
		incomplete ||= replacementEvidence === null || replacementEvidence?.incomplete === true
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
	return { rows: [...rows, ...groupPackageRenames(packageRenames)], incomplete }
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
	load: NonNullable<PackageChangeRead["load"]>,
	now = new Date(),
): Promise<string | undefined> {
	const packageName = readReplacementPackageName(dependency, source) ?? source.replacementPackageName
	if (
		dependency.isPackageCallCoverageIncomplete ||
		!packageName ||
		packageName === dependency.packageName ||
		!toPackageReplacementReason(source, dependency.installedPackageVersion, now)
	) {
		return
	}
	await loadPackage(packageName, sources, load)
	return packageName
}

async function loadPackage(
	packageName: string,
	sources: Map<string, PackageReleaseEvidence | null>,
	load: NonNullable<PackageChangeRead["load"]>,
): Promise<PackageReleaseEvidence | null> {
	// A failed lookup also belongs to this read and must not be retried per workspace.
	if (!sources.has(packageName)) {
		sources.set(packageName, await load(packageName).catch(() => null))
	}
	return sources.get(packageName) ?? null
}

// Missing releases cannot establish that a repository has no actionable changes.
function hasMissingRelease(dependency: PackageDependency, source: PackageReleaseEvidence, asOf = new Date()): boolean {
	if (
		source.incomplete ||
		!source.packageMetadataByVersion[dependency.installedPackageVersion] ||
		!/^\d+\.\d+\.\d+$/.test(source.latestStablePackageVersion)
	) {
		return true
	}
	const documented = new Set(
		source.changes
			.filter((packageChangeSummary) => isPackageReleaseNoteAvailable(packageChangeSummary, asOf))
			.map((packageChangeSummary) => packageChangeSummary.version),
	)
	return Object.keys(source.packageMetadataByVersion).some(
		(packageVersion) =>
			/^\d+\.\d+\.\d+$/.test(packageVersion) &&
			Bun.semver.order(packageVersion, dependency.installedPackageVersion) > 0 &&
			Bun.semver.order(packageVersion, source.latestStablePackageVersion) <= 0 &&
			(!Number.isFinite(Date.parse(source.publishedAtByPackageVersion[packageVersion] ?? "")) ||
				(Date.parse(source.publishedAtByPackageVersion[packageVersion] ?? "") <= asOf.getTime() &&
					!documented.has(packageVersion))),
	)
}
