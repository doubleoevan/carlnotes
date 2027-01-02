import { toGitHubRepositoryUrl } from "@carlnotes/contracts/inspectionFindings"
import { fetchPublicUrl, readBoundedBody } from "@carlnotes/server/publicFetch"
import { createGitHubRepositoryReader } from "../inspections/githubRepositoryReader"
import { isLastNamePartOfPackage } from "../inspections/packageTagNames"
import type { RepositoryMetadata, RepositoryReader } from "../inspections/repositoryReader"
import { isUpgradePage, toUpgradePageMajorVersion } from "./skillGuideSections"
import {
	canonicalSourceUrl,
	isNpmPackage,
	isPageOfRelease,
	linkedSkillGuides,
	listAnchorAddresses,
	listLinkedPageUrls,
	packageGuideUrls,
	packageRepository,
	skillSourceLocation,
	stablePackageVersions,
} from "./skillGuideSources"
import type { SkillPackageMetadata } from "./skillPackageReleases"
import { listGuideReleaseNotes, readNpmReleaseNotes } from "./skillReleaseNotes"

// the most pages of each kind that one job reads: the pages of the Topic's Sources, the files of a repository and the
// pages that the package's releases link
const MAX_TOPIC_SOURCE_PAGES = 12
const MAX_REPOSITORY_FILES = 8
const MAX_LINKED_PAGES = 8

// the package's root in its repository, and whether the repository has the name of the package
type GuideFileFolder = { folderPrefix: string; isRepositoryNamedAfterPackage: boolean }

/**
 * Returns the major version that a guide file is about, "" for a guide of every version, or undefined for another file.
 */
function toGuideFileMajorVersion(
	filePath: string,
	{ folderPrefix, isRepositoryNamedAfterPackage }: GuideFileFolder,
): string | undefined {
	// Allow only named upgrade documents under the designated package root.
	const pathInPackage = filePath.startsWith(folderPrefix) ? filePath.slice(folderPrefix.length) : ""
	if (
		/^(?:docs\/)?(?:CHANGELOG|MIGRAT(?:ION|E)|UPGRAD(?:E|ING))(?:-guide|-v?\d+|-to-v?\d+|-v?\d+-to-v?\d+)?\.mdx?$/i.test(
			pathInPackage,
		)
	) {
		return pathInPackage.match(/(?:-|to-)v?(\d+)\.mdx?$/i)?.[1] ?? ""
	}
	// Find the page of one major version anywhere in the docs, as in docs/guides/upgrading/version-16.mdx.
	const [folderName, fileName] = filePath.split("/").slice(-2)
	const isUpgradeFile = filePath.startsWith("docs/") && /(?:^|-)(?:upgrad|migrat)/i.test(`${folderName}-${fileName}`)
	return isRepositoryNamedAfterPackage && isUpgradeFile
		? fileName?.match(/(?:^|-)v?(\d+)(?:\.0)*\.mdx?$/i)?.[1]
		: undefined
}

// Keep discovered records local to this registry read, outside the shared npm cache.
function recordGuide(packageMetadata: SkillPackageMetadata, url: string, version: string, text: string): void {
	if (!text.trim() || text.length > 1_000_000 || !canonicalSourceUrl(url)) {
		return
	}
	packageMetadata.guides ??= new Map()
	packageMetadata.guides.set(url, { version, text })
}

type AddRepositoryGuidesOptions = {
	packageMetadata: SkillPackageMetadata
	repositoryReader: RepositoryReader
	signal: AbortSignal
}

// Add the package's guide files to its record, and the release pages if the package is on npm.
// The record of any other registry has the release pages already.
async function addRepositoryGuides({
	packageMetadata,
	repositoryReader,
	signal,
}: AddRepositoryGuidesOptions): Promise<void> {
	const repo = packageRepository(packageMetadata)
	const latestVersion = packageMetadata["dist-tags"].latest
	if (!repo || !latestVersion) {
		return
	}
	// Read only repositories reported as public by GitHub.
	const githubRepository = await repositoryReader.readRepository(repo.root)
	if (githubRepository.visibility !== "public") {
		return
	}
	// Follow only repository renames resolved by the GitHub reader.
	const root = toGitHubRepositoryUrl(githubRepository)
	// Bind Swift guides to the same owner as the public package and its exact release.
	if (
		packageMetadata.registry === "swift" &&
		(root.toLowerCase() !== repo.root.toLowerCase() || !packageMetadata.versions[latestVersion]?.gitHead)
	) {
		return
	}
	// Read the release pages even if the repository has too many files to list.
	const { prefix: folderPrefix } = repo
	await Promise.all([
		addGuideFiles({
			repositoryReader,
			githubRepository,
			packageMetadata,
			folderPrefix,
			latestVersion,
		}).catch(() => signal.throwIfAborted()),
		addNpmReleaseNotes({ packageMetadata, repositoryReader, githubRepository }).catch(() => signal.throwIfAborted()),
	])
}

type AddNpmReleaseNotesOptions = {
	packageMetadata: SkillPackageMetadata
	repositoryReader: RepositoryReader
	githubRepository: RepositoryMetadata
}

async function addNpmReleaseNotes({
	packageMetadata,
	repositoryReader,
	githubRepository,
}: AddNpmReleaseNotesOptions): Promise<void> {
	if (isNpmPackage(packageMetadata)) {
		packageMetadata.releaseNotes = await readNpmReleaseNotes({
			packageMetadata,
			repositoryReader,
			githubRepository,
		})
	}
}

type AddGuideFilesOptions = {
	repositoryReader: RepositoryReader
	githubRepository: RepositoryMetadata
	packageMetadata: SkillPackageMetadata
	folderPrefix: string
	latestVersion: string
}

async function addGuideFiles({
	repositoryReader,
	githubRepository,
	packageMetadata,
	folderPrefix,
	latestVersion,
}: AddGuideFilesOptions): Promise<void> {
	// Require a package match before selecting the release commit.
	const isRepositoryNamedAfterPackage = isLastNamePartOfPackage({
		writtenName: githubRepository.githubName,
		packageName: packageMetadata.name,
	})
	if (!folderPrefix && !isRepositoryNamedAfterPackage) {
		return
	}

	// Read the files at the release's commit, or at the newest commit of the default branch.
	const commitSha =
		packageMetadata.versions[latestVersion]?.gitHead ??
		(await repositoryReader.readDefaultBranchCommit(githubRepository))
	if (!/^[a-f\d]{40}$/.test(commitSha)) {
		return
	}
	// Read only bounded Markdown files of this package, for every version or for its newest major version.
	const guideMajorVersions = ["", latestVersion.replace(/^v/, "").split(".")[0]]
	const repositoryFiles = await repositoryReader.listTree(githubRepository, commitSha)
	const guideFilePaths = repositoryFiles
		.filter(({ path, size }) => {
			const guideFileMajorVersion = toGuideFileMajorVersion(path, {
				folderPrefix,
				isRepositoryNamedAfterPackage,
			})
			return (
				size <= 1_000_000 && guideFileMajorVersion !== undefined && guideMajorVersions.includes(guideFileMajorVersion)
			)
		})
		.map((repositoryFile) => repositoryFile.path)
	// Request the selected paths at an immutable commit.
	const repositoryUrl = toGitHubRepositoryUrl(githubRepository)
	if (guideFilePaths.length) {
		const guideFileTextByPath = await repositoryReader.readFiles(
			githubRepository,
			commitSha,
			guideFilePaths.slice(0, MAX_REPOSITORY_FILES),
		)
		// Verify the returned path independently of the lookup.
		for (const [path, text] of guideFileTextByPath) {
			if (guideFilePaths.includes(path)) {
				recordGuide(packageMetadata, `${repositoryUrl}/blob/${commitSha}/${path}`, latestVersion, text)
			}
		}
	}
}

async function readGuideIndex(url: URL, signal: AbortSignal) {
	const response = await fetchPublicUrl(url.href, {
		redirect: "manual",
		signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
	})
	if (!response.ok) {
		return ""
	}
	return readBoundedBody({ response, label: "package documentation", maxBytes: 1_000_000 })
}

// Follow at most one package-specific documentation index below the verified home.
async function documentationGuides(packageMetadata: SkillPackageMetadata, signal: AbortSignal): Promise<string[]> {
	const home = packageMetadata.homepage && canonicalSourceUrl(packageMetadata.homepage.replace(/\/?$/, "/"))
	if (!home || home.hostname === "github.com") {
		return []
	}
	// Use the registered home as the base for relative links.
	const html = await readGuideIndex(home, signal)
	const links = linkedSkillGuides(packageMetadata, html)
	const artifact = packageMetadata.name.split(":").at(-1)!.split("-").at(-1)!
	if (!/^[a-z][\w-]+$/i.test(artifact)) {
		return links
	}
	// Bind a subproject to the package coordinate and an actual link on the home page.
	const index = new URL(`${artifact}/`, home)
	if (
		!listAnchorAddresses(html).some(
			(anchorAddress) => URL.canParse(anchorAddress, home) && new URL(anchorAddress, home).href === index.href,
		)
	) {
		return links
	}
	// Read only the verified subproject index.
	const page = await readGuideIndex(index, signal)
	links.push(...linkedSkillGuides(packageMetadata, page, index))
	// Some Maven documentation indexes link the release directory rather than its migration page.
	if (packageMetadata.registry === "maven") {
		const latestVersion = packageMetadata["dist-tags"].latest
		const targetVersion = stablePackageVersions(packageMetadata).find(
			(packageVersion) => packageVersion.split(".")[0] === latestVersion?.split(".")[0],
		)
		// Construct the release directory from a published version.
		if (targetVersion && /^\d+\.\d+\.\d+$/.test(targetVersion)) {
			links.push(new URL(`${targetVersion.replaceAll(".", "_")}/MIGRATE.html`, index).href)
		}
	}
	return links
}

/**
 * Returns the addresses of the pages that explain how to upgrade a package: the pages of the Topic's Sources, the other
 * pages about an upgrade, then the changelog. Adds the release pages of an npm package to its record.
 */
export async function discoverSkillGuides(
	packageMetadata: SkillPackageMetadata,
	downloaded: string[],
	signal: AbortSignal,
	topicLinks: string[] = [],
	repositoryReader: RepositoryReader = createPublicRepositoryReader(signal),
): Promise<string[]> {
	const [, docs] = await Promise.all([
		addRepositoryGuides({ packageMetadata, repositoryReader, signal }).catch(() => signal.throwIfAborted()),
		documentationGuides(packageMetadata, signal).catch(() => {
			signal.throwIfAborted()
			return []
		}),
	])
	signal.throwIfAborted()
	// Keep a page that the registry's record ties to the package and that names the newest major version or no version.
	const releaseNotes = listGuideReleaseNotes(packageMetadata)
	const latestMajorVersion = packageMetadata["dist-tags"].latest?.replace(/^v/, "").split(".")[0]
	const isReadablePage = (url: string): boolean =>
		Boolean(skillSourceLocation(packageMetadata, url)) &&
		[undefined, latestMajorVersion].includes(toUpgradePageMajorVersion(url))
	// Leave out the announcements, because a job reads an announcement only if its release page tells of no change.
	const linkedPageUrls = releaseNotes
		.flatMap((releaseNote) => listLinkedPageUrls(packageMetadata.name, releaseNote))
		.filter(isUpgradePage)
	const foundGuideUrls = [
		...docs,
		...new Set(linkedPageUrls.slice(0, MAX_LINKED_PAGES)),
		...(packageMetadata.guides?.keys() ?? []),
	]
	const guideUrls = [
		...topicLinks.filter(isReadablePage).slice(0, MAX_TOPIC_SOURCE_PAGES),
		...foundGuideUrls.filter((url) => isReadablePage(url) && isUpgradePage(url)),
		...foundGuideUrls.filter((url) => isReadablePage(url) && !isUpgradePage(url)),
	]
	// Fall back to the usual addresses if nothing was found.
	return guideUrls.length || releaseNotes.length
		? [...new Set(guideUrls)]
		: packageGuideUrls(packageMetadata, downloaded)
}

type ReadPublicRepositoryUrlsOptions = {
	packageMetadata: SkillPackageMetadata
	signal: AbortSignal
	repositoryReader?: RepositoryReader
}

/**
 * Returns the addresses of a package's public repository: the address in the registry's record and the current address
 * on GitHub. Returns no address if GitHub does not call the repository public.
 */
export async function readPublicRepositoryUrls({
	packageMetadata,
	signal,
	repositoryReader = createPublicRepositoryReader(signal),
}: ReadPublicRepositoryUrlsOptions): Promise<string[]> {
	const registeredRepositoryUrl = packageRepository(packageMetadata)?.root
	if (!registeredRepositoryUrl) {
		return []
	}
	const repository = await repositoryReader.readRepository(registeredRepositoryUrl)
	return repository.visibility === "public" ? [registeredRepositoryUrl, toGitHubRepositoryUrl(repository)] : []
}

type IsSkillGuideCurrentOptions = { packageMetadata: SkillPackageMetadata; sourceUrl: string; repositoryUrls: string[] }

/**
 * Checks whether the page of a published entry is still a page of the package. A page stays valid at an older commit
 * and for an older major version. It also stays valid if the package's record no longer lists the page.
 */
export function isSkillGuideCurrent({
	packageMetadata,
	sourceUrl,
	repositoryUrls,
}: IsSkillGuideCurrentOptions): boolean {
	// Accept a page whose address names the package and one of its major versions.
	const stableVersions = stablePackageVersions(packageMetadata)
	const isLinkedPage = stableVersions.some((version) =>
		isPageOfRelease({ url: sourceUrl, packageName: packageMetadata.name, version }),
	)
	if (isLinkedPage || skillSourceLocation(packageMetadata, sourceUrl)) {
		return true
	}
	// Require the package's own repository for a guide file of any major version and for the page of a release.
	const repositoryUrl = repositoryUrls.find((url) => sourceUrl.startsWith(`${url}/`))
	if (!repositoryUrl || !canonicalSourceUrl(sourceUrl)) {
		return false
	}
	// Accept the file at any commit, because the default branch has moved on.
	const repositoryPath = sourceUrl.slice(repositoryUrl.length + 1)
	const guideFilePath = /^blob\/[a-f\d]{40}\/(.+)$/.exec(repositoryPath)?.[1]
	if (guideFilePath) {
		const folderPrefix = packageRepository(packageMetadata)?.prefix ?? ""
		const isRepositoryNamedAfterPackage = isLastNamePartOfPackage({
			writtenName: repositoryUrl.split("/").at(-1)!,
			packageName: packageMetadata.name,
		})
		return toGuideFileMajorVersion(guideFilePath, { folderPrefix, isRepositoryNamedAfterPackage }) !== undefined
	}
	// Match the version at the end of the release's tag.
	const tagName = /^releases\/tag\/(.+)$/.exec(repositoryPath)?.[1]
	return stableVersions.some((version) => tagName && isTagOfVersion({ tagName, version }))
}

// Accept any name before the version, as in @scope/name@1.2.0, but no other digits.
function isTagOfVersion({ tagName, version }: { tagName: string; version: string }): boolean {
	const versionNumber = version.replace(/^v/, "")
	return tagName.endsWith(versionNumber) && !/[\d.]$/.test(tagName.slice(0, -versionNumber.length))
}

function createPublicRepositoryReader(signal: AbortSignal): RepositoryReader {
	return createGitHubRepositoryReader({
		fetchUrl: (url, requestInit) =>
			fetchPublicUrl(url, { ...requestInit, signal: AbortSignal.any([signal, AbortSignal.timeout(14000)]) }),
	})
}
