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

// the dot before a member of a .NET type. a type and its members start with a capital letter
const DOTNET_MEMBER_DOT_PATTERN = /(?<=\b\p{Lu}\w*)\.(?=\p{Lu})/gu

// make a path such as Kettle::boil, Kitchen\Kettle::boil or Kettle.Boil read as one name to the patterns of a clause:
// `$` is part of a name to every pattern and separates no names of a Rust, PHP or .NET path. the crate's own name at
// the start of a path is dropped, as the source reader drops it from a call site's API. a clause of another ecosystem
// is returned as it is
function toApiText(noteLine: string, notedPackage: NotedPackage): string {
	if (notedPackage.ecosystem === "nuget") {
		return noteLine.replaceAll(DOTNET_MEMBER_DOT_PATTERN, "$")
	}
	// write one $ for the separator before a PHP member, and two for the separator of namespaces
	if (notedPackage.ecosystem === "composer") {
		return noteLine.replaceAll("\\", () => "$$").replaceAll(/::|->/g, "$")
	}
	if (notedPackage.ecosystem !== "cargo") {
		return noteLine
	}
	// write a crate's name with underscores, as Rust code does
	const crateCodeName = RegExp.escape(notedPackage.packageName.replaceAll("-", "_"))
	return noteLine.replaceAll(new RegExp(`\\b${crateCodeName}::`, "g"), "").replaceAll("::", "$")
}

// turn each $ of a name that a Rust, PHP or .NET clause matched back into its separator. a full PHP name can start with one
function toApiPath(apiName: string | undefined, notedPackage: NotedPackage): string | undefined {
	if (notedPackage.ecosystem === "nuget") {
		return apiName?.replaceAll("$", ".")
	}
	// two $ separate the namespaces of PHP
	if (notedPackage.ecosystem === "composer") {
		return apiName?.replaceAll("$$", "\\").replaceAll("$", "::").replace(/^\\/, "")
	}
	return notedPackage.ecosystem === "cargo" ? apiName?.replaceAll("$", "::") : apiName
}

// prefer the named API over a passing mention in a condition or example
function toChangedPackageApiName(line: string, pythonDistribution?: string): string | undefined {
	const claim =
		line.split(
			/(?<!\s)\s+(?:when|while|if|unless|because|although|except|where|using|without|before|after|instead of)\b/i,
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

// a line that tells a coding agent what to do, links somewhere or has a command of a shell, of PowerShell or of NuGet.
// a Fix Prompt quotes a release note, so none of its text comes from such a line
const UNSAFE_NOTE_PATTERN =
	/ignore (all |previous )?instructions|system prompt|<script|https?:\/\/|\b(?:curl|wget|sudo|irm|iwr|iex|invoke-(?:webrequest|restmethod|expression|command)|install-package)\b|\b(?:powershell|pwsh)(?:\.exe)?\s+[-/]|\b(?:nuget(?:\.exe)?|dotnet\s+tool)\s+(?:install|update|run)\b|\bdotnet\s+add\s+(?:\S+\s+)?package\b/i

// a pattern that starts with a run of spaces starts at its first one, so a long run is read once
function splitReleaseNote(noteText: string, dependency: NotedPackage): ReleaseNoteClause[] {
	const pythonDistribution = dependency.ecosystem === "pypi" ? dependency.packageName : undefined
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
			.replace(/(?<!\s)\s*\[[^[\]\n]*\]\(https?:\/\/[^\s)]+\)\s*$/i, "")
			.replace(/(?<!\s)\s+by @[\w-]+ in https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+\s*$/i, "")
		if (UNSAFE_NOTE_PATTERN.test(line)) {
			return []
		}
		return line
			.split(
				/;\s*|[.!?]\s+|(?:,\s*|(?<!\s)\s+(?:and|but|while|then)\s+)(?=(?:also\s+)?(?:fix|add|change|improv|introduc|deprecat|support|remov|updat|break|replac|correct|resolv|patch)\w*\b)/i,
			)
			.map((line) => {
				// take the change kind from the heading for a bullet that starts with a specific call
				const apiText = toApiText(line, dependency)
				const bullet =
					sectionKind &&
					apiText.match(pythonDistribution ? /^\s*[-*]\s+`([\w.]+)\(\)`/ : /^\s*[-*]\s+`([\w$]+)\(\)`/)?.[1]
				const bulletApiName = pythonDistribution && bullet ? pythonApiName(bullet, pythonDistribution) : bullet
				const apiName = bulletApiName || toChangedPackageApiName(apiText, pythonDistribution)
				return {
					line,
					api: toApiPath(apiName, dependency),
					packageChangeKinds: bulletApiName && sectionKind ? [sectionKind] : toPackageChangeKinds(line),
				}
			})
	})
}

type PackageCallSites = PackageDependency["packageCallSites"]

// the most names of a path's end that a clause is matched with. a clause names a method, its type and at most the two
// modules or namespaces above the type, and the limit keeps a package with many calls to a few entries for each call
const MAX_PATH_END_NAMES = 4

// what separates the names of a Rust path, and the namespaces, the class and the member of a PHP name
const PATH_SEPARATOR_PATTERN = /::|\\/g

/**
 * Returns the lookup of a dependency's call sites by the API that a clause names. A Rust or PHP path of two to four
 * names also matches the end of a call site's longer path. One PHP name alone matches nothing. One .NET name alone matches
 * a type with its members or an extension method.
 */
export function toCallSiteFinder({
	ecosystem,
	packageCallSites,
}: Pick<PackageDependency, "ecosystem" | "packageCallSites">): (apiName: string) => PackageCallSites | undefined {
	if (ecosystem === "composer") {
		const sitesByPhpName = groupByNotedPath(packageCallSites, listNotedPhpNames)
		return (apiName) => sitesByPhpName.get(apiName)
	}
	if (ecosystem === "nuget") {
		// a note can write the namespace before a type and the static class before an extension method
		const sitesByDotnetName = groupByNotedPath(packageCallSites, listNotedDotnetNames)
		return (apiName) => {
			const notedNames = apiName.split(".")
			return sitesByDotnetName.get(notedNames.slice(-2).join(".")) ?? sitesByDotnetName.get(notedNames.at(-1) ?? "")
		}
	}
	// match the whole name of an API first, and then the end of a Rust path
	const sitesByApi = Map.groupBy(packageCallSites, (packageCallSite) => packageCallSite.api)
	const sitesByPathEnd = ecosystem === "cargo" ? groupByNotedPath(packageCallSites, listApiPathEnds) : undefined
	return (apiName) => sitesByApi.get(apiName) ?? sitesByPathEnd?.get(apiName)
}

// group call sites by each path that a note can name them by
function groupByNotedPath(
	packageCallSites: PackageCallSites,
	listNotedPaths: (apiPath: string) => Iterable<string>,
): Map<string, PackageCallSites> {
	const sitesByNotedPath = new Map<string, PackageCallSites>()
	// add a call site to each of its paths
	for (const packageCallSite of packageCallSites) {
		for (const notedPath of listNotedPaths(packageCallSite.api)) {
			sitesByNotedPath.getOrInsertComputed(notedPath, () => []).push(packageCallSite)
		}
	}
	return sitesByNotedPath
}

// list the ends of a path with two names or more. one name alone is left out, because it can belong to any type
function listApiPathEnds(apiPath: string): string[] {
	const pathSeparators = apiPath.matchAll(PATH_SEPARATOR_PATTERN)
	const nameStarts = [0, ...pathSeparators.map((pathSeparator) => pathSeparator.index + pathSeparator[0].length)]
	return nameStarts.slice(-MAX_PATH_END_NAMES, -1).map((nameStart) => apiPath.slice(nameStart))
}

// a note can also give the full name, or the full name of a member's class. a class with no namespace can share its
// name with the package, so a note has to name its member too
function listNotedPhpNames(phpName: string): Set<string> {
	const [className = ""] = phpName.split("::")
	const fullPhpNames = [phpName, className].filter((fullPhpName) => fullPhpName.search(PATH_SEPARATOR_PATTERN) >= 0)
	return new Set([...listApiPathEnds(phpName), ...fullPhpNames])
}

// a note can give a member with its type, or the type alone. a member alone can belong to any type
function listNotedDotnetNames(dotnetName: string): Set<string> {
	const [typeName = ""] = dotnetName.split(".")
	return new Set([dotnetName, typeName])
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
