// find the page on which the maker of a package explains its new major version
import { toOneLineText } from "@carlnotes/contracts/text"
import { toGitHubRepositoryLabel } from "../inspections/githubRepositoryUrl"
import { type MajorRelease, toMajorVersionPart } from "./findMajorRelease"
import { MakerPageError } from "./packageReader"
import { readReleaseNotesPage } from "./readReleaseNotesPage"
import { listReleaseNotesLinks } from "./releaseNotesLinks"
import { isPackageInReleaseNotesUrl, listRepositoryReleaseNotes, type ReleaseNotes } from "./repositoryReleaseNotes"
import { findVersionSection } from "./versionSection"

// a shorter text gives way to the page that it links. TypeScript 7's release text is the address of its announcement
const MIN_FULL_RELEASE_NOTES_CHARACTERS = 120
// a shorter text than this, such as "Release 7.0.0", explains nothing
const MIN_RELEASE_NOTES_CHARACTERS = 40
// the longest text that GitHub allows for a release
const MAX_RELEASE_NOTES_CHARACTERS = 125_000

// the packages of .NET share this repository, and Microsoft lists what breaks in a major version on one page
const DOTNET_REPOSITORY = "dotnet/dotnet"
const DOTNET_CHANGES_URL = "https://learn.microsoft.com/en-us/dotnet/core/compatibility"

// the pages of GitHub that a person writes. GitHub adds links to comparisons, pull requests and people by itself
const GITHUB_RELEASE_NOTES_URL_PATTERN = /^https:\/\/github\.com\/[^/]+\/[^/]+\/(?:blob|discussions|releases|wiki)\//

type ReadReleaseNotesOptions = {
	// whether a page belongs to the Finding of another package. the notes of such a page are left out
	isTakenPage?: (pageUrl: string) => boolean
	signal?: AbortSignal
}

/**
 * Returns the maker's notes about a major release, or null if there are none. Throws an error if GitHub or the page of
 * the notes doesn't respond.
 */
export async function readReleaseNotes(
	majorRelease: MajorRelease,
	options: ReadReleaseNotesOptions = {},
): Promise<ReleaseNotes | null> {
	// only a repository on GitHub has its notes in known places
	const { packageVersion, repositoryUrl } = majorRelease
	const repositoryLabel = repositoryUrl && toGitHubRepositoryLabel(repositoryUrl)
	if (!repositoryLabel) {
		return null
	}

	// .NET has one page for all its packages
	if (repositoryLabel === DOTNET_REPOSITORY) {
		return readLinkedReleaseNotes({
			...options,
			pageUrl: `${DOTNET_CHANGES_URL}/${toMajorVersionPart(packageVersion)}`,
			majorRelease,
		})
	}

	// take the first notes that explain the version by themselves or with the page that they link
	let shortReleaseNotes: ReleaseNotes | undefined
	for await (const { url, releaseNotesText } of listRepositoryReleaseNotes(
		{ ...majorRelease, repositoryUrl },
		options.signal,
	)) {
		if (options.isTakenPage?.(url)) {
			continue
		}

		// a text can explain the version by itself
		const visibleReleaseNotesText = removeHtmlComments(releaseNotesText)
		if (countCharactersWithoutLinks(visibleReleaseNotesText) >= MIN_FULL_RELEASE_NOTES_CHARACTERS) {
			return { url, releaseNotesText: visibleReleaseNotesText.slice(0, MAX_RELEASE_NOTES_CHARACTERS) }
		}

		// a link to a comparison or a pull request explains nothing
		const linkedPageUrl = listReleaseNotesLinks(visibleReleaseNotesText).find(isReleaseNotesUrl)
		const linkedReleaseNotes =
			linkedPageUrl && (await readLinkedReleaseNotes({ ...options, pageUrl: linkedPageUrl, majorRelease }))
		if (linkedReleaseNotes) {
			return linkedReleaseNotes
		}

		// keep the first short text for a version that no other place explains
		if (countCharactersWithoutLinks(visibleReleaseNotesText) >= MIN_RELEASE_NOTES_CHARACTERS) {
			shortReleaseNotes ??= { url, releaseNotesText: visibleReleaseNotesText }
		}
	}
	return shortReleaseNotes ?? null
}

/**
 * Checks whether notes name a package, in their text or in their address.
 */
export function isPackageInReleaseNotes({ url, releaseNotesText }: ReleaseNotes, majorRelease: MajorRelease): boolean {
	// a longer name that contains the package's name belongs to another package
	const packageNamePattern = new RegExp(`(?<![\\w@/.-])${RegExp.escape(majorRelease.packageName)}(?![\\w/-])`, "i")
	return packageNamePattern.test(releaseNotesText) || isPackageInReleaseNotesUrl(url, majorRelease)
}

type ReadLinkedReleaseNotesOptions = ReadReleaseNotesOptions & { pageUrl: string; majorRelease: MajorRelease }

// read a page that no other Finding has. a page with a section about the version is cut to this section
async function readLinkedReleaseNotes({
	pageUrl,
	majorRelease,
	isTakenPage,
	signal,
}: ReadLinkedReleaseNotesOptions): Promise<ReleaseNotes | null> {
	// read nothing for a page that another Finding has
	const { packageName, packageVersion } = majorRelease
	const pageText = isTakenPage?.(pageUrl) ? "" : ((await readMakerPage(pageUrl, signal)) ?? "")

	// take the section about the version, or the whole page if it has no such section
	const releaseNotesText =
		findVersionSection(pageText, { packageVersion, allowedHeadingNames: [packageName] }) ?? pageText
	const isVersionExplained = countCharactersWithoutLinks(releaseNotesText) >= MIN_RELEASE_NOTES_CHARACTERS
	return isVersionExplained
		? { url: pageUrl, releaseNotesText: releaseNotesText.slice(0, MAX_RELEASE_NOTES_CHARACTERS) }
		: null
}

// read a page that a maker links. a failed read is the maker's fault, except on GitHub
function readMakerPage(pageUrl: string, signal?: AbortSignal): Promise<string | null> {
	return readReleaseNotesPage(pageUrl, signal).catch((readError: unknown) => {
		throw pageUrl.startsWith("https://github.com/") ? readError : new MakerPageError(pageUrl, readError)
	})
}

function isReleaseNotesUrl(url: string): boolean {
	return !url.startsWith("https://github.com/") || GITHUB_RELEASE_NOTES_URL_PATTERN.test(url)
}

// count the characters of a text without its links
function countCharactersWithoutLinks(releaseNotesText: string): number {
	return toOneLineText(releaseNotesText.replace(/\]\([^()\s]*/g, "]").replace(/https?:\/\/\S+/g, "")).length
}

// remove the comments that a template of GitHub leaves. a comment that is never closed hides the rest of the text
function removeHtmlComments(releaseNotesText: string): string {
	const [visibleText = "", ...commentedTexts] = releaseNotesText.split("<!--")
	return visibleText + commentedTexts.map((commentedText) => commentedText.split("-->").slice(1).join("-->")).join("")
}
