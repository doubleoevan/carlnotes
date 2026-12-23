// a package's release notes read for their changes. each clause has a package API and its kinds of change
import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import type { PackageDependency } from "./packageDependencies"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { distributionForImport } from "./pythonProjects"

type PackageReleaseNote = PackageReleaseEvidence["changes"][number]

/**
 * Checks whether a release note was published by the time given, which can differ from the registry's release time.
 */
export function isPackageReleaseNoteAvailable(releaseNote: PackageReleaseNote, asOf: Date): boolean {
	return releaseNote.publishedAt === undefined || Date.parse(releaseNote.publishedAt ?? "") <= asOf.getTime()
}

// Match the reader's qualified Python API after removing only the distribution's import name.
function pythonApiName(name: string, distribution: string): string {
	const separator = name.indexOf(".")
	if (separator < 0 || distributionForImport(name.slice(0, separator)) !== distribution) {
		return name
	}
	return name.slice(separator + 1)
}

// make a Rust path such as Kettle::boil read as one name to the patterns of a clause: `$` is part of a name to every
// pattern and never part of a Rust path. the crate's own name at the start of a path is dropped, as the source reader
// drops it from a call site's API. a clause of another ecosystem is returned as it is
function toApiText(noteLine: string, crateName?: string): string {
	if (!crateName) {
		return noteLine
	}
	const crateCodeName = RegExp.escape(crateName.replaceAll("-", "_"))
	return noteLine.replaceAll(new RegExp(`\\b${crateCodeName}::`, "g"), "").replaceAll("::", "$")
}

// turn each $ of a name that a Rust clause matched back into ::
function toApiPath(apiName: string | undefined, crateName?: string): string | undefined {
	return crateName ? apiName?.replaceAll("$", "::") : apiName
}

// prefer the named API over a passing mention in a condition or example
function toChangedPackageApiName(line: string, pythonDistribution?: string): string | undefined {
	const claim =
		line.split(
			/\s+(?:when|while|if|unless|because|although|except|where|using|without|before|after|instead of)\b/i,
			1,
		)[0] ?? ""
	const text = claim.replaceAll("`", "").trim()
	// Retain the Python receiver when a release names a method on a class or submodule.
	if (pythonDistribution) {
		const qualified = text.match(
			/^(?:[-*]\s+)?(?:(?:add(?:s|ed)?|introduce[ds]?|deprecates?|removes?|supports?)\s+(?:support for\s+)?)?((?:\w+\.)+\w+)(?=\(|\s|$)/i,
		)?.[1]
		if (qualified) {
			return pythonApiName(qualified, pythonDistribution)
		}
	}
	// match the changed method in a qualified call instead of its package name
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

type ReleaseNoteClause = {
	line: string
	api?: string
	packageChangeKinds: InspectionPackageChange["packageChangeKinds"]
}

// the clauses of each note. every workspace that uses a package reads the same notes
const clausesByNote = new WeakMap<PackageReleaseNote, ReleaseNoteClause[]>()

/**
 * Lists a release note's clauses, each with the package API that it names and the kinds of change that it reports.
 */
export function listReleaseNoteClauses(releaseNote: PackageReleaseNote, dependency: NotedPackage): ReleaseNoteClause[] {
	return clausesByNote.getOrInsertComputed(releaseNote, () => splitReleaseNote(releaseNote.text, dependency))
}

type NotedPackage = Pick<PackageDependency, "ecosystem" | "packageName">

function splitReleaseNote(noteText: string, dependency: NotedPackage): ReleaseNoteClause[] {
	const pythonDistribution = dependency.ecosystem === "pypi" ? dependency.packageName : undefined
	const crateName = dependency.ecosystem === "cargo" ? dependency.packageName : undefined
	let sectionKind: "Breaking changes" | "New features" | undefined
	return noteText.split(/\r?\n/).flatMap((entry) => {
		// stop applying a heading as soon as the next section starts
		if (/^#{1,6}\s/.test(entry)) {
			sectionKind = /^#{1,6}\s+breaking( changes)?\s*$/i.test(entry)
				? "Breaking changes"
				: /^#{1,6}\s+new features\s*$/i.test(entry)
					? "New features"
					: undefined
			return []
		}

		// drop the attribution that GitHub appends to generated release notes. only the preceding claim describes a change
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
				// take the change kind from the heading for a bullet that starts with a specific call
				const apiText = toApiText(line, crateName)
				const bullet =
					sectionKind &&
					apiText.match(pythonDistribution ? /^\s*[-*]\s+`([\w.]+)\(\)`/ : /^\s*[-*]\s+`([\w$]+)\(\)`/)?.[1]
				const bulletApiName = pythonDistribution && bullet ? pythonApiName(bullet, pythonDistribution) : bullet
				const apiName = bulletApiName || toChangedPackageApiName(apiText, pythonDistribution)
				return {
					line,
					api: toApiPath(apiName, crateName),
					packageChangeKinds: bulletApiName && sectionKind ? [sectionKind] : toPackageChangeKinds(line),
				}
			})
	})
}

type PackageCallSites = PackageDependency["packageCallSites"]

// the most names of a Rust path's end that a clause is matched with. a clause names a method, its type and at most the
// two modules above the type, and the limit keeps a crate with many calls to three entries for each call
const MAX_PATH_END_NAMES = 4

/**
 * Returns the lookup of a dependency's call sites by the API that a clause names. A note names a Rust path from any
 * module of the crate, so a path of two to four names also matches the end of a call site's longer path.
 */
export function toCallSiteFinder({
	ecosystem,
	packageCallSites,
}: Pick<PackageDependency, "ecosystem" | "packageCallSites">): (apiName: string) => PackageCallSites | undefined {
	const sitesByApi = Map.groupBy(packageCallSites, (packageCallSite) => packageCallSite.api)
	const sitesByPathEnd = ecosystem === "cargo" ? groupByPathEnd(packageCallSites) : undefined
	return (apiName) => sitesByApi.get(apiName) ?? (apiName.includes("::") ? sitesByPathEnd?.get(apiName) : undefined)
}

// group a crate's call sites by the ends of their paths. the whole path is left out, because the call sites are grouped
// by their whole paths already
function groupByPathEnd(packageCallSites: PackageCallSites): Map<string, PackageCallSites> {
	const sitesByPathEnd = new Map<string, PackageCallSites>()
	for (const packageCallSite of packageCallSites) {
		const pathNames = packageCallSite.api.split("::")
		const longestEnd = Math.min(MAX_PATH_END_NAMES, pathNames.length - 1)
		// one name alone is left out too, because it can belong to any type
		for (let nameCount = 2; nameCount <= longestEnd; nameCount++) {
			const pathEnd = pathNames.slice(-nameCount).join("::")
			sitesByPathEnd.getOrInsertComputed(pathEnd, () => []).push(packageCallSite)
		}
	}
	return sitesByPathEnd
}

function toPackageChangeKinds(line: string): InspectionPackageChange["packageChangeKinds"] {
	// a repair can mention previously added features without offering a new feature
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
