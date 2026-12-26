// decide which of a repository's release tags name the versions of one NuGet package
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { compareNugetVersions, isNugetVersion, isStableNugetVersion, toNormalizedNugetVersion } from "./nugetVersions"
import { toVersionTag, type VersionTag } from "./packageVersions"
import type { RepositoryName, RepositoryReader, RepositoryRelease } from "./repositoryReader"

// what a tag can put between a package's name and a version of the package, as in Serilog.Sinks.Email/v5.0.0
const NAME_SEPARATOR_PATTERN = /[-._/@]?v?$/i
// the start of a tag that names a version alone, as in v8.9.1
const PLAIN_TAG_PATTERN = /^v?$/i

// how many tags are compared with the commit of their version, and how many of them at once. Aspire released 37 stable
// versions in 13 months
const MAX_CHECKED_TAGS = 40
const MAX_CONCURRENT_TAG_READS = 4

/**
 * The commit of each release tag that was read. Every package of the repository shares the reads.
 */
export type TagCommitCache = Map<string, Promise<string | undefined>>

type NugetReleaseTagsOptions = {
	reader: RepositoryReader
	repository: RepositoryName
	packageName: string
	// the repository's releases with the newest release first
	releases: RepositoryRelease[]
	tagCommitCache: TagCommitCache
	// reads the commit that a version of the package was built from
	readReleaseCommit?: (releaseVersion: string) => Promise<string | undefined>
	asOf: Date
	listedVersions: string[]
	// the lowest version in the inspected repository. only a later version's tag is compared by its commit
	earliestInstalledVersion?: string
}

// which of a repository's tags name one package's versions
type NugetReleaseTags = {
	versionByTagName: Map<string, string>
	// the listed version that a text in a tag or a heading names, or an empty string
	toListedVersion: (versionText: string) => string
	// the repository has the package's name, so its plain tags and its changelog are the package's
	isNamedRepository: boolean
	// a tag's commit could not be read, so a tag of the package may have been left out
	hasFailedRead: boolean
}

/**
 * Reads which of a repository's tags name a package's versions. A tag needs the package's name, a repository with that
 * name, or the commit that the version was built from.
 */
export async function readNugetReleaseTags(tagsOptions: NugetReleaseTagsOptions): Promise<NugetReleaseTags> {
	const { repository: repositoryName, packageName, releases: repositoryReleases, asOf, listedVersions } = tagsOptions
	const listedVersionByNormalVersion = new Map(
		listedVersions.map((listedVersion) => [toNormalizedNugetVersion(listedVersion), listedVersion]),
	)
	const toListedVersion = (versionText: string): string =>
		isNugetVersion(versionText) ? (listedVersionByNormalVersion.get(toNormalizedNugetVersion(versionText)) ?? "") : ""

	// keep the tags with notes that were published before the Inspection
	const versionTags = repositoryReleases
		.filter(
			(repositoryRelease) =>
				repositoryRelease.body.trim() !== "" && Date.parse(repositoryRelease.publishedAt ?? "") <= asOf.getTime(),
		)
		.flatMap(({ tagName }) => toVersionTag(tagName, toListedVersion) ?? [])

	// a repository that names its tags after its packages leaves nothing to compare
	const isNamedRepository = isRepositoryOfPackage(repositoryName, packageName)
	const namedTags = versionTags.filter(
		({ tagPrefix }) =>
			isNameOfPackage(tagPrefix, packageName) || (isNamedRepository && PLAIN_TAG_PATTERN.test(tagPrefix)),
	)
	const { builtTags, hasFailedRead } = namedTags.length
		? { builtTags: [], hasFailedRead: false }
		: await readBuiltTags(tagsOptions, versionTags)
	return {
		versionByTagName: new Map(
			[...namedTags, ...builtTags].map(({ tagName, releaseVersion }) => [tagName, releaseVersion]),
		),
		toListedVersion,
		isNamedRepository,
		hasFailedRead,
	}
}

function isNameOfPackage(tagPrefix: string, packageName: string): boolean {
	return tagPrefix.replace(NAME_SEPARATOR_PATTERN, "").toLowerCase() === packageName.toLowerCase()
}

// the package Serilog.AspNetCore is at serilog/serilog-aspnetcore, and Ardalis.Result is at ardalis/Result
function isRepositoryOfPackage({ githubOwner, githubName }: RepositoryName, packageName: string): boolean {
	const plainPackageName = toPlainName(packageName)
	return [githubName, githubOwner + githubName].some(
		(repositoryName) => toPlainName(repositoryName) === plainPackageName,
	)
}

function toPlainName(writtenName: string): string {
	return writtenName.toLowerCase().replaceAll(/[^a-z\d]/g, "")
}

// compare the commit of each later tag with the commit that the version was built from
async function readBuiltTags(
	{
		reader: { readTagCommit },
		repository: repositoryName,
		tagCommitCache,
		readReleaseCommit,
		earliestInstalledVersion,
	}: NugetReleaseTagsOptions,
	versionTags: VersionTag[],
): Promise<{ builtTags: VersionTag[]; hasFailedRead: boolean }> {
	// a package that takes another one's place needs no notes
	if (!readReleaseCommit || !readTagCommit || !earliestInstalledVersion) {
		return { builtTags: [], hasFailedRead: false }
	}

	// a tag of an earlier version has nothing to add, and the notes of a prerelease never count
	const checkedTags = versionTags
		.filter(
			({ releaseVersion }) =>
				isStableNugetVersion(releaseVersion) && compareNugetVersions(releaseVersion, earliestInstalledVersion) > 0,
		)
		.slice(0, MAX_CHECKED_TAGS)

	// the first failed read ends the reads, because GitHub may refuse every later one too
	let hasFailedRead = false
	const isBuiltTag = await runWithConcurrency(
		checkedTags,
		MAX_CONCURRENT_TAG_READS,
		async ({ tagName, releaseVersion }) => {
			const releaseCommit = hasFailedRead ? undefined : await readReleaseCommit(releaseVersion)
			if (!releaseCommit) {
				return false
			}

			// GitHub writes a commit in lower case, and a build can write it in upper case
			try {
				const tagCommit = await tagCommitCache.getOrInsertComputed(tagName, () =>
					readTagCommit(repositoryName, tagName),
				)
				return tagCommit === releaseCommit.toLowerCase()
			} catch {
				hasFailedRead = true
				return false
			}
		},
	)

	// two tags of one version at one commit belong to two packages, and nothing tells them apart
	const builtTags = checkedTags.filter((_checkedTag, i) => isBuiltTag[i])
	const builtTagsByVersion = Map.groupBy(builtTags, ({ releaseVersion }) => releaseVersion)
	return {
		builtTags: [...builtTagsByVersion.values()].filter((sameVersionTags) => sameVersionTags.length === 1).flat(),
		hasFailedRead,
	}
}
