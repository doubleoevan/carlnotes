// find the repository on GitHub that a gem's release links, with the release's own tag and changelog
import { toGitHubRepositoryLabel, toHttpsRepositoryUrl } from "./githubRepositoryUrl"
import type { UpstreamChangelog } from "./packageUpstreamEvidence"
import { toVersionTag } from "./packageVersions"
import type { GemReleaseLinks } from "./rubyGemsRegistry"

/** The repository of a gem with what a release links in it. */
export type GemRepository = {
	repositoryUrl: string
	// the changelog that the release links, or the one that the release's folder can hold
	changelog?: UpstreamChangelog
	// the tag of the release, if a link names it
	linkedTagName?: string
}

// a page of a file, a folder or a release. a branch or a tag comes first and then the path
const REPOSITORY_PAGE_PATTERN = /^https:\/\/github\.com\/[^/]+\/[^/]+\/(?:blob|tree|releases\/tag)\/([^?#]+)/

// a page as its address names it. the path of a release's page is empty
type RepositoryPage = { commitOrTag: string; filePath: string; hasReleaseTag: boolean }

/**
 * Finds the repository of a gem's release. Returns undefined if the release names no repository.
 */
export function findGemRepository(
	{ sourceUrl, homepageUrl, changelogUrl }: GemReleaseLinks,
	gemVersion: string,
): GemRepository | undefined {
	// a gem can name its repository as its homepage alone
	const [sourceAddress, homepageAddress, changelogAddress] = [sourceUrl, homepageUrl, changelogUrl].map(
		(linkUrl) => linkUrl && toHttpsRepositoryUrl(linkUrl),
	)
	const repositoryUrl =
		[sourceAddress, homepageAddress, changelogAddress].find(
			(linkAddress) => linkAddress && toGitHubRepositoryLabel(linkAddress),
		) ?? sourceAddress
	if (!repositoryUrl) {
		return undefined
	}

	// a page of another repository can be another gem's
	const readGemRepositoryPage = (linkAddress = ""): RepositoryPage | undefined =>
		toGitHubRepositoryLabel(linkAddress) === toGitHubRepositoryLabel(repositoryUrl)
			? readRepositoryPage(linkAddress, gemVersion)
			: undefined
	const changelogPage = readGemRepositoryPage(changelogAddress)
	const linkedPages = [changelogPage, readGemRepositoryPage(sourceAddress), readGemRepositoryPage(homepageAddress)]
	return {
		repositoryUrl,
		changelog: toUpstreamChangelog(changelogPage, linkedPages),
		linkedTagName: linkedPages.find((linkedPage) => linkedPage?.hasReleaseTag)?.commitOrTag,
	}
}

function readRepositoryPage(pageAddress: string, gemVersion: string): RepositoryPage | undefined {
	const [, pagePath = ""] = pageAddress.match(REPOSITORY_PAGE_PATTERN) ?? []
	const pathParts = pagePath.split("/").filter(Boolean)
	if (!pathParts.length) {
		return undefined
	}

	// a tag can hold a slash, as opentelemetry-api/v1.12.0 does, so it goes up to the version. a branch is one part
	const versionIndex = pathParts.findIndex((pathPart) =>
		toVersionTag(pathPart, (versionText) => (versionText === gemVersion ? versionText : "")),
	)
	const pathStartIndex = Math.max(versionIndex, 0) + 1
	return {
		commitOrTag: pathParts.slice(0, pathStartIndex).join("/"),
		filePath: pathParts.slice(pathStartIndex).join("/"),
		hasReleaseTag: versionIndex >= 0,
	}
}

// the changelog that a release links. a release of a repository with several gems often links its own folder instead
function toUpstreamChangelog(
	changelogPage: RepositoryPage | undefined,
	linkedPages: (RepositoryPage | undefined)[],
): UpstreamChangelog | undefined {
	if (changelogPage?.filePath) {
		return { path: changelogPage.filePath, commitOrTag: changelogPage.commitOrTag }
	}
	const folderPage = linkedPages.find((linkedPage) => linkedPage?.filePath)
	return folderPage && { path: `${folderPage.filePath}/CHANGELOG.md`, commitOrTag: folderPage.commitOrTag }
}
