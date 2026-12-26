// the changelog of a package in its GitHub repository, read as it was published with the latest release, and the sections
// of its versions
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { isPublished, type ReleaseNaming } from "./packageReleaseNaming"
import type { UpstreamReadOptions } from "./packageUpstreamEvidence"
import { isRepositoryPath, type RepositoryName, type RepositoryReader } from "./repositoryReader"

// how much of a version's notes is read. a minor release of Rails has notes of 82,000 characters, and GitHub allows a
// release 125,000
const MAX_NOTE_CHARACTERS = 12_000
const MAX_GEM_NOTE_CHARACTERS = 125_000

/**
 * Adds the versions that a package's changelog lists and whose releases have no notes.
 */
export async function addChangelog({
	releaseEvidence,
	upstream,
	reader,
	repository,
	repositoryUrl,
	releaseNaming,
	seenVersions,
}: UpstreamReadOptions & {
	repositoryUrl: string
	releaseNaming: ReleaseNaming
	seenVersions: Set<string>
}): Promise<void> {
	// read nothing if the latest version is not a published stable version or the folder leaves the repository
	if (!reader.readChangelog || !isPublished(releaseEvidence, releaseEvidence.latestStablePackageVersion)) {
		return
	}

	// take the path that the package names, or the usual one in its folder
	const changelogDirectory = releaseNaming.changelogDirectory ?? upstream.directory
	const changelogPath =
		upstream.changelog?.path ?? (changelogDirectory ? `${changelogDirectory}/CHANGELOG.md` : "CHANGELOG.md")
	if (!isRepositoryPath(changelogPath)) {
		return
	}

	// read the changelog as it was published with the latest release
	const publishedCommitSha =
		releaseEvidence.packageMetadataByVersion[releaseEvidence.latestStablePackageVersion]?.gitHead
	const latestTagName = releaseNaming.latestTagName
	const publishedChangelog = await readPublishedChangelog({
		reader,
		repository,
		changelogPath,
		publishedCommitSha,
		latestTagName,
	})
	if (!publishedChangelog) {
		return
	}
	for (const { packageVersion, sectionText } of listVersionSections(
		publishedChangelog.text,
		releaseEvidence,
		releaseNaming,
	)) {
		// skip ineligible versions
		if (!isPublished(releaseEvidence, packageVersion) || seenVersions.has(packageVersion)) {
			continue
		}
		// record changes for the accepted version
		seenVersions.add(packageVersion)
		releaseEvidence.changes.push({
			version: packageVersion,
			publishedAt: publishedChangelog.committedAt,
			text: limitVersionNotes(sectionText, releaseEvidence),
			url: `${repositoryUrl}/blob/${encodeURIComponent(publishedChangelog.commitOrTag)}/${changelogPath}`,
		})
	}
}

/**
 * Returns the part of a version's notes that is read.
 */
export function limitVersionNotes(versionNotes: string, { ecosystem }: PackageReleaseEvidence): string {
	return versionNotes.slice(0, ecosystem === "rubygems" ? MAX_GEM_NOTE_CHARACTERS : MAX_NOTE_CHARACTERS)
}

// split a changelog at its headings and return the sections whose heading names a version of the package
function listVersionSections(
	changelogText: string,
	{ ecosystem }: PackageReleaseEvidence,
	{ toHeadingVersion, toVersionHeadings }: ReleaseNaming,
): { packageVersion: string; sectionText: string }[] {
	// let the version rules and the published index decide which headings of these packages qualify
	const isAnyVersionForm = ["pypi", "maven", "composer", "nuget", "rubygems"].includes(ecosystem ?? "")
	const headingPattern = isAnyVersionForm ? /^#{1,3}\s+(?=\[?v?\d)/m : /^#{1,3}\s+(?=\[?v?\d+\.\d+\.\d+)/m
	const versionPattern = isAnyVersionForm ? /^\[?v?(\d[^\]\s]*)(?:\]|\s|$)/ : /^\[?v?(\d+\.\d+\.\d+)(?:\]|\s|$)/

	// read the newest releases, which stand at the start
	const newestText = changelogText.slice(0, 300000)
	const markdownText = toVersionHeadings?.(newestText) ?? newestText
	return markdownText.split(headingPattern).flatMap((sectionText) => {
		const headingVersionText = sectionText.match(versionPattern)?.[1]
		const packageVersion = headingVersionText && toHeadingVersion(headingVersionText)
		return packageVersion ? [{ packageVersion, sectionText }] : []
	})
}

type PublishedChangelog = NonNullable<Awaited<ReturnType<NonNullable<RepositoryReader["readChangelog"]>>>>

async function readPublishedChangelog({
	reader,
	repository,
	changelogPath,
	publishedCommitSha,
	latestTagName,
}: {
	reader: RepositoryReader
	repository: RepositoryName
	changelogPath: string
	publishedCommitSha?: string | null
	latestTagName: string
}): Promise<(PublishedChangelog & { commitOrTag: string }) | null> {
	// prefer the published commit. a package can share its repository's release tags
	if (publishedCommitSha && /^[a-f0-9]{40}$/i.test(publishedCommitSha)) {
		const commitChangelog = await reader
			.readChangelog?.(repository, publishedCommitSha, changelogPath)
			.catch(() => undefined)
		if (commitChangelog) {
			return { ...commitChangelog, commitOrTag: publishedCommitSha }
		}
	}

	// a published commit can be missing from the upstream repository. keep the release tag as a fallback
	if (!latestTagName) {
		return null
	}
	const tagChangelog = await reader.readChangelog?.(repository, latestTagName, changelogPath)
	return tagChangelog ? { ...tagChangelog, commitOrTag: latestTagName } : null
}
