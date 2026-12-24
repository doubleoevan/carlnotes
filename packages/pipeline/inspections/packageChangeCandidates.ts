import {
	type InspectionPackageChange,
	selectInspectionPackageChanges,
} from "@carlnotes/contracts/inspectionPackageChanges"
import { satisfiesComposerConstraint, toCaretConstraint } from "./composerVersions"
import { describeDeprecation, describeNextMajor, usageReason } from "./packageChangeText"
import { type PackageDependency, toPackageVersionKey } from "./packageDependencies"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { isPackageReleaseNoteAvailable, listReleaseNoteClauses, toCallSiteFinder } from "./packageReleaseNotes"
import {
	isLaterRelease,
	isReplacementNamedByRegistry,
	selectMaintainedPackageVersion,
	supportsPackageRelease,
	toPackageReplacementReason,
} from "./packageReleaseSupport"
import { isBreakingCrateRelease, toMajorVersion, toVersionRules } from "./packageVersions"

/**
 * Collects a dependency's release changes at its call sites, its next major version and its replacement or deprecation.
 */
export function packageChangeCandidates(
	dependency: PackageDependency,
	releaseEvidence: PackageReleaseEvidence,
	replacementPackageName?: string,
	successor?: PackageReleaseEvidence,
	asOf = new Date(),
): InspectionPackageChange[] {
	const { installedPackageVersion, packageName, workspace } = dependency
	const { latestStablePackageVersion } = releaseEvidence
	const rows: InspectionPackageChange[] = []
	const base = {
		// a row with no ecosystem is an npm package
		...(dependency.ecosystem && dependency.ecosystem !== "npm" ? { ecosystem: dependency.ecosystem } : {}),
		packageName,
		installedPackageVersion,
		latestStablePackageVersion,
		declaringWorkspacePaths: [workspace],
		...(dependency.declarationPath ? { declarationPath: dependency.declarationPath } : {}),
		...(dependency.ecosystem === "maven" || dependency.ecosystem === "composer"
			? { declarationLine: dependency.declarationLine }
			: {}),
	}
	// A prerelease tag cannot establish an adoption target.
	if (toVersionRules(dependency.ecosystem).isStableVersion(latestStablePackageVersion)) {
		// Consider adoption and review only for stable releases.
		appendFeatures(rows, base, dependency, releaseEvidence, asOf)
		appendNextMajor(rows, base, dependency, releaseEvidence, asOf)
	}
	appendReplacement(rows, base, dependency, releaseEvidence, asOf, replacementPackageName, successor)
	return rows
}

function groupingKey(packageChange: InspectionPackageChange, instructions: Map<string, string[]>): string {
	return JSON.stringify([
		packageChange.ecosystem ?? "npm",
		packageChange.packageName,
		packageChange.installedPackageVersion,
		packageChange.targetPackageVersion,
		packageChange.packageChangeSummary,
		packageChange.packageEvidenceUrl,
		// Keep workspace guidance with the calls it applies to.
		packageChange.packageCallSites.length
			? instructions.get(
					JSON.stringify([
						packageChange.ecosystem ?? "npm",
						packageChange.packageName,
						packageChange.declaringWorkspacePaths[0],
					]),
				)
			: null,
		// Distinguish replacements with different causes.
		packageChange.packageChangeKinds.includes("Replacements") ? packageChange.packageChangeReason : null,
	])
}

export function groupPackageChanges(
	rows: InspectionPackageChange[],
	dependencies: PackageDependency[],
): InspectionPackageChange[] {
	// combine matching changes across workspaces
	const groupedChanges = new Map<string, InspectionPackageChange>()
	const instructions = new Map(
		dependencies.map((dependency) => [
			JSON.stringify([dependency.ecosystem ?? "npm", dependency.packageName, dependency.workspace]),
			[dependency.packageManager, ...dependency.workspaceCheckCommands],
		]),
	)
	for (const packageChange of rows) {
		// Different workspace comparisons need independent citations and Fix Prompts.
		const key = groupingKey(packageChange, instructions)
		const existingPackageChange = groupedChanges.get(key)
		if (existingPackageChange) {
			// a spread of many call sites can pass the limit on a call's arguments
			for (const packageCallSite of packageChange.packageCallSites) {
				existingPackageChange.packageCallSites.push(packageCallSite)
			}
		} else {
			groupedChanges.set(key, packageChange)
		}
	}
	// Keep each release's declarations separate, including workspaces without calls.
	const declaringWorkspacesByPackageVersion = listDeclaringWorkspaces(dependencies)
	for (const packageChange of groupedChanges.values()) {
		Object.assign(packageChange, declaringWorkspacesByPackageVersion.get(toPackageVersionKey(packageChange)))
		// One call object can appear in several release clauses. Two calls on the same line stay distinct.
		packageChange.packageCallSites = [...new Set(packageChange.packageCallSites)]
		if (
			packageChange.targetPackageVersion &&
			packageChange.targetPackageVersion !== packageChange.installedPackageVersion &&
			packageChange.packageCallSites.length
		) {
			packageChange.packageChangeReason = usageReason(
				packageChange.packageName,
				packageChange.targetPackageVersion,
				packageChange.packageCallSites,
			)
		}
		packageChange.isPackageMigrationPlanRequired ||= packageChange.packageCallSites.length >= 10
		packageChange.packageChangeImpactScore +=
			Math.min(4, packageChange.packageCallSites.length) + Math.min(3, packageChange.declaringWorkspacePaths.length)
	}
	return selectInspectionPackageChanges([...groupedChanges.values()])
}

type DeclaringWorkspaces = Pick<InspectionPackageChange, "declaringWorkspacePaths" | "isDeclaredPackageVersion">

// List the workspaces of each package version. The version is installed only if every one of them confirms it.
function listDeclaringWorkspaces(dependencies: PackageDependency[]): Map<string, DeclaringWorkspaces> {
	const declaringWorkspacesByPackageVersion = new Map<string, DeclaringWorkspaces>()
	for (const [packageVersionKey, packageDependencies] of Map.groupBy(dependencies, toPackageVersionKey)) {
		declaringWorkspacesByPackageVersion.set(packageVersionKey, {
			declaringWorkspacePaths: [...new Set(packageDependencies.map(({ workspace }) => workspace))].sort(),
			...(packageDependencies.some(({ isDeclaredPackageVersion }) => isDeclaredPackageVersion)
				? { isDeclaredPackageVersion: true }
				: {}),
		})
	}
	return declaringWorkspacesByPackageVersion
}

function appendFeatures(
	rows: InspectionPackageChange[],
	base: PackageChangeBase,
	dependency: PackageDependency,
	releaseEvidence: PackageReleaseEvidence,
	asOf: Date,
): void {
	const { packageName, packageCallSites } = dependency
	if (!packageCallSites.length) {
		return
	}
	// A release can describe the same API in several clauses.
	const findCallSites = toCallSiteFinder(dependency)
	for (const note of releaseEvidence.changes) {
		// require evidence for a target release
		const targetPackageVersion = note.version
		if (
			!isPackageReleaseNoteAvailable(note, asOf) ||
			!isTargetPackageVersionSupported(dependency, releaseEvidence, targetPackageVersion, asOf)
		) {
			continue
		}
		// match release notes to api usage
		for (const { line, api: apiName, packageChangeKinds } of listReleaseNoteClauses(note, dependency)) {
			const matchingCallSites = apiName && findCallSites(apiName)
			if (!matchingCallSites) {
				continue
			}
			// skip clauses without a recognized change kind
			if (!packageChangeKinds.length) {
				continue
			}
			// add a candidate backed by a call site
			rows.push({
				...base,
				packageCallSites: [...matchingCallSites],
				targetPackageVersion,
				packageVersionPublishedAt: releaseEvidence.publishedAtByPackageVersion[targetPackageVersion] ?? "",
				packageChangeSummary: line.trim().slice(0, 350),
				packageChangeReason: usageReason(packageName, targetPackageVersion, matchingCallSites),
				packageChangeKinds,
				packageChangeImpactScore: featurePoints(packageChangeKinds, line),
				packageEvidenceUrl: note.url,
				isPackageMigrationPlanRequired: isBreakingRelease(dependency, targetPackageVersion),
			})
		}
	}
}

// whether a release can break the code that uses the installed version. Cargo and Composer count a 0.x version by its
// first number that is not zero, and every other ecosystem counts by the major number
function isBreakingRelease(
	{ ecosystem, installedPackageVersion }: PackageDependency,
	targetPackageVersion: string,
): boolean {
	if (ecosystem === "cargo") {
		return isBreakingCrateRelease(installedPackageVersion, targetPackageVersion)
	}
	// read Composer's compatible versions from the caret constraint of the installed version
	if (ecosystem === "composer") {
		return !satisfiesComposerConstraint(targetPackageVersion, toCaretConstraint(installedPackageVersion))
	}
	return toMajorVersion(installedPackageVersion) !== toMajorVersion(targetPackageVersion)
}

// add the next major of a package whose major version changes more than the package
function appendNextMajor(
	rows: InspectionPackageChange[],
	base: PackageChangeBase,
	dependency: PackageDependency,
	releaseEvidence: PackageReleaseEvidence,
	asOf: Date,
): void {
	const { installedPackageVersion, packageCallSites } = dependency
	const targetPackageVersion = releaseEvidence.latestStablePackageVersion
	const nextMajor = describeNextMajor(dependency, targetPackageVersion)

	// skip the next major if a breaking change that the notes tie to a call already names the new major
	const hasBreakingChange = rows.some(
		(row) =>
			row.packageChangeKinds.includes("Breaking changes") &&
			toMajorVersion(row.targetPackageVersion ?? "") === toMajorVersion(targetPackageVersion),
	)

	// skip a release that is no next major or that the workspace cannot run
	if (
		!nextMajor ||
		!(toMajorVersion(targetPackageVersion) > toMajorVersion(installedPackageVersion)) ||
		hasBreakingChange ||
		!isTargetPackageVersionSupported(dependency, releaseEvidence, targetPackageVersion, asOf)
	) {
		return
	}

	// cite the release's own notes if it has any
	const releaseNote = releaseEvidence.changes.find(
		(packageReleaseNote) =>
			packageReleaseNote.version === targetPackageVersion && isPackageReleaseNoteAvailable(packageReleaseNote, asOf),
	)
	rows.push({
		...base,
		...nextMajor,
		packageCallSites: [...packageCallSites],
		targetPackageVersion,
		packageVersionPublishedAt: releaseEvidence.publishedAtByPackageVersion[targetPackageVersion] ?? "",
		packageChangeKinds: ["Breaking changes"],
		packageChangeImpactScore: 0,
		packageEvidenceUrl: releaseNote?.url ?? nextMajor.packageEvidenceUrl,
		isPackageMigrationPlanRequired: true,
	})
}

type PackageChangeBase = Pick<
	InspectionPackageChange,
	"ecosystem" | "packageName" | "installedPackageVersion" | "latestStablePackageVersion" | "declaringWorkspacePaths"
>

// A different target or another successor cannot inherit the original comparison.
function selectReplacementPackageVersion(
	dependency: PackageDependency,
	releaseEvidence: PackageReleaseEvidence,
	now: Date,
	packageName?: string,
	successor?: PackageReleaseEvidence,
): string | undefined {
	// require a named successor
	if (!packageName || !successor) {
		return
	}
	// drop a replacement if a use was missed, because that use can rule it out
	if (dependency.isPackageCallCoverageIncomplete && !isReplacementNamedByRegistry(dependency)) {
		return
	}
	// validate its reviewed version
	if (
		releaseEvidence.reviewedReplacementPackageVersion &&
		(releaseEvidence.replacementPackageName !== packageName ||
			successor.latestStablePackageVersion !== releaseEvidence.reviewedReplacementPackageVersion)
	) {
		return
	}
	// decide whether an earlier version qualifies
	const canUseEarlierVersion =
		!!releaseEvidence.packageMetadataByVersion[dependency.installedPackageVersion]?.deprecated &&
		!releaseEvidence.reviewedReplacementPackageVersion
	return selectMaintainedPackageVersion(dependency, packageName, successor, now, canUseEarlierVersion)
}

function supportsBuiltInFetch(dependency: PackageDependency): boolean {
	return (
		dependency.node !== null &&
		dependency.packageName === "node-fetch" &&
		Bun.semver.satisfies(dependency.node, ">=21") &&
		dependency.packageCallSites.every((site) => site.simpleFetch === true)
	)
}

function appendReplacement(
	rows: InspectionPackageChange[],
	base: PackageChangeBase,
	dependency: PackageDependency,
	releaseEvidence: PackageReleaseEvidence,
	now: Date,
	replacementPackageName?: string,
	successor?: PackageReleaseEvidence,
): void {
	// check compatibility and replacement options
	const { installedPackageVersion, packageName, packageCallSites } = dependency
	let packageChangeReason = toPackageReplacementReason(releaseEvidence, installedPackageVersion, now)
	const compatiblePackageVersion = selectReplacementPackageVersion(
		dependency,
		releaseEvidence,
		now,
		replacementPackageName,
		successor,
	)
	let replacementName = compatiblePackageVersion ? replacementPackageName : undefined
	// handle a global replacement
	if (!dependency.isPackageCallCoverageIncomplete && supportsBuiltInFetch(dependency)) {
		packageChangeReason = "The declared Node.js minimum supports stable fetch. Check request and response semantics."
		replacementName = "globalThis.fetch"
	}
	// check for a usable successor. a distribution or a crate is replaced only where the code uses it
	const hasPackageReplacement =
		dependency.ecosystem !== "pypi" &&
		dependency.ecosystem !== "cargo" &&
		!!compatiblePackageVersion &&
		!!releaseEvidence.packageMetadataByVersion[installedPackageVersion]?.deprecated
	if (!packageChangeReason || !replacementName || (!hasPackageReplacement && !packageCallSites.length)) {
		// report the package deprecation
		appendPackageDeprecation(rows, base, dependency, releaseEvidence)
		return
	}
	// Cite the maintained version alongside the exact workspace comparison.
	const replacementPackageVersion = replacementName === "globalThis.fetch" ? undefined : compatiblePackageVersion
	const publishedAt = replacementPackageVersion
		? successor?.publishedAtByPackageVersion[replacementPackageVersion]
		: releaseEvidence.publishedAtByPackageVersion[installedPackageVersion]
	const replacementReason = replacementPackageVersion
		? `${packageChangeReason}. ${replacementName} ${replacementPackageVersion} was published ${publishedAt?.slice(0, 10)}.`
		: packageChangeReason
	rows.push({
		...base,
		...(replacementPackageVersion
			? { replacementPackageName: replacementName, replacementPackageVersion }
			: { replacementBuiltInApiName: replacementName }),
		packageCallSites: [...packageCallSites],
		packageVersionPublishedAt: publishedAt ?? "",
		packageChangeSummary: `Replace ${packageName} with ${replacementName}`,
		packageChangeReason: replacementReason,
		packageChangeKinds: ["Replacements"],
		packageChangeImpactScore: 0,
		isPackageMigrationPlanRequired: true,
		packageEvidenceUrl:
			replacementPackageVersion && releaseEvidence.packageReplacementReviewUrl
				? releaseEvidence.packageReplacementReviewUrl
				: releaseEvidence.url,
	})
}

function isTargetPackageVersionSupported(
	dependency: PackageDependency,
	releaseEvidence: PackageReleaseEvidence,
	targetPackageVersion: string,
	asOf: Date,
): boolean {
	// a target is published, later than the installed version, no later than the latest release, and compatible
	const { compareVersions } = toVersionRules(dependency.ecosystem)
	return (
		Date.parse(releaseEvidence.publishedAtByPackageVersion[targetPackageVersion] ?? "") <= asOf.getTime() &&
		isLaterRelease(dependency, releaseEvidence, targetPackageVersion) &&
		compareVersions(targetPackageVersion, releaseEvidence.latestStablePackageVersion) <= 0 &&
		supportsPackageRelease(dependency, releaseEvidence, targetPackageVersion)
	)
}

function featurePoints(packageChangeKinds: InspectionPackageChange["packageChangeKinds"], line: string): number {
	const replacement = /\b(?:instead of|replaces?|supersedes?)\b/i.test(line) ? 4 : 0
	return replacement + (packageChangeKinds.includes("Deprecations") ? 2 : 0)
}

function appendPackageDeprecation(
	rows: InspectionPackageChange[],
	base: PackageChangeBase,
	dependency: PackageDependency,
	releaseEvidence: PackageReleaseEvidence,
): void {
	const { installedPackageVersion, packageCallSites } = dependency
	// show the deprecation even if no compatible replacement is known
	if (releaseEvidence.packageMetadataByVersion[installedPackageVersion]?.deprecated) {
		rows.push({
			...base,
			...describeDeprecation(dependency, releaseEvidence),
			packageCallSites: [...packageCallSites],
			packageVersionPublishedAt: releaseEvidence.publishedAtByPackageVersion[installedPackageVersion] ?? "",
			packageChangeKinds: ["Deprecations"],
			packageChangeImpactScore: 0,
			isPackageMigrationPlanRequired: false,
		})
	}
}
