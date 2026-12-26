// find the source repository and the release tag that a published POM names
import type { MavenPom } from "@carlnotes/contracts/sourceReaderManifests"
import type { MavenCentralReader } from "./mavenCentralReader"
import { mergeMavenLineage, resolveModelText } from "./mavenPomModel"
import { MAX_POM_LEVELS } from "./mavenPomReader"

type MavenSourceRepository = {
	// the repository on GitHub, or the address that the POM names if it is on another host
	repositoryUrl?: string
	// the tag that the release was built from
	tagName?: string
}

type ReadMavenSourceRepositoryOptions = {
	mavenCentralReader: MavenCentralReader
	mavenPom: MavenPom
	releaseVersion: string
}

/**
 * Reads where a release's source lives from its POM, or else from the parents that were released with it.
 */
export async function readMavenSourceRepository({
	mavenCentralReader,
	mavenPom,
	releaseVersion,
}: ReadMavenSourceRepositoryOptions): Promise<MavenSourceRepository> {
	const pomLineage = [mavenPom]
	for (let i = 0; i < MAX_POM_LEVELS; i++) {
		// stop once both parts are known. a parent at another version belongs to another project
		const { repositoryUrl, tagName } = toSourceRepository(pomLineage)
		const pomParent = pomLineage.at(-1)?.parent
		if ((repositoryUrl && tagName) || !pomParent || pomParent.version !== releaseVersion) {
			break
		}

		// keep what the lower POMs name if the parent cannot be read
		const { groupId, artifactId } = pomParent
		const parentRead = await mavenCentralReader.readRelease({ groupId, artifactId, version: releaseVersion })
		if ("packageCoverageReason" in parentRead) {
			break
		}
		pomLineage.push(parentRead.mavenDocument.mavenPom)
	}

	// read both parts again with the last parent
	return toSourceRepository(pomLineage)
}

// take each part from the nearest POM that names it
function toSourceRepository(pomLineage: MavenPom[]): MavenSourceRepository {
	const mavenModel = mergeMavenLineage({ pomLineage })
	const resolveTexts = (writtenTexts: (string | undefined)[]): string[] =>
		writtenTexts.flatMap((writtenText = "") => resolveModelText(mavenModel, writtenText)?.text || [])

	// a POM can name the repository's page, the address that Git reads or both
	const repositoryAddresses = resolveTexts(
		pomLineage.flatMap(({ sourceRepository }) => [sourceRepository?.url, sourceRepository?.connection]),
	)

	// HEAD is what Maven writes if a build names no tag
	const tagNames = resolveTexts(pomLineage.map(({ sourceRepository }) => sourceRepository?.tag))
	return {
		repositoryUrl: repositoryAddresses.map(toGitHubUrl).find((gitHubUrl) => !!gitHubUrl) ?? repositoryAddresses[0],
		tagName: tagNames.find((tagName) => tagName !== "HEAD"),
	}
}

// write an address on GitHub as the repository's https url. a POM can name git or ssh, and a page of the repository
function toGitHubUrl(repositoryAddress: string): string | undefined {
	const [, repositoryOwner, repositoryName] =
		repositoryAddress.match(/(?:^|[/@:])(?:www\.)?github\.com[/:]([\w.-]+)\/([\w.-]+)/i) ?? []
	return repositoryOwner && repositoryName
		? `https://github.com/${repositoryOwner}/${repositoryName.replace(/\.git$/, "")}`
		: undefined
}
