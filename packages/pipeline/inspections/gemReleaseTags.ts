// decide which of a repository's release tags name the versions of one gem
import { isPlainVersionTag, isRepositoryOfPackage, isTagOfPackage } from "./packageTagNames"
import { toVersionTag } from "./packageVersions"
import type { RepositoryName, RepositoryReader } from "./repositoryReader"
import { isGemVersion } from "./rubyGemVersions"

/** The name that GitHub gives the newest commit of the default branch. */
export const NEWEST_COMMIT = "HEAD"

// the zeros at the end of a version, which RubyGems does not count
const LAST_ZEROS_PATTERN = /(?:\.0+)+$/

type GemReleaseTagsOptions = {
	reader: RepositoryReader
	repository: RepositoryName
	gemName: string
	listedVersions: string[]
	// the tag that the latest release links
	linkedTagName?: string
}

// how a repository's tags and headings name one gem's versions
type GemReleaseTags = {
	// the version that a tag names, or an empty string for a tag of another gem
	toTagVersion: (tagName: string) => string
	// the listed version that a text names, or an empty string
	toListedVersion: (versionText: string) => string
	// a tag that names a version alone and a changelog at the root are the gem's
	hasPlainTags: boolean
	// the root of the repository could not be read, so a tag of the gem may have been left out
	hasFailedRead: boolean
}

/**
 * Reads which of a repository's tags name a gem's versions. A tag with the gem's name is the gem's. A tag that names a
 * version alone needs a repository with the gem's name, a release that links such a tag or the gem's gemspec at the root.
 */
export async function readGemReleaseTags({
	reader,
	repository,
	gemName,
	listedVersions,
	linkedTagName = "",
}: GemReleaseTagsOptions): Promise<GemReleaseTags> {
	const listedVersionByShortVersion = new Map(
		listedVersions.map((listedVersion) => [toShortVersion(listedVersion), listedVersion]),
	)
	const toListedVersion = (versionText: string): string =>
		isGemVersion(versionText) ? (listedVersionByShortVersion.get(toShortVersion(versionText)) ?? "") : ""

	// plain tags are the gem's if the repository has the gem's name or if the release links such a tag
	const linkedTag = toVersionTag(linkedTagName, toListedVersion)
	const hasGemNameOrLinkedTag =
		isRepositoryOfPackage(repository, gemName) || (!!linkedTag && isPlainVersionTag(linkedTag))

	// read the root only if nothing else proves it
	let hasFailedRead = false
	const readRootGemspec = async (): Promise<string | undefined> =>
		reader.readFileAtTag?.(repository, NEWEST_COMMIT, `${gemName}.gemspec`).catch(() => {
			hasFailedRead = true
			return undefined
		})
	const hasPlainTags = hasGemNameOrLinkedTag || (await readRootGemspec()) !== undefined

	// take a tag for the gem's if it has the gem's name, or if plain tags are the gem's
	return {
		toTagVersion: (tagName) => {
			const versionTag = toVersionTag(tagName, toListedVersion)
			const isOwnTag =
				versionTag && (isTagOfPackage(versionTag, gemName) || (hasPlainTags && isPlainVersionTag(versionTag)))
			return isOwnTag ? versionTag.releaseVersion : ""
		},
		toListedVersion,
		hasPlainTags,
		hasFailedRead,
	}
}

function toShortVersion(gemVersion: string): string {
	return gemVersion.replace(LAST_ZEROS_PATTERN, "")
}
