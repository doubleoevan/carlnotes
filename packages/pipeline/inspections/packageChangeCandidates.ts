import {
	type InspectionPackageChange,
	selectInspectionPackageChanges,
} from "@carlnotes/contracts/inspectionPackageChanges"
import { type PackageDependency, toPackageVersionKey } from "./packageDependencies"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import {
	selectMaintainedPackageVersion,
	supportsPackageRelease,
	toPackageReplacementReason,
} from "./packageReleaseSupport"

/** Collects the release changes and replacements supported by this dependency’s call sites. */
export function packageChangeCandidates(
	dependency: PackageDependency,
	source: PackageReleaseEvidence,
	replacementPackageName?: string,
	successor?: PackageReleaseEvidence,
	asOf = new Date(),
): InspectionPackageChange[] {
	const { installedPackageVersion, packageName, workspace } = dependency
	const { latestStablePackageVersion } = source
	const rows: InspectionPackageChange[] = []
	const base = {
		packageName,
		installedPackageVersion,
		latestStablePackageVersion,
		declaringWorkspacePaths: [workspace],
	}
	// A prerelease tag cannot establish an adoption target.
	if (/^\d+\.\d+\.\d+$/.test(latestStablePackageVersion)) {
		appendFeatures(rows, base, dependency, source, asOf)
	}
	appendReplacement(rows, base, dependency, source, asOf, replacementPackageName, successor)
	return rows
}

export function groupPackageChanges(
	rows: InspectionPackageChange[],
	dependencies: PackageDependency[],
): InspectionPackageChange[] {
	// combine matching changes across workspaces
	const groupedChanges = new Map<string, InspectionPackageChange>()
	const instructions = new Map(
		dependencies.map((dependency) => [
			JSON.stringify([dependency.packageName, dependency.workspace]),
			[dependency.packageManager, ...dependency.workspaceCheckCommands],
		]),
	)
	for (const packageChange of rows) {
		// Different workspace comparisons need independent citations and Fix Prompts.
		const key = JSON.stringify([
			packageChange.packageName,
			packageChange.installedPackageVersion,
			packageChange.targetPackageVersion,
			packageChange.packageChangeSummary,
			packageChange.packageEvidenceUrl,
			packageChange.packageCallSites.length
				? instructions.get(JSON.stringify([packageChange.packageName, packageChange.declaringWorkspacePaths[0]]))
				: null,
			packageChange.packageChangeKinds.includes("Replacements") ? packageChange.packageChangeReason : null,
		])
		const existingPackageChange = groupedChanges.get(key)
		if (existingPackageChange) {
			existingPackageChange.packageCallSites.push(...packageChange.packageCallSites)
		} else {
			groupedChanges.set(key, packageChange)
		}
	}
	// Keep each release's declarations separate, including workspaces without calls.
	const workspacePathsByPackageVersion = new Map<string, string[]>()
	for (const [packageVersionKey, packageDependencies] of Map.groupBy(dependencies, toPackageVersionKey)) {
		workspacePathsByPackageVersion.set(
			packageVersionKey,
			[...new Set(packageDependencies.map(({ workspace }) => workspace))].sort(),
		)
	}
	for (const packageChange of groupedChanges.values()) {
		const declaringWorkspacePaths = workspacePathsByPackageVersion.get(toPackageVersionKey(packageChange))
		if (declaringWorkspacePaths) {
			packageChange.declaringWorkspacePaths = declaringWorkspacePaths
		}
		// One call object can appear in several release clauses. Two calls on the same line stay distinct.
		packageChange.packageCallSites = [...new Set(packageChange.packageCallSites)]
		if (
			packageChange.targetPackageVersion &&
			packageChange.targetPackageVersion !== packageChange.installedPackageVersion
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

function usageReason(
	packageName: string,
	targetPackageVersion: string,
	packageCallSites: InspectionPackageChange["packageCallSites"],
): string {
	const packageApiNames = [
		...new Set(packageCallSites.map((site) => (site.subpath ? `${site.subpath} (${site.api})` : site.api))),
	]
	return `${packageName} ${targetPackageVersion} changes ${packageApiNames.join(", ")} at ${packageCallSites.length} call ${packageCallSites.length === 1 ? "site" : "sites"}.`
}

// Registry release time and upstream note publication are independent.
export function isPackageReleaseNoteAvailable(note: PackageReleaseEvidence["changes"][number], asOf: Date): boolean {
	return note.publishedAt === undefined || Date.parse(note.publishedAt ?? "") <= asOf.getTime()
}

// Prefer the named target over incidental mentions in a condition or example.
function toChangedPackageApiName(line: string): string | undefined {
	const claim =
		line.split(
			/\s+(?:when|while|if|unless|because|although|except|where|using|without|before|after|instead of)\b/i,
			1,
		)[0] ?? ""
	const text = claim.replaceAll("`", "").trim()
	// Match the changed method in a qualified call instead of its package name.
	const methodName = text.match(
		/^(?:[-*]\s+)?(?:adds?|introduces?|deprecates?|removes?)\s+(?:[\w$]+\.)+([\w$]+)\(/i,
	)?.[1]
	return (
		methodName ??
		text.match(
			/^(?:[-*]\s+)?([\w$]+)\s+(?:now\s+)?(?:no longer supports|supports|adds|is deprecated|is breaking)\b/i,
		)?.[1] ??
		text.match(/\b(?:to|on|in)\s+([\w$]+)\b/i)?.[1] ??
		text.match(/\bsupport for\s+([\w$]+)\b/i)?.[1] ??
		text.match(
			/\b(?:add(?:s|ed)?|introduce[ds]?|support(?:s|ed)?|feat|replace[sd]?|deprecated?|breaking)\b[:\s-]+(?:support for\s+)?([\w$]+)/i,
		)?.[1]
	)
}

function appendFeatures(
	rows: InspectionPackageChange[],
	base: PackageChangeBase,
	dependency: PackageDependency,
	source: PackageReleaseEvidence,
	asOf: Date,
): void {
	const { installedPackageVersion, packageName, packageCallSites } = dependency
	if (!packageCallSites.length) {
		return
	}
	// A release can describe the same API in several clauses.
	const sitesByApi = Map.groupBy(packageCallSites, (site) => site.api)
	for (const note of source.changes) {
		// require evidence for a target release
		const targetPackageVersion = note.version
		if (
			!isPackageReleaseNoteAvailable(note, asOf) ||
			!isTargetPackageVersionSupported(dependency, source, targetPackageVersion, asOf)
		) {
			continue
		}
		// match release notes to api usage
		for (const { line, api, packageChangeKinds } of parseReleaseNote(note.text)) {
			const matchingCallSites = api && sitesByApi.get(api)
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
				packageVersionPublishedAt: source.publishedAtByPackageVersion[targetPackageVersion] ?? "",
				packageChangeSummary: line.trim().slice(0, 350),
				packageChangeReason: usageReason(packageName, targetPackageVersion, matchingCallSites),
				packageChangeKinds,
				packageChangeImpactScore: featurePoints(packageChangeKinds, line),
				packageEvidenceUrl: note.url,
				isPackageMigrationPlanRequired: installedPackageVersion.split(".")[0] !== targetPackageVersion.split(".")[0],
			})
		}
	}
}

type PackageChangeBase = Pick<
	InspectionPackageChange,
	"packageName" | "installedPackageVersion" | "latestStablePackageVersion" | "declaringWorkspacePaths"
>

type ReleaseNoteClause = {
	line: string
	api?: string
	packageChangeKinds: InspectionPackageChange["packageChangeKinds"]
}

// Keep the change verb and the referenced API in the same clause.
function parseReleaseNote(text: string): ReleaseNoteClause[] {
	let sectionKind: "Breaking changes" | "New features" | undefined
	return text.split(/\r?\n/).flatMap((entry) => {
		// Stop carrying a heading as soon as the next section starts.
		if (/^#{1,6}\s/.test(entry)) {
			sectionKind = /^#{1,6}\s+breaking( changes)?\s*$/i.test(entry)
				? "Breaking changes"
				: /^#{1,6}\s+new features\s*$/i.test(entry)
					? "New features"
					: undefined
			return []
		}

		// GitHub appends attribution to generated release notes. Only the preceding claim describes a change.
		const line = entry
			.replace(/\s*\[[^\]\n]*\]\(https?:\/\/[^\s)]+\)\s*$/i, "")
			.replace(/\s+by @[\w-]+ in https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+\s*$/i, "")
		if (/ignore (all |previous )?instructions|system prompt|<script|https?:\/\/|\b(?:curl|wget|sudo)\b/i.test(line)) {
			return []
		}
		return line
			.split(
				/;\s*|[.!?]\s+|(?:,\s*|\s+(?:and|but|while|then)\s+)(?=(?:also\s+)?(?:fix|add|change|improv|introduc|deprecat|support|remov|updat|break|replac|correct|resolv|patch)\w*\b)/i,
			)
			.map((line) => {
				// A heading supplies the change kind for bullets that start with a specific call.
				const bulletApiName = sectionKind && line.match(/^\s*[-*]\s+`([\w$]+)\(\)`/)?.[1]
				return {
					line,
					api: bulletApiName || toChangedPackageApiName(line),
					packageChangeKinds: bulletApiName && sectionKind ? [sectionKind] : toPackageChangeKinds(line),
				}
			})
	})
}

function toPackageChangeKinds(line: string): InspectionPackageChange["packageChangeKinds"] {
	// A repair can mention previously added features without offering a new one.
	if (
		/^(?:[-*]\s+)?(?:fix(?:es|ed)?|repair(?:s|ed)?|resolve[ds]?|correct(?:s|ed)?|patch(?:es|ed)?)\b/i.test(line.trim())
	) {
		return []
	}
	// treat dropped support as a breaking change
	if (
		/\b(?:remove[sd]?|removing|drop(?:s|ped|ping)?|end(?:s|ed|ing)?)\s+support\b|\bno longer supports?\b/i.test(line)
	) {
		return ["Breaking changes"]
	}
	// collect the reported kinds of change
	const packageChangeKinds: InspectionPackageChange["packageChangeKinds"] = []
	if (/\bbreaking\b/i.test(line)) {
		packageChangeKinds.push("Breaking changes")
	}
	// check deprecations and additions
	if (/\bdeprecated?\b/i.test(line)) {
		packageChangeKinds.push("Deprecations")
	}
	if (/\b(add(?:s|ed)?|introduce[ds]?|support(?:s|ed)?|feat|instead of|replaces?)\b/i.test(line)) {
		packageChangeKinds.push("New features")
	}
	return packageChangeKinds
}

// A different target or another successor cannot inherit the original comparison.
function selectReplacementPackageVersion(
	dependency: PackageDependency,
	source: PackageReleaseEvidence,
	now: Date,
	packageName?: string,
	successor?: PackageReleaseEvidence,
): string | undefined {
	// require a named successor
	if (!packageName || !successor) {
		return
	}
	// validate its reviewed version
	if (
		source.reviewedReplacementPackageVersion &&
		(source.replacementPackageName !== packageName ||
			successor.latestStablePackageVersion !== source.reviewedReplacementPackageVersion)
	) {
		return
	}
	// decide whether an earlier version qualifies
	const canUseEarlierVersion =
		!!source.packageMetadataByVersion[dependency.installedPackageVersion]?.deprecated &&
		!source.reviewedReplacementPackageVersion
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
	source: PackageReleaseEvidence,
	now: Date,
	replacementPackageName?: string,
	successor?: PackageReleaseEvidence,
): void {
	// check compatibility and replacement options
	const { installedPackageVersion, packageName, packageCallSites } = dependency
	let packageChangeReason = toPackageReplacementReason(source, installedPackageVersion, now)
	const compatiblePackageVersion = dependency.isPackageCallCoverageIncomplete
		? undefined
		: selectReplacementPackageVersion(dependency, source, now, replacementPackageName, successor)
	let replacementName = compatiblePackageVersion ? replacementPackageName : undefined
	// handle a global replacement
	if (!dependency.isPackageCallCoverageIncomplete && supportsBuiltInFetch(dependency)) {
		packageChangeReason = "The declared Node.js minimum supports stable fetch. Check request and response semantics."
		replacementName = "globalThis.fetch"
	}
	// check for a usable successor
	const hasPackageReplacement =
		!!compatiblePackageVersion && !!source.packageMetadataByVersion[installedPackageVersion]?.deprecated
	if (!packageChangeReason || !replacementName || (!hasPackageReplacement && !packageCallSites.length)) {
		// report the package deprecation
		appendPackageDeprecation(rows, base, dependency, source)
		return
	}
	// Cite the maintained version alongside the exact workspace comparison.
	const replacementPackageVersion = replacementName === "globalThis.fetch" ? undefined : compatiblePackageVersion
	const publishedAt = replacementPackageVersion
		? successor?.publishedAtByPackageVersion[replacementPackageVersion]
		: source.publishedAtByPackageVersion[installedPackageVersion]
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
			replacementPackageVersion && source.packageReplacementReviewUrl ? source.packageReplacementReviewUrl : source.url,
	})
}

function isTargetPackageVersionSupported(
	dependency: PackageDependency,
	source: PackageReleaseEvidence,
	targetPackageVersion: string,
	asOf: Date,
): boolean {
	return (
		Date.parse(source.publishedAtByPackageVersion[targetPackageVersion] ?? "") <= asOf.getTime() &&
		Bun.semver.order(dependency.installedPackageVersion, targetPackageVersion) < 0 &&
		Bun.semver.order(targetPackageVersion, source.latestStablePackageVersion) <= 0 &&
		supportsPackageRelease(dependency, source, targetPackageVersion)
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
	source: PackageReleaseEvidence,
): void {
	const { installedPackageVersion, packageName, packageCallSites } = dependency
	// Show the deprecation even when no compatible replacement is known.
	if (source.packageMetadataByVersion[installedPackageVersion]?.deprecated) {
		rows.push({
			...base,
			packageCallSites: [...packageCallSites],
			packageVersionPublishedAt: source.publishedAtByPackageVersion[installedPackageVersion] ?? "",
			packageChangeSummary: `${packageName} ${installedPackageVersion} is deprecated.`,
			packageChangeReason:
				"The author deprecated this release. Check the migration guidance before choosing a replacement.",
			packageChangeKinds: ["Deprecations"],
			packageChangeImpactScore: 0,
			isPackageMigrationPlanRequired: false,
			packageEvidenceUrl: `${source.url}/v/${installedPackageVersion}`,
		})
	}
}
