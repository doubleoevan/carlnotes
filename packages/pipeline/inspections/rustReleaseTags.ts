// decide which of a repository's release tags name the versions of one crate

import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { z } from "zod"
import { parseRepositoryToml } from "./parseRepositoryToml"
import {
	isRepositoryDirectory,
	type RepositoryName,
	type RepositoryReader,
	type RepositoryRelease,
} from "./repositoryReader"

// what a tag puts between a crate's name and a version of the crate
const CRATE_TAG_SEPARATORS = ["-v", "-", "/v", "@"] as const

// how many bare version tags are checked for one crate, and how many tags are read at once
const MAX_BARE_TAG_READS = 12
const MAX_CONCURRENT_TAG_READS = 4

// how many member folders of a workspace are read at one tag
const MAX_MEMBER_DIRECTORIES = 3

// the path of a repository's root manifest
const ROOT_MANIFEST_PATH = "Cargo.toml"

// the fields of a Cargo.toml that place a crate and name the crate's version
const upstreamManifestSchema = z.object({
	package: z
		.object({
			name: z.string(),
			version: z.union([z.string(), z.object({ workspace: z.literal(true) })]).optional(),
		})
		.optional(),
	workspace: z
		.object({
			members: z.array(z.string()).optional(),
			package: z.object({ version: z.string().optional() }).optional(),
		})
		.optional(),
})
type UpstreamManifest = z.infer<typeof upstreamManifestSchema>

/**
 * The root manifests of one repository by tag. Every crate of the repository reads the same ones.
 */
export type RootManifestReads = Map<string, Promise<UpstreamManifest | undefined>>

type CrateReleaseTagsOptions = {
	reader: RepositoryReader
	repository: RepositoryName
	crateName: string
	// the repository's releases with the newest release first
	repositoryReleases: RepositoryRelease[]
	// the root manifests that the repository's other crates already read
	rootManifestReads: RootManifestReads
	asOf: Date
	latestStableVersion: string
	// the lowest version of the crate installed in the inspected repository. only a later version's bare tag is checked
	earliestInstalledVersion?: string
	// checks whether crates.io lists a version as a stable release
	isPublished: (version: string) => boolean
}

// which of a repository's tags name one crate's versions
type CrateReleaseTags = {
	// the version that a tag names, or an empty string for a tag that is not the crate's
	toTagVersion: (tagName: string) => string
	// the tag of the latest stable version and the crate's folder at the tag, if a manifest at the tag places the crate
	latestTag?: { tagName: string; directory: string }
	// a manifest could not be read, so a bare version tag of the crate may have been left out
	hasFailedRead: boolean
}

// a crate as the manifests at one tag place it
type CrateAtTag = {
	// the crate's folder. the repository's root is an empty string
	directory: string
	// the version that the crate's manifest names, if the manifest or its workspace states a version
	version?: string
	// the crate is the root package or a member of a workspace with no root package. only then can a bare tag name it
	isNamedByBareTags: boolean
}

// the manifest reads of one crate's tags. a failed read ends the reads
type CrateTagReads = {
	options: CrateReleaseTagsOptions
	crateByTagName: Map<string, Promise<CrateAtTag | undefined>>
	hasFailedRead: boolean
}

/**
 * Reads which of a repository's tags name a crate's versions. A tag that starts with the crate's name is the crate's.
 * A bare version tag counts only if a manifest at the tag names the crate and the tag's version.
 */
export async function readCrateReleaseTags(options: CrateReleaseTagsOptions): Promise<CrateReleaseTags> {
	const { crateName } = options
	const tagReads: CrateTagReads = { options, crateByTagName: new Map(), hasFailedRead: false }

	// check each bare version tag whose notes the Inspection could use
	const crateBareTagNames = new Set<string>()
	await runWithConcurrency(toBareTagCandidates(options), MAX_CONCURRENT_TAG_READS, async (tagName) => {
		const crateAtTag = await readCrateAtTag(tagReads, tagName)
		if (isCrateVersionTag(crateAtTag, toBareTagVersion(tagName))) {
			crateBareTagNames.add(tagName)
		}
	})

	// find the latest tag before the result reports whether a read failed
	const latestTag = await findLatestTag(tagReads)
	return {
		toTagVersion: (tagName) =>
			toCrateTagVersion({ crateName, tagName }) || (crateBareTagNames.has(tagName) ? toBareTagVersion(tagName) : ""),
		latestTag,
		hasFailedRead: tagReads.hasFailedRead,
	}
}

// the bare version tags worth a manifest read. each has notes for a stable version after the installed one
function toBareTagCandidates({
	repositoryReleases,
	asOf,
	earliestInstalledVersion,
	isPublished,
}: CrateReleaseTagsOptions): string[] {
	// with no installed version there is no release to start after, so no bare tag is checked
	if (!earliestInstalledVersion) {
		return []
	}
	const notedBareReleases = repositoryReleases.filter(({ tagName, body, publishedAt }) => {
		// skip a release that the Inspection cannot use, and a tag that names no version of the crate
		const bareTagVersion = toBareTagVersion(tagName)
		const hasNotesBeforeInspection = body.trim() !== "" && Date.parse(publishedAt ?? "") <= asOf.getTime()
		return (
			hasNotesBeforeInspection &&
			isPublished(bareTagVersion) &&
			Bun.semver.order(bareTagVersion, earliestInstalledVersion) > 0
		)
	})
	// ponytail: only the newest tags are checked, so a crate that is further behind gets no notes for its older
	// releases. raise the limit if reports show those notes as missing
	return notedBareReleases.slice(0, MAX_BARE_TAG_READS).map(({ tagName }) => tagName)
}

// a bare version tag is the crate's own if the manifests at the tag place the crate at the same version
function isCrateVersionTag(crateAtTag: CrateAtTag | undefined, tagVersion: string): boolean {
	return !!crateAtTag?.isNamedByBareTags && crateAtTag.version === tagVersion
}

// find the tag of the latest stable version. a tag that the releases list is tried before a guessed one
async function findLatestTag(tagReads: CrateTagReads): Promise<CrateReleaseTags["latestTag"]> {
	const { crateName, repositoryReleases, latestStableVersion, isPublished } = tagReads.options
	if (!isPublished(latestStableVersion)) {
		return undefined
	}
	// name the version in each accepted form, with the forms that the releases list first
	const listedTagNames = new Set(repositoryReleases.map(({ tagName }) => tagName))
	const versionTagNames = [
		`v${latestStableVersion}`,
		latestStableVersion,
		...CRATE_TAG_SEPARATORS.map((tagSeparator) => `${crateName}${tagSeparator}${latestStableVersion}`),
	].toSorted(
		(firstTagName, secondTagName) =>
			Number(listedTagNames.has(secondTagName)) - Number(listedTagNames.has(firstTagName)),
	)

	// take the first tag whose manifests place the crate
	for (const tagName of versionTagNames) {
		const crateAtTag = await readCrateAtTag(tagReads, tagName)
		const isTagNamedForCrate = toCrateTagVersion({ crateName, tagName }) !== ""
		// a bare tag must name the crate's version too
		if (crateAtTag && (isTagNamedForCrate || isCrateVersionTag(crateAtTag, latestStableVersion))) {
			return { tagName, directory: crateAtTag.directory }
		}
	}
	return undefined
}

// read a tag once for a crate. the latest tag is often a bare tag that was already checked
function readCrateAtTag(tagReads: CrateTagReads, tagName: string): Promise<CrateAtTag | undefined> {
	return tagReads.crateByTagName.getOrInsertComputed(tagName, () => findCrateAtTag(tagReads, tagName))
}

// find the crate at a tag, as the root package or in the workspace member folder named for the crate
async function findCrateAtTag(tagReads: CrateTagReads, tagName: string): Promise<CrateAtTag | undefined> {
	const { crateName } = tagReads.options
	const rootManifest = await readManifest({ tagReads, tagName, manifestPath: ROOT_MANIFEST_PATH })
	if (!rootManifest) {
		return undefined
	}
	// the root package is the crate
	if (rootManifest.package?.name === crateName) {
		const manifestVersion = toManifestVersion({ crateManifest: rootManifest, rootManifest })
		return { directory: "", version: manifestVersion, isNamedByBareTags: true }
	}

	// a bare tag names the root package. if that is another crate, look for a member only at a tag with this crate's name
	const isVirtualWorkspace = !rootManifest.package
	if (!isVirtualWorkspace && !toCrateTagVersion({ crateName, tagName })) {
		return undefined
	}
	for (const memberDirectory of toMemberDirectories(rootManifest.workspace?.members ?? [], crateName)) {
		// accept the folder only if its manifest names the crate
		const memberManifest = await readManifest({ tagReads, tagName, manifestPath: `${memberDirectory}/Cargo.toml` })
		if (memberManifest?.package?.name === crateName) {
			const manifestVersion = toManifestVersion({ crateManifest: memberManifest, rootManifest })
			return { directory: memberDirectory, version: manifestVersion, isNamedByBareTags: isVirtualWorkspace }
		}
	}
	return undefined
}

type ReadManifestOptions = {
	tagReads: CrateTagReads
	tagName: string
	manifestPath: string
}

// read a crate's manifest at a tag. a missing tag, a missing file and a file that does not parse return nothing
async function readManifest({
	tagReads,
	tagName,
	manifestPath,
}: ReadManifestOptions): Promise<UpstreamManifest | undefined> {
	if (tagReads.hasFailedRead) {
		return undefined
	}
	// a root manifest is read once for the repository's crates. only its own crate reads a member's manifest
	const { rootManifestReads } = tagReads.options
	const requestManifest = (): Promise<UpstreamManifest | undefined> =>
		requestManifestAtTag(tagReads.options, tagName, manifestPath)
	const manifestRead =
		manifestPath === ROOT_MANIFEST_PATH
			? rootManifestReads.getOrInsertComputed(tagName, requestManifest)
			: requestManifest()

	// a failed read ends the crate's reads
	return manifestRead.catch(() => {
		tagReads.hasFailedRead = true
		return undefined
	})
}

// request and parse a manifest at a tag
async function requestManifestAtTag(
	{ reader, repository }: CrateReleaseTagsOptions,
	tagName: string,
	manifestPath: string,
): Promise<UpstreamManifest | undefined> {
	const manifestText = await reader.readFileAtTag?.(repository, tagName, manifestPath)
	return manifestText ? parseUpstreamManifest(manifestText) : undefined
}

// parse a manifest's text. an upstream file that is not a Cargo manifest returns nothing
function parseUpstreamManifest(manifestText: string): UpstreamManifest | undefined {
	try {
		return upstreamManifestSchema.safeParse(parseRepositoryToml(manifestText)).data
	} catch (error) {
		// a manifest with too many keys to parse can still name the crate
		if (error instanceof RangeError) {
			throw error
		}
		return undefined
	}
}

// the version that a crate's manifest names. a crate that inherits its version takes the workspace's version
function toManifestVersion({
	crateManifest,
	rootManifest,
}: {
	crateManifest: UpstreamManifest
	rootManifest: UpstreamManifest
}): string | undefined {
	const manifestVersion = crateManifest.package?.version
	if (typeof manifestVersion === "string") {
		return manifestVersion
	}
	return manifestVersion ? rootManifest.workspace?.package?.version : undefined
}

// the folders named for the crate among a workspace's members. a member that ends in a wildcard holds a folder for
// each of its crates
function toMemberDirectories(memberPatterns: string[], crateName: string): string[] {
	const memberDirectories = memberPatterns.flatMap((memberPattern) => {
		// split the member into its parent path and its last folder
		const memberPath = memberPattern.replace(/^\.\/|\/$/g, "")
		const parentPath = memberPath.slice(0, memberPath.lastIndexOf("/") + 1)
		const folderName = memberPath.slice(parentPath.length)
		return folderName === "*" || folderName === crateName ? [`${parentPath}${crateName}`] : []
	})
	// keep the paths that stay inside the repository. the manifest is the upstream repository's own text
	const repositoryDirectories = memberDirectories.filter(isRepositoryDirectory)
	return [...new Set(repositoryDirectories)].slice(0, MAX_MEMBER_DIRECTORIES)
}

// the version that a tag named for the crate holds, or an empty string for any other tag
function toCrateTagVersion({ crateName, tagName }: { crateName: string; tagName: string }): string {
	const crateTagSeparator = CRATE_TAG_SEPARATORS.find((tagSeparator) =>
		tagName.startsWith(`${crateName}${tagSeparator}`),
	)
	const tagVersion = crateTagSeparator === undefined ? "" : tagName.slice(crateName.length + crateTagSeparator.length)
	return /^\d/.test(tagVersion) ? tagVersion : ""
}

// the version that a bare tag holds, which is the tag without its leading v
function toBareTagVersion(tagName: string): string {
	return tagName.replace(/^v/, "")
}
