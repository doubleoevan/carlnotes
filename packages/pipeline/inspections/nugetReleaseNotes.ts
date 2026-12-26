// read the release notes that a NuGet package has in its own metadata: the changelog that they link and their text
import { parseGitHubRepositoryUrl, toHttpsRepositoryUrl } from "./githubRepositoryUrl"
import type { NugetSpecification } from "./nugetSpecification"
import { compareNugetVersions, isNugetVersion } from "./nugetVersions"
import type { UpstreamChangelog } from "./packageUpstreamEvidence"

/** Where a package comes from on GitHub. */
export type NugetSource = {
	repositoryUrl: string
	// the changelog of this repository that the package links as its release notes
	changelog?: UpstreamChangelog
}

// a link to GitHub without the place on the page or the punctuation after the link. an address in release notes is
// short, so a longer text is no link
const GITHUB_LINK_PATTERN = /https?:\/\/github\.com\/[^\s"'<>()[\]#?]{1,500}(?<![.,;:!])/g
// an address of any site
const LINK_PATTERN = /https?:\/\/[^\s"'<>()[\]]{1,2000}/g
const CHANGELOG_FILE_PATTERN = /changelog\.md$/i

// notes with a link and fewer other words only say where to read the notes
const MIN_NOTED_WORDS = 20

// a line that starts with a version, such as "## v35.6.4", "## [2.11.3] - 2026-01-06" or "Changes in 2.11.3"
const VERSION_LINE_PATTERN =
	/^[\s#*•-]{0,20}(?:version|release|changes in)?[\s:]{0,5}\[?v?(\d{1,10}(?:\.\d{1,10}){1,3})(?![\w.])/i

// a heading of Markdown
const HEADING_PATTERN = /^#{1,6}\s/

// the title of a file with the changes of every version
const CHANGELOG_TITLE_PATTERN = /^#[ \t]{0,5}change[ \t]?log\b/im

/**
 * Finds the repository of a package release. The address comes from the release itself, from the changelog that its
 * notes link to or from its project page. Returns undefined if the release names no address at all.
 */
export function findNugetSource({
	repositoryUrl,
	projectUrl,
	releaseNotes = "",
}: NugetSpecification): NugetSource | undefined {
	const linkedChangelog = findLinkedChangelog(releaseNotes)
	const listedUrls = [repositoryUrl, linkedChangelog?.repositoryUrl, projectUrl]
		.filter((listedUrl) => listedUrl !== undefined)
		.map(toHttpsRepositoryUrl)

	// take the first address on GitHub, or the first address of all if none is on GitHub
	const sourceUrl = listedUrls.find((listedUrl) => toRepositoryLabel(listedUrl)) ?? listedUrls[0]
	if (!sourceUrl) {
		return undefined
	}

	// a changelog of another repository can be another package's
	const isOwnChangelog =
		!!linkedChangelog && toRepositoryLabel(linkedChangelog.repositoryUrl) === toRepositoryLabel(sourceUrl)
	return { repositoryUrl: sourceUrl, changelog: isOwnChangelog ? linkedChangelog.changelog : undefined }
}

/**
 * Returns the text that a release's own notes have about its version, or an empty text for notes that only link to
 * others.
 */
export function toVersionNotes(releaseNotes: string, packageVersion: string): string {
	// notes that go on with an earlier version are about this one only up to there
	const noteLines = releaseNotes.split("\n")
	const versionOrders = noteLines.map((noteLine) => compareLineVersion(noteLine, packageVersion))
	const earlierVersionLine = versionOrders.findIndex((versionOrder) => versionOrder !== undefined && versionOrder < 0)
	const versionNotes = noteLines.slice(0, earlierVersionLine < 0 ? undefined : earlierVersionLine).join("\n")

	// a changelog that starts with an earlier version says nothing about this one
	const isEarlierChangelog =
		earlierVersionLine >= 0 && !versionOrders.includes(0) && CHANGELOG_TITLE_PATTERN.test(versionNotes)
	if (isEarlierChangelog) {
		return ""
	}

	// count the words beside the links
	const textBesideLinks = versionNotes.replaceAll(LINK_PATTERN, " ")
	const wordCount = textBesideLinks.match(/\p{L}{2,}/gu)?.length ?? 0
	const isOnlyLink = textBesideLinks !== versionNotes && wordCount < MIN_NOTED_WORDS
	return isOnlyLink ? "" : versionNotes.trim()
}

/**
 * Lists the lines of release notes with no spaces around them.
 */
export function listNoteLines(releaseNotes: string): string[] {
	return releaseNotes.split("\n").map((noteLine) => noteLine.trim())
}

/**
 * Leaves the lines out that the notes of an earlier version have too. A heading stays, because it says what kind of
 * change the lines below it are. Returns an empty text if only headings are left.
 */
export function removeEarlierLines(releaseNotes: string, earlierLines: ReadonlySet<string>): string {
	const newLines = listNoteLines(releaseNotes).filter(
		(noteLine) => HEADING_PATTERN.test(noteLine) || !earlierLines.has(noteLine),
	)
	return newLines.some((noteLine) => noteLine && !HEADING_PATTERN.test(noteLine)) ? newLines.join("\n") : ""
}

// compare the version that a line starts with to the package's. a line without a version has no order
function compareLineVersion(noteLine: string, packageVersion: string): number | undefined {
	const [, lineVersion = ""] = noteLine.match(VERSION_LINE_PATTERN) ?? []
	return isNugetVersion(lineVersion) ? compareNugetVersions(lineVersion, packageVersion) : undefined
}

// find a link such as https://github.com/App-vNext/Polly/blob/main/CHANGELOG.md
function findLinkedChangelog(
	releaseNotes: string,
): { repositoryUrl: string; changelog: UpstreamChangelog } | undefined {
	for (const [linkUrl] of releaseNotes.matchAll(GITHUB_LINK_PATTERN)) {
		// the address names the owner, the repository, the kind of page, the branch or tag and then the file
		const [, , , ownerName, repositoryName, pageKind, commitOrTag, ...pathParts] = linkUrl.split("/")
		const changelogPath = pathParts.join("/")
		if (pageKind === "blob" && commitOrTag && CHANGELOG_FILE_PATTERN.test(changelogPath)) {
			return {
				repositoryUrl: `https://github.com/${ownerName}/${repositoryName}`,
				changelog: { path: changelogPath, commitOrTag },
			}
		}
	}
	return undefined
}

// the owner and the name of a repository on GitHub, or undefined for any other address
function toRepositoryLabel(repositoryUrl: string): string | undefined {
	try {
		const { githubOwner, githubName } = parseGitHubRepositoryUrl(repositoryUrl)
		return `${githubOwner}/${githubName}`.toLowerCase()
	} catch {
		return undefined
	}
}
