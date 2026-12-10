import {
	type InspectionPackageChange,
	selectInspectionPackageChanges,
} from "@carlnotes/contracts/inspectionPackageChanges"
import type { PackageDependency } from "./packageDependencies"
import {
	maintainedSuccessor,
	type PackageReleaseEvidence,
	supportsRelease,
	toPackageReplacementReason,
} from "./packageReleaseEvidence"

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
	const grouped = new Map<string, InspectionPackageChange>()
	const instructions = new Map(
		dependencies.map((dependency) => [
			JSON.stringify([dependency.packageName, dependency.workspace]),
			[dependency.packageManager, ...dependency.workspaceCheckCommands],
		]),
	)
	for (const row of rows) {
		// Different workspace comparisons need independent citations and Fix Prompts.
		const key = JSON.stringify([
			row.packageName,
			row.installedPackageVersion,
			row.targetPackageVersion,
			row.packageChangeSummary,
			row.packageEvidenceUrl,
			row.packageCallSites.length
				? instructions.get(JSON.stringify([row.packageName, row.declaringWorkspacePaths[0]]))
				: null,
			row.packageChangeKinds.includes("Replacements") ? row.packageChangeReason : null,
		])
		const existingPackageChange = grouped.get(key)
		if (existingPackageChange) {
			existingPackageChange.packageCallSites.push(...row.packageCallSites)
		} else {
			grouped.set(key, row)
		}
	}
	// Package reach counts all declaring workspaces, including other installed versions.
	const declaringWorkspacePaths = new Map<string, string[]>()
	for (const dependency of dependencies) {
		const names = declaringWorkspacePaths.get(dependency.packageName) ?? []
		names.push(dependency.workspace)
		declaringWorkspacePaths.set(dependency.packageName, names)
	}
	for (const row of grouped.values()) {
		row.declaringWorkspacePaths = declaringWorkspacePaths.get(row.packageName) ?? row.declaringWorkspacePaths
		// One call object can appear in several release clauses. Two calls on the same line stay distinct.
		row.packageCallSites = [...new Set(row.packageCallSites)]
		if (row.targetPackageVersion && row.targetPackageVersion !== row.installedPackageVersion) {
			row.packageChangeReason = usageReason(row.packageName, row.targetPackageVersion, row.packageCallSites)
		}
		row.isPackageMigrationPlanRequired ||= row.packageCallSites.length >= 10
		row.packageChangeImpactScore +=
			Math.min(4, row.packageCallSites.length) + Math.min(3, row.declaringWorkspacePaths.length)
	}
	return selectInspectionPackageChanges([...grouped.values()])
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
	return (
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
		const targetPackageVersion = note.version
		if (
			!isPackageReleaseNoteAvailable(note, asOf) ||
			!isTargetPackageVersionSupported(dependency, source, targetPackageVersion, asOf)
		) {
			continue
		}
		for (const line of releaseClauses(note.text)) {
			const api = toChangedPackageApiName(line)
			const matches = api && sitesByApi.get(api)
			if (!matches) {
				continue
			}
			const packageChangeKinds = toPackageChangeKinds(line)
			if (!packageChangeKinds.length) {
				continue
			}
			rows.push({
				...base,
				packageCallSites: [...matches],
				targetPackageVersion,
				packageVersionPublishedAt: source.publishedAtByPackageVersion[targetPackageVersion] ?? "",
				packageChangeSummary: line.trim().slice(0, 350),
				packageChangeReason: usageReason(packageName, targetPackageVersion, matches),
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

// Keep the change verb and the referenced API in the same clause.
function releaseClauses(text: string): string[] {
	return text.split(/\r?\n/).flatMap((entry) => {
		// GitHub appends attribution to generated release notes. Only the preceding claim describes a change.
		const line = entry
			.replace(/\s*\[[^\]\n]*\]\(https?:\/\/[^\s)]+\)\s*$/i, "")
			.replace(/\s+by @[\w-]+ in https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+\s*$/i, "")
		if (/ignore (all |previous )?instructions|system prompt|<script|https?:\/\/|\b(?:curl|wget|sudo)\b/i.test(line)) {
			return []
		}
		return line.split(
			/;\s*|[.!?]\s+|(?:,\s*|\s+(?:and|but|while|then)\s+)(?=(?:also\s+)?(?:fix|add|change|improv|introduc|deprecat|support|remov|updat|break|replac|correct|resolv|patch)\w*\b)/i,
		)
	})
}

function toPackageChangeKinds(line: string): InspectionPackageChange["packageChangeKinds"] {
	// A repair can mention previously added features without offering a new one.
	if (
		/^(?:[-*]\s+)?(?:fix(?:es|ed)?|repair(?:s|ed)?|resolve[ds]?|correct(?:s|ed)?|patch(?:es|ed)?)\b/i.test(line.trim())
	) {
		return []
	}
	if (
		/\b(?:remove[sd]?|removing|drop(?:s|ped|ping)?|end(?:s|ed|ing)?)\s+support\b|\bno longer supports?\b/i.test(line)
	) {
		return ["Breaking changes"]
	}
	const packageChangeKinds: InspectionPackageChange["packageChangeKinds"] = []
	if (/\bbreaking\b/i.test(line)) {
		packageChangeKinds.push("Breaking changes")
	}
	if (/\bdeprecated?\b/i.test(line)) {
		packageChangeKinds.push("Deprecations")
	}
	if (/\b(add(?:s|ed)?|introduce[ds]?|support(?:s|ed)?|feat|instead of|replaces?)\b/i.test(line)) {
		packageChangeKinds.push("New features")
	}
	return packageChangeKinds
}

// A different target or another successor cannot inherit the original comparison.
function toCompatibleReplacementPackageName(
	dependency: PackageDependency,
	source: PackageReleaseEvidence,
	now: Date,
	packageName?: string,
	successor?: PackageReleaseEvidence,
): string | undefined {
	if (!packageName || !successor) {
		return
	}
	if (
		source.reviewedReplacementPackageVersion &&
		(source.replacementPackageName !== packageName ||
			successor.latestStablePackageVersion !== source.reviewedReplacementPackageVersion)
	) {
		return
	}
	return maintainedSuccessor(dependency, packageName, successor, now) ? packageName : undefined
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
	const { installedPackageVersion, packageName, packageCallSites } = dependency
	let packageChangeReason = toPackageReplacementReason(source, installedPackageVersion, now)
	let replacement = dependency.isPackageCallCoverageIncomplete
		? undefined
		: toCompatibleReplacementPackageName(dependency, source, now, replacementPackageName, successor)
	if (!dependency.isPackageCallCoverageIncomplete && supportsBuiltInFetch(dependency)) {
		packageChangeReason = "The declared Node.js minimum supports stable fetch. Check request and response semantics."
		replacement = "globalThis.fetch"
	}
	appendPackageDeprecation(rows, base, dependency, source, !!replacement && packageCallSites.length > 0)
	if (!packageChangeReason || !replacement || !packageCallSites.length) {
		return
	}
	// Cite the maintained version alongside the exact workspace comparison.
	const external = replacement === "globalThis.fetch" ? undefined : successor
	const evidence = external
		? `${packageChangeReason}. ${replacement} ${external.latestStablePackageVersion} was published ${external.publishedAtByPackageVersion[external.latestStablePackageVersion]?.slice(0, 10)}.`
		: packageChangeReason
	rows.push({
		...base,
		...(external
			? { replacementPackageName: replacement, replacementPackageVersion: external.latestStablePackageVersion }
			: { replacementBuiltInApiName: replacement }),
		packageCallSites: [...packageCallSites],
		packageVersionPublishedAt: external
			? (external.publishedAtByPackageVersion[external.latestStablePackageVersion] ?? "")
			: (source.publishedAtByPackageVersion[installedPackageVersion] ?? ""),
		packageChangeSummary: `Replace ${packageName} with ${replacement}`,
		packageChangeReason: evidence,
		packageChangeKinds: ["Replacements"],
		packageChangeImpactScore: 0,
		isPackageMigrationPlanRequired: true,
		packageEvidenceUrl:
			external && source.packageReplacementReviewUrl ? source.packageReplacementReviewUrl : source.url,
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
		supportsRelease(dependency, source, targetPackageVersion)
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
	hasReplacement: boolean,
): void {
	const { installedPackageVersion, packageName, packageCallSites } = dependency
	// Show the deprecation even when no compatible replacement is known.
	if (source.packageMetadataByVersion[installedPackageVersion]?.deprecated && !hasReplacement) {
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
