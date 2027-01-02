// reads the release pages of an npm package, and orders the release pages of any package for a job
import { toGitHubRepositoryUrl } from "@carlnotes/contracts/inspectionFindings"
import { isMainRepositoryPackage } from "../inspections/packageReleaseNaming"
import { isLastNamePartOfPackage } from "../inspections/packageTagNames"
import { toMajorVersion, toVersionRules } from "../inspections/packageVersions"
import type { RepositoryName, RepositoryReader, RepositoryRelease } from "../inspections/repositoryReader"
import { packageRepository, stablePackageVersions, toPackageNamePattern } from "./skillGuideSources"
import type { SkillPackageMetadata, SkillReleaseNote } from "./skillPackageReleases"

// GitHub lists this many releases at most in one response
const RELEASES_PER_REQUEST = 100
// how many of these responses one package reads. Next.js 16 needs seven, because its previews are releases too
const MAX_RELEASE_REQUESTS = 10

type ReadNpmReleaseNotesOptions = {
	packageMetadata: SkillPackageMetadata
	repositoryReader: RepositoryReader
	// the package's public repository
	githubRepository: RepositoryName
}

/**
 * Returns the release pages of an npm package from its GitHub repository. A tag with the package's name belongs to the
 * package. A tag with a version alone belongs to the package if the repository has the package's name, or if the
 * package.json at that tag proves it.
 */
export async function readNpmReleaseNotes({
	packageMetadata,
	repositoryReader,
	githubRepository,
}: ReadNpmReleaseNotesOptions): Promise<SkillReleaseNote[]> {
	const { name: packageName } = packageMetadata
	const latestVersion = packageMetadata["dist-tags"].latest ?? ""
	const majorReleaseVersion = `${toMajorVersion(latestVersion)}.0.0`
	const repositoryReleases = await readReleasesSinceTag({
		repositoryReader,
		githubRepository,
		packageName,
		firstVersion: majorReleaseVersion,
	})

	// npm names the folder of a package only in some of the repositories that hold several packages
	const packageDirectory = packageRepository(packageMetadata)?.prefix.replace(/\/$/, "")
	const isRepositoryNamedAfterPackage = isLastNamePartOfPackage({
		writtenName: githubRepository.githubName,
		packageName,
	})
	const hasBareTags = packageDirectory
		? await isMainRepositoryPackage({
				repositoryReader,
				githubRepository,
				repositoryReleases,
				packageName,
				packageDirectory,
				latestStablePackageVersion: latestVersion,
			})
		: isRepositoryNamedAfterPackage

	// require the name of this package in the page, because packages that share a tag share its page.
	// @acme/teapot-lid is not @acme/teapot
	const packageNamePattern = new RegExp(`${toPackageNamePattern(packageName)}(?![a-z\\d]|-(?!v?\\d)[a-z])`, "i")
	const stableVersions = new Set(stablePackageVersions(packageMetadata))

	// keep the published stable releases of this package
	return repositoryReleases.flatMap(({ tagName, body, publishedAt }) => {
		const isTagWithPackageName = tagName.startsWith(`${packageName}@`)
		const releaseVersion = isTagWithPackageName ? tagName.slice(packageName.length + 1) : tagName.replace(/^v/, "")
		const isPackageRelease =
			isTagWithPackageName || (hasBareTags && (isRepositoryNamedAfterPackage || packageNamePattern.test(body)))
		if (!isPackageRelease || !publishedAt || !stableVersions.has(releaseVersion) || !body.trim()) {
			return []
		}

		// keep the tag's plain characters, as in releases/tag/@scope/name@1.0.0
		const url = `${toGitHubRepositoryUrl(githubRepository)}/releases/tag/${tagName}`
		return [{ version: releaseVersion, publishedAt, text: body, url }]
	})
}

type ReadReleasesSinceTagOptions = {
	repositoryReader: RepositoryReader
	githubRepository: RepositoryName
	packageName: string
	firstVersion: string
}

// read the releases of a repository back to this version of the package. a request that fails leaves out the older ones
async function readReleasesSinceTag({
	repositoryReader,
	githubRepository,
	packageName,
	firstVersion,
}: ReadReleasesSinceTagOptions): Promise<RepositoryRelease[]> {
	const repositoryReleases: RepositoryRelease[] = []
	for (let pageNumber = 1; pageNumber <= MAX_RELEASE_REQUESTS; pageNumber++) {
		const releasesOnPage = await repositoryReader
			.readReleases(githubRepository, RELEASES_PER_REQUEST, pageNumber)
			.catch(() => [])
		repositoryReleases.push(...releasesOnPage)

		// beside tags with the package's name, a tag with the version alone belongs to another package
		const hasNamedTags = repositoryReleases.some(({ tagName }) => tagName.startsWith(`${packageName}@`))
		const firstTags = hasNamedTags ? [`${packageName}@${firstVersion}`] : [firstVersion, `v${firstVersion}`]

		// stop at the end of the list or at the major release
		const hasMajorRelease = releasesOnPage.some(({ tagName }) => firstTags.includes(tagName))
		if (releasesOnPage.length < RELEASES_PER_REQUEST || hasMajorRelease) {
			break
		}
	}
	return repositoryReleases
}

/**
 * Returns the release notes of a package's newest major version. Breaking releases come before all other releases.
 * Each of the two groups starts with its newest version.
 */
export function listGuideReleaseNotes(packageMetadata: SkillPackageMetadata): SkillReleaseNote[] {
	const newestMajorVersion = toMajorVersion(packageMetadata["dist-tags"].latest ?? "")
	const { compareVersions } = toVersionRules(packageMetadata.registry)
	const stableVersions = new Set(stablePackageVersions(packageMetadata))

	// keep the order of the versions inside both groups
	const newestReleaseNotes = (packageMetadata.releaseNotes ?? [])
		.filter(({ version }) => stableVersions.has(version) && toMajorVersion(version) === newestMajorVersion)
		.toSorted((firstReleaseNote, secondReleaseNote) =>
			compareVersions(secondReleaseNote.version, firstReleaseNote.version),
		)
	const releaseNotesByBreaking = Map.groupBy(newestReleaseNotes, isBreakingRelease)
	return [...(releaseNotesByBreaking.get(true) ?? []), ...(releaseNotesByBreaking.get(false) ?? [])]
}

function isBreakingRelease({ version, text }: SkillReleaseNote): boolean {
	return version.endsWith(".0.0") || /\b(?:breaking|migrat\w*|upgrade|removed)\b/i.test(text)
}
