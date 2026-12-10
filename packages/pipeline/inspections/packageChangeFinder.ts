import {
	type InspectionPackageChange,
	selectInspectionPackageChanges,
} from "@carlnotes/contracts/inspectionPackageChanges"
import type { FindingPassCheckpoint } from "./inspectionCheckpoint"
import type { InspectionFinderOptions } from "./inspectionFinder"
import { groupPackageChanges, isPackageReleaseNoteAvailable, packageChangeCandidates } from "./packageChangeCandidates"
import { type PackageDependency, readDependencies } from "./packageDependencies"
import {
	createPackageReleaseEvidenceReader,
	isKnownPublicVersion,
	type PackageReleaseEvidence,
	toPackageReplacementReason,
} from "./packageReleaseEvidence"
import { type PerformanceSite, reviewedSource } from "./packageReplacementReviews"
import { rankPackageFeatureAdoptions } from "./rankPackageFeatureAdoptions"
import { toPassFindings } from "./verifyInspectionFinding"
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
export async function findPackageChangeFindings(options: InspectionFinderOptions): Promise<FindingPassCheckpoint> {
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
	const { findings, fixGuidanceByPackageChangeActionId } = verifyPackageChanges(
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
		findings: toPassFindings(findings),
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
	const knownPublic = new Set(
		dependencies
			.filter(
				(dependency) =>
					dependency.hasPublicPackageArchive ||
					isKnownPublicVersion(dependency.packageName, dependency.installedPackageVersion),
			)
			.map((dependency) => dependency.packageName),
	)
	const rows: InspectionPackageChange[] = []
	const load = packageChangeRead.load ?? createPackageReleaseEvidenceReader(undefined, packageChangeRead.asOf)
	// Look up each public package once for the selected commit.
	for (const dependency of dependencies) {
		signal?.throwIfAborted()
		if (packageChangeRead.isPrivate && !knownPublic.has(dependency.packageName)) {
			incomplete = true
			continue
		}
		const upstream = await loadPackage(dependency.packageName, sources, load)
		if (!upstream) {
			incomplete = true
			continue
		}
		const source = canUseReview(dependency, upstream, packageChangeRead.isPrivate, knownPublic)
			? reviewedSource(dependency, upstream, performanceCallSites, packageChangeRead.repositoryUrl)
			: upstream
		incomplete ||= hasMissingRelease(dependency, source, packageChangeRead.asOf)
		const replacementPackageName = await loadAlternative(dependency, source, sources, load, packageChangeRead.asOf)
		const successor = sources.get(replacementPackageName ?? "")
		incomplete ||= successor === null || successor?.incomplete === true
		rows.push(
			...packageChangeCandidates(
				dependency,
				source,
				replacementPackageName,
				successor ?? undefined,
				packageChangeRead.asOf,
			).map((change) => ({ ...change, packageRepositoryUrl: upstream.packageRepositoryUrl })),
		)
	}
	signal?.throwIfAborted()
	return { rows, incomplete }
}

// A workspace comparison applies only to its own alternative, after the author's choice.
function canUseReview(
	dependency: PackageDependency,
	source: PackageReleaseEvidence,
	isPrivate: boolean,
	knownPublic: Set<string>,
): boolean {
	const review = dependency.review
	if (!review || (isPrivate && !knownPublic.has(review.replacementPackageName))) {
		return false
	}
	const named = authorSuccessor(dependency, source)
	return !named || named === review.replacementPackageName
}

function authorSuccessor(dependency: PackageDependency, source: PackageReleaseEvidence): string | undefined {
	return source.packageMetadataByVersion[dependency.installedPackageVersion]?.deprecated?.match(
		/\b(?:use|migrate to|replaced by)\s+(@?[\w.-]+(?:\/[\w.-]+)?)/i,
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
	const packageName = authorSuccessor(dependency, source) ?? source.replacementPackageName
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
		(version) =>
			/^\d+\.\d+\.\d+$/.test(version) &&
			Bun.semver.order(version, dependency.installedPackageVersion) > 0 &&
			Bun.semver.order(version, source.latestStablePackageVersion) <= 0 &&
			(!Number.isFinite(Date.parse(source.publishedAtByPackageVersion[version] ?? "")) ||
				(Date.parse(source.publishedAtByPackageVersion[version] ?? "") <= asOf.getTime() && !documented.has(version))),
	)
}
