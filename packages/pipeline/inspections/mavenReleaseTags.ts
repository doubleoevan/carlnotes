// decide which of a repository's release tags name the versions of one Maven artifact

import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { z } from "zod"
import { parseMavenXml } from "./mavenRegistry"
import { compareMavenVersions, listFlavorReleases } from "./mavenVersions"
import type { RepositoryName, RepositoryReader, RepositoryRelease } from "./repositoryReader"

// what a tag puts between an artifact's name and a version of the artifact
const ARTIFACT_TAG_SEPARATORS = ["-", "-v", "/v", "@"]

// how many releases with notes are matched to a version, how many of them can have a bare version tag, and how many
// tags are checked at once
const MAX_NOTED_RELEASES = 40
const MAX_BARE_TAG_READS = 12
const MAX_CONCURRENT_TAG_READS = 4

/**
 * The one artifact that a repository's root build file names, by tag. Every artifact of the repository reads the same
 * files.
 */
export type RootArtifactReads = Map<string, Promise<string | undefined>>

type ArtifactReleaseTagsOptions = {
	reader: RepositoryReader
	repository: RepositoryName
	artifactId: string
	// the repository's releases with the newest release first
	releases: RepositoryRelease[]
	// the root build files that the repository's other artifacts already read
	rootArtifactReads: RootArtifactReads
	// reads the tag that a version's POM names
	readReleaseTag?: (releaseVersion: string) => Promise<string | undefined>
	asOf: Date
	listedVersions: string[]
	latestStableVersion: string
	// the version of the artifact installed in the inspected repository. only a later version's tag is checked
	earliestInstalledVersion: string
}

// which of a repository's tags name one artifact's versions
type ArtifactReleaseTags = {
	versionByTagName: Map<string, string>
	// the listed version that a text in a tag or a heading names, or an empty string
	toListedVersion: (versionText: string) => string
	// the tag of the latest version, or an empty string
	latestTagName: string
	// the root build file at the latest tag builds this artifact and no other one
	isOnlyArtifact: boolean
	// a root build file could not be read, so a bare version tag of the artifact may have been left out
	hasFailedRead: boolean
}

// a tag with the listed version that it ends in and the text in front of the version
type VersionTag = { tagName: string; tagPrefix: string; releaseVersion: string }

// the root build file reads of one artifact's tags. a failed read ends the reads
type ArtifactTagReads = { options: ArtifactReleaseTagsOptions; hasFailedRead: boolean }

/**
 * Reads which of a repository's tags name an artifact's versions.
 */
export async function readArtifactReleaseTags(options: ArtifactReleaseTagsOptions): Promise<ArtifactReleaseTags> {
	const { artifactId, readReleaseTag, latestStableVersion } = options
	const tagReads: ArtifactTagReads = { options, hasFailedRead: false }
	const toListedVersion = createVersionLookup(options)
	const versionTags = listNotedTags(options, toListedVersion)

	// ponytail: a library whose newest POM names no tag gets no read of its older POMs. read them if a report misses
	// the notes of a library that stopped naming its tags
	const latestPomTag = await readReleaseTag?.(latestStableVersion)

	// a tag counts if it holds the artifact's name or if the version's POM names it
	const isOwnTag = await runWithConcurrency(versionTags, MAX_CONCURRENT_TAG_READS, async (versionTag) => {
		const isNamedTag = ARTIFACT_TAG_SEPARATORS.some(
			(tagSeparator) => versionTag.tagPrefix === artifactId + tagSeparator,
		)
		return isNamedTag || (!!latestPomTag && (await readReleaseTag?.(versionTag.releaseVersion)) === versionTag.tagName)
	})

	// check the bare tags that nothing else ties to the artifact
	const ownTags = versionTags.filter((_versionTag, i) => isOwnTag[i])
	const bareTags = versionTags.filter(({ tagPrefix }, i) => !isOwnTag[i] && /^v?$/.test(tagPrefix))
	ownTags.push(...(await listOnlyArtifactTags(tagReads, bareTags.slice(0, MAX_BARE_TAG_READS))))

	// find the latest tag before the result reports whether a read failed
	const latestTagName =
		ownTags.find(({ releaseVersion }) => releaseVersion === latestStableVersion)?.tagName ?? latestPomTag ?? ""
	const isOnlyArtifact = !!latestTagName && (await isOnlyArtifactAtTag(tagReads, latestTagName))
	return {
		versionByTagName: new Map(ownTags.map(({ tagName, releaseVersion }) => [tagName, releaseVersion])),
		toListedVersion,
		latestTagName,
		isOnlyArtifact,
		hasFailedRead: tagReads.hasFailedRead,
	}
}

// find a listed release of the installed flavor by its own text or by its numbers. a tag can leave out a qualifier such
// as -jre or .Final
function createVersionLookup({
	listedVersions,
	earliestInstalledVersion,
}: ArtifactReleaseTagsOptions): (versionText: string) => string {
	const releaseVersions = new Set(listFlavorReleases(listedVersions, earliestInstalledVersion))
	const versionsByNumbers = Map.groupBy(
		releaseVersions,
		(releaseVersion) => releaseVersion.match(/^\d+(?:\.\d+)*/)?.[0] ?? releaseVersion,
	)
	return (versionText) => {
		if (releaseVersions.has(versionText)) {
			return versionText
		}

		// numbers that two releases share name neither of them
		const [onlyVersion = "", otherVersion] = versionsByNumbers.get(versionText) ?? []
		return otherVersion === undefined ? onlyVersion : ""
	}
}

// the tags whose notes the Inspection could use. each ends in a version after the installed one
function listNotedTags(
	{ releases: repositoryReleases, asOf, earliestInstalledVersion }: ArtifactReleaseTagsOptions,
	toListedVersion: (versionText: string) => string,
): VersionTag[] {
	const notedTags = repositoryReleases.flatMap(({ tagName, body: releaseBody, publishedAt }) => {
		// skip a release with no notes and one published after the Inspection started
		const hasNotesBeforeInspection = releaseBody.trim() !== "" && Date.parse(publishedAt ?? "") <= asOf.getTime()
		const versionTag = hasNotesBeforeInspection ? toVersionTag(tagName, toListedVersion) : undefined

		// keep a version after the installed one
		const isNewer = !!versionTag && compareMavenVersions(versionTag.releaseVersion, earliestInstalledVersion) > 0
		return isNewer ? [versionTag] : []
	})
	return notedTags.slice(0, MAX_NOTED_RELEASES)
}

function toVersionTag(tagName: string, toListedVersion: (versionText: string) => string): VersionTag | undefined {
	// try each place where a number starts. the artifact's name can hold a number too
	for (const { index: digitIndex } of tagName.matchAll(/(?<![\d.])\d/g)) {
		const releaseVersion = toListedVersion(tagName.slice(digitIndex))
		if (releaseVersion) {
			return { tagName, tagPrefix: tagName.slice(0, digitIndex), releaseVersion }
		}
	}
	return undefined
}

// keep the bare tags at which the root build file builds this artifact alone
async function listOnlyArtifactTags(tagReads: ArtifactTagReads, bareTags: VersionTag[]): Promise<VersionTag[]> {
	// ponytail: the newest tag decides for all of them, so a project that grew into several artifacts loses its older
	// notes. check each tag if reports show those notes as missing
	const [newestTag] = bareTags
	if (!newestTag || !(await isOnlyArtifactAtTag(tagReads, newestTag.tagName))) {
		return []
	}

	// check the older tags too
	const isOnlyArtifact = await runWithConcurrency(bareTags, MAX_CONCURRENT_TAG_READS, ({ tagName }) =>
		isOnlyArtifactAtTag(tagReads, tagName),
	)
	return bareTags.filter((_bareTag, i) => isOnlyArtifact[i])
}

async function isOnlyArtifactAtTag(tagReads: ArtifactTagReads, tagName: string): Promise<boolean> {
	if (tagReads.hasFailedRead) {
		return false
	}
	// read a tag's root build file once for the repository's artifacts
	const { artifactId, rootArtifactReads } = tagReads.options
	const rootArtifact = rootArtifactReads.getOrInsertComputed(tagName, () => readRootArtifact(tagReads.options, tagName))
	try {
		return (await rootArtifact) === artifactId
	} catch {
		// a failed read ends the artifact's reads
		tagReads.hasFailedRead = true
		return false
	}
}

// how each root build file names the one artifact that it builds
const ROOT_BUILD_FILES: [string, (buildText: string) => string | undefined][] = [
	["pom.xml", toPomArtifact],
	["settings.gradle.kts", toSettingsArtifact],
	["settings.gradle", toSettingsArtifact],
]

async function readRootArtifact(
	{ reader: repositoryReader, repository }: ArtifactReleaseTagsOptions,
	tagName: string,
): Promise<string | undefined> {
	// the first build file at the tag decides
	for (const [buildFileName, toRootArtifact] of ROOT_BUILD_FILES) {
		const buildText = await repositoryReader.readFileAtTag?.(repository, tagName, buildFileName)
		if (buildText !== undefined) {
			return toRootArtifact(buildText)
		}
	}
	return undefined
}

const rootPomSchema = z.object({ project: z.object({ artifactId: z.string() }) })

// a pom.xml that names a module builds more than its own artifact, even if only a profile names the module
function toPomArtifact(pomText: string): string | undefined {
	if (/<module\s*>/.test(pomText)) {
		return undefined
	}
	// the file is the upstream repository's own text and can be no POM
	try {
		return rootPomSchema.parse(parseMavenXml(pomText)).project.artifactId
	} catch {
		return undefined
	}
}

// a settings file that includes nothing builds one project. a comment that says include counts as an included project
function toSettingsArtifact(settingsText: string): string | undefined {
	const projectNames = [...settingsText.matchAll(/\brootProject\.name\s*=\s*["']([^"'$]+)["']/g)]
	return projectNames.length === 1 && !/\binclude/.test(settingsText) ? projectNames[0]?.[1] : undefined
}
