// stubs of a repository with release tags and changelogs, and of the packages in the repository
import { createGitHubRepositoryReader } from "./githubRepositoryReader"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { createUpstreamEvidenceReader } from "./packageUpstreamEvidence"
import { RepositoryReadError, type RepositoryReader } from "./repositoryReader"
import { SHOP_REPOSITORY } from "./repositoryReaderTestFixtures"

export const AS_OF = new Date("2026-06-01T00:00:00Z")
export const PUBLISHED_AT = "2026-05-01T00:00:00Z"

// a package's GitHub repository as a test describes it
export type StubPackageRepository = {
	// the tags of the repository's releases with the newest release first. each release's notes name its tag
	releaseTagNames: string[]
	// the text of each file at each tag. a tag with no files is a tag that the repository does not have
	filesByTagName: Record<string, Record<string, string>>
	// a tag whose reads fail, as a read past GitHub's rate limit does
	failingTagName?: string
}

export type StubCrate = {
	crateName?: string
	// the stable versions that crates.io lists with the lowest version first. the lowest version is the installed one
	crateVersions: string[]
	repositoryUrl?: string
}

type StubPackageReader = {
	readCrate: (stubCrate: StubCrate) => Promise<PackageReleaseEvidence>
	// each read of a file at a tag, as "tag:path"
	tagReads: string[]
	repositoryReader: RepositoryReader
}

/**
 * Creates the reader of a stubbed repository's crates. The crates share one Inspection's reads of the repository.
 */
export function createStubPackageReader(stubRepository: StubPackageRepository): StubPackageReader {
	// return the repository's releases, each published before the Inspection
	const tagReads: string[] = []
	const repositoryReader = createGitHubRepositoryReader()
	repositoryReader.readRepository = async () => SHOP_REPOSITORY
	repositoryReader.readReleases = async () =>
		stubRepository.releaseTagNames.map((tagName) => ({
			tagName,
			name: null,
			publishedAt: PUBLISHED_AT,
			body: `Notes of ${tagName}`,
		}))

	// record each read of a file at a tag before the read's result. a missing tag and a missing file return nothing
	const readTagFile = (tagName: string, filePath: string): string | undefined => {
		tagReads.push(`${tagName}:${filePath}`)
		if (tagName === stubRepository.failingTagName) {
			throw new RepositoryReadError("failed", "GitHub returned 429", 429)
		}
		return stubRepository.filesByTagName[tagName]?.[filePath]
	}

	// a changelog's read adds the time of the tag's commit
	repositoryReader.readFileAtTag = async (_repository, tagName, filePath) => readTagFile(tagName, filePath)
	repositoryReader.readChangelog = async (_repository, tagName, filePath) => {
		const changelogText = readTagFile(tagName, filePath)
		return changelogText === undefined ? undefined : { text: changelogText, committedAt: PUBLISHED_AT }
	}

	// start each crate from the evidence that crates.io gives, with the highest version as the latest stable version
	const readUpstreamEvidence = createUpstreamEvidenceReader(repositoryReader, AS_OF)
	const readCrate: StubPackageReader["readCrate"] = async ({
		crateName = "kettle",
		crateVersions,
		repositoryUrl = "https://github.com/acme/kettle",
	}) => {
		const releaseEvidence: PackageReleaseEvidence = {
			latestStablePackageVersion: crateVersions.at(-1) ?? "",
			packageMetadataByVersion: Object.fromEntries(crateVersions.map((crateVersion) => [crateVersion, {}])),
			publishedAtByPackageVersion: Object.fromEntries(
				crateVersions.map((crateVersion) => [crateVersion, PUBLISHED_AT]),
			),
			url: `https://crates.io/crates/${crateName}`,
			changes: [],
			archived: false,
		}
		await readUpstreamEvidence(releaseEvidence, {
			ecosystem: "cargo",
			packageName: crateName,
			repositoryUrl,
			earliestInstalledVersion: crateVersions[0],
		})
		return releaseEvidence
	}
	return { readCrate, tagReads, repositoryReader }
}

// returns the version and the text of each release note
export const toVersionNotes = ({ changes }: PackageReleaseEvidence): string[][] =>
	changes.map(({ version, text }) => [version, text])
