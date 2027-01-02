// the name of a package as its maker writes it, such as ESLint for eslint and Babel for @babel/core
import { withoutModuleMajorVersion } from "../inspections/packageTagNames"
import { readReleaseNotesPage } from "../majorReleases/readReleaseNotesPage"
import { packageRepository } from "./skillGuideSources"
import type { SkillPackageMetadata } from "./skillPackageReleases"

// the names that say nothing without the scope, the vendor or the host in front of them
const GENERIC_PACKAGE_NAMES = new Set(
	"api cli client common core framework lib runtime sdk server test toolkit worker".split(" "),
)

// commands, file names and menus have the registry's spelling, so any other spelling counts this many times
const MAKER_SPELLING_WEIGHT = 4

type ReadPackageDisplayNameOptions = {
	packageName: string
	// what the maker wrote about a version of the package
	releaseNotesText: string
	// the registry's record of the package, or null if the registry did not confirm the package
	packageMetadata: SkillPackageMetadata | null
	signal?: AbortSignal
}

/**
 * Returns the display name of a package from its READMEs and its release notes. Leaves out a README that can't be read.
 */
export async function readPackageDisplayName({
	packageName,
	releaseNotesText,
	packageMetadata,
	signal,
}: ReadPackageDisplayNameOptions): Promise<string> {
	// read the README from GitHub's page of each folder, because the page shows a README of any name and format
	const registeredRepository = packageMetadata && packageRepository(packageMetadata)
	const readmePageUrls = registeredRepository
		? [
				registeredRepository.root,
				...(registeredRepository.prefix
					? [`${registeredRepository.root}/tree/HEAD/${registeredRepository.prefix}`]
					: []),
			]
		: []
	const readmeTexts = await Promise.all(
		readmePageUrls.map((readmePageUrl) => readReleaseNotesPage(readmePageUrl, signal).catch(() => null)),
	)
	return toPackageDisplayName(packageName, [...readmeTexts.map((readmeText) => readmeText ?? ""), releaseNotesText])
}

/**
 * Returns the spelling of a package's name that its maker writes most in the given texts, or the registry's spelling if
 * no text has the name. Uses the scope, the vendor or the host in place of a generic name such as core.
 */
export function toPackageDisplayName(packageName: string, makerTexts: string[]): string {
	const { packageOwnerName, packageShortName } = toPackageNameParts(packageName)
	const makerProse = makerTexts.map(toMakerProse).join("\n")

	// a maker can write the scope in front of the name, such as TanStack AI for @tanstack/ai
	const namesWithOwner = packageOwnerName ? [`${packageOwnerName} ${packageShortName}`] : []
	const possibleNames =
		packageOwnerName && GENERIC_PACKAGE_NAMES.has(packageShortName)
			? [packageOwnerName]
			: [...namesWithOwner, packageShortName]

	// return the first name that the maker uses, or the registry's name if the texts have no name
	for (const possibleName of possibleNames) {
		const makerSpelling = findMakerSpelling({ makerProse, possibleName })
		if (makerSpelling) {
			return makerSpelling
		}
	}
	return possibleNames.at(-1) ?? packageName
}

// return the last part of a package's name, and the scope, vendor or host in front of that part.
// the major version of a Go module is no part of the name
function toPackageNameParts(packageName: string): { packageOwnerName?: string; packageShortName: string } {
	const packageNameSegments = withoutModuleMajorVersion(packageName).split(/[/:]/)
	const packageShortName = packageNameSegments.at(-1) ?? packageName

	// the host go.temporal.io belongs to temporal, and the vendor org.apache.kafka is kafka
	const packageOwnerName = packageNameSegments
		.at(-2)
		?.replace(/^@/, "")
		.replace(/\.(?:com|dev|in|io|net|org)$/, "")
		.split(".")
		.at(-1)
	return { packageOwnerName, packageShortName }
}

// remove code, html tags and addresses, which have the registry's spelling
function toMakerProse(makerText: string): string {
	return makerText
		.replace(/```[\s\S]*?```/g, " ")
		.replace(/`[^`\n]*`/g, " ")
		.replace(/<[^<>]*>/g, " ")
		.replace(/\]\([^()\s]*\)/g, "]")
		.replace(/https?:\/\/\S+/g, " ")
}

// find a name in any case and return its main spelling.
// a hyphen, an underscore, a period, a space or nothing can stand between the words of a package's name
function findMakerSpelling({
	makerProse,
	possibleName,
}: {
	makerProse: string
	possibleName: string
}): string | undefined {
	const nameWordsPattern = possibleName
		.split(/[-_.]+/)
		.map(RegExp.escape)
		.join("[-_. ]?")
	const possibleNamePattern = new RegExp(`(?<![\\w@/.-])${nameWordsPattern}(?![\\w/-]|\\.\\w)`, "gi")

	// the registry's spelling is worth one point for each use
	const pointCountBySpelling = new Map<string, number>()
	for (const [writtenSpelling] of makerProse.matchAll(possibleNamePattern)) {
		const pointCount = writtenSpelling === possibleName ? 1 : MAKER_SPELLING_WEIGHT
		pointCountBySpelling.set(writtenSpelling, (pointCountBySpelling.get(writtenSpelling) ?? 0) + pointCount)
	}
	const [mainSpellingWithPoints] = [...pointCountBySpelling].sort(
		([, firstPointCount], [, secondPointCount]) => secondPointCount - firstPointCount,
	)
	return mainSpellingWithPoints?.[0]
}
