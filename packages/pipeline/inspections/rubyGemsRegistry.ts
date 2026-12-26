// read a gem's releases, and the pages that one release links, from RubyGems.org
import { z } from "zod"
import { isGemName, type NeededGem } from "./gemfileLock"
import { REGISTRY_CLIENT_HEADERS, type RegistryDocumentCache, readRegistryDocument } from "./packageRegistryFetch"
import { createRegistryRequestPace } from "./registryRequestPace"
import { isGemVersion, satisfiesGemRequirements } from "./rubyGemVersions"

// where RubyGems.org lists the releases of a gem for Bundler, and where it describes one release
const RELEASE_LIST_URL_PREFIX = "https://index.rubygems.org/info/"
const RELEASE_URL_PREFIX = "https://rubygems.org/api/v2/rubygems/"

// the longest list of a public gem has 2.1 MB, and the description of a release has a few kilobytes
const MAX_RELEASE_LIST_BYTES = 8_000_000
const MAX_RELEASE_BYTES = 1_000_000
// 32 lists stay in memory, so a list as long as that of sorbet-static is read again
const MAX_CACHED_LIST_CHARACTERS = 500_000

// RubyGems.org allows ten requests a second. every worker process shares half of them
const rubyGemsPace = createRegistryRequestPace({ key: "rate-limit:rubygems-requests", slotMs: 200 })

// the line above the releases of a list
const LIST_START_PATTERN = /^---$/m
// one file of a release: its version, the platform of a file for one platform, the gems that it needs and its fields
const RELEASE_FILE_PATTERN = /^([^\s-]+)(?:-(\S+))? ([^|]*)\|(.+)$/
// one gem or field with its text, which can hold a colon
const LISTED_FIELD_PATTERN = /^([^:]+):(.+)$/
// what the list writes if an author allows every version of Ruby or of a needed gem
const ANY_VERSION_REQUIREMENT = ">= 0"

/** A release as RubyGems.org lists it. */
export type GemRelease = {
	gemVersion: string
	publishedAt: string
	// the sha256 of each file. a release can have a file for each platform
	fileChecksums: string[]
	// the platform of the first file, if the release has no file for every platform
	platformName?: string
	// the versions of Ruby that the release allows. a release whose author names none has no entry
	rubyRequirements: string[]
	neededGems: NeededGem[]
}

/** The pages that a release names. */
export type GemReleaseLinks = { sourceUrl?: string; homepageUrl?: string; changelogUrl?: string }

const releaseLinksSchema = z
	.object({
		source_code_uri: z.string().nullish(),
		homepage_uri: z.string().nullish(),
		changelog_uri: z.string().nullish(),
	})
	.transform(
		(releaseFields): GemReleaseLinks => ({
			sourceUrl: releaseFields.source_code_uri ?? undefined,
			homepageUrl: releaseFields.homepage_uri ?? undefined,
			changelogUrl: releaseFields.changelog_uri ?? undefined,
		}),
	)

// the releases of the gems that RubyGems.org returned last
const releasesByDocumentUrl: RegistryDocumentCache<GemRelease[]> = new Map()

/**
 * Reads the releases of a gem.
 */
export async function readGemReleases(gemName: string, signal?: AbortSignal): Promise<GemRelease[]> {
	// send nothing for a name that RubyGems.org cannot list
	signal?.throwIfAborted()
	if (!isGemName(gemName)) {
		throw new Error("Invalid gem name")
	}

	// name the client and send no credential. every request waits for its turn, a retry included
	return readRegistryDocument({
		documentUrl: `${RELEASE_LIST_URL_PREFIX}${gemName}`,
		requestHeaders: REGISTRY_CLIENT_HEADERS,
		parseDocument: parseGemReleases,
		maxBytes: MAX_RELEASE_LIST_BYTES,
		documentCache: releasesByDocumentUrl,
		maxCachedCharacters: MAX_CACHED_LIST_CHARACTERS,
		signal,
		waitForRequestTurn: rubyGemsPace.waitForRequestTurn,
	}).finally(rubyGemsPace.delayNextRequest)
}

type ReadGemReleaseLinksOptions = { gemName: string; gemVersion: string; signal?: AbortSignal }

/**
 * Reads which pages a release names for its source, its homepage and its changelog.
 */
export async function readGemReleaseLinks({
	gemName,
	gemVersion,
	signal,
}: ReadGemReleaseLinksOptions): Promise<GemReleaseLinks> {
	signal?.throwIfAborted()
	if (!isGemName(gemName) || !isGemVersion(gemVersion)) {
		throw new Error("Invalid gem version")
	}
	return readRegistryDocument({
		documentUrl: `${RELEASE_URL_PREFIX}${gemName}/versions/${gemVersion}.json`,
		requestHeaders: REGISTRY_CLIENT_HEADERS,
		parseDocument: (releaseText) => releaseLinksSchema.parse(JSON.parse(releaseText)),
		maxBytes: MAX_RELEASE_BYTES,
		signal,
		waitForRequestTurn: rubyGemsPace.waitForRequestTurn,
	}).finally(rubyGemsPace.delayNextRequest)
}

/**
 * Forgets the release lists and the pace of the requests.
 */
export function clearRubyGemsReads(): void {
	releasesByDocumentUrl.clear()
	rubyGemsPace.clearRequestPace()
}

type ReleaseFile = Omit<GemRelease, "fileChecksums"> & { fileChecksum: string }

function parseGemReleases(listText: string): GemRelease[] {
	// a list with no release still has its first line, as that of a gem whose releases were all taken back
	const releaseFiles = listText.split("\n").flatMap((listLine) => readReleaseFile(listLine) ?? [])
	if (!releaseFiles.length && !LIST_START_PATTERN.test(listText)) {
		throw new SyntaxError("The text is no list of releases")
	}

	// join the files of each version
	const filesByVersion = Map.groupBy(releaseFiles, ({ gemVersion }) => gemVersion)
	return [...filesByVersion.values()].flatMap((versionFiles) => toGemRelease(versionFiles) ?? [])
}

// the file with no platform runs everywhere, so its needs stand for the release
function toGemRelease(versionFiles: ReleaseFile[]): GemRelease | undefined {
	const mainFile = versionFiles.find(({ platformName }) => !platformName) ?? versionFiles[0]
	if (!mainFile) {
		return undefined
	}

	// keep the checksum of every file, because a lock can hold any of them
	const { fileChecksum: _, ...releaseFields } = mainFile
	return { ...releaseFields, fileChecksums: versionFiles.map(({ fileChecksum }) => fileChecksum) }
}

// read a line such as "1.19.8-x86_64-linux-gnu racc:~> 1.4|checksum:c46f10ec,ruby:>= 3.2,created_at:2026-12-24T03:12:48Z"
function readReleaseFile(listLine: string): ReleaseFile | undefined {
	const [, gemVersion = "", platformName, needsText = "", fieldsText = ""] = listLine.match(RELEASE_FILE_PATTERN) ?? []
	const releaseFields = readListedFields(fieldsText)
	const rubyRequirements = toRequirements(releaseFields.get("ruby"))

	// leave out a release whose version or Ruby requirement has another form, because both can reach a Fix Prompt
	if (!isGemVersion(gemVersion) || !areReadableRequirements(rubyRequirements)) {
		return undefined
	}
	return {
		gemVersion,
		platformName,
		publishedAt: releaseFields.get("created_at") ?? "",
		fileChecksum: releaseFields.get("checksum") ?? "",
		rubyRequirements,
		neededGems: [...readListedFields(needsText)]
			.map(([gemName, requirementText]) => ({ gemName, versionRequirements: toRequirements(requirementText) }))
			.filter(({ gemName, versionRequirements }) => isGemName(gemName) && areReadableRequirements(versionRequirements)),
	}
}

// split a text such as "racc:~> 1.4,mini_portile2:~> 2.8.2" into the names and what each one has
function readListedFields(fieldsText: string): Map<string, string> {
	return new Map(
		fieldsText.split(",").flatMap((fieldText): [string, string][] => {
			const [, fieldName, fieldValue] = fieldText.match(LISTED_FIELD_PATTERN) ?? []
			return fieldName && fieldValue ? [[fieldName, fieldValue]] : []
		}),
	)
}

// split a text such as "< 4.1.dev&>= 3.2" into its requirements
function toRequirements(requirementText = ANY_VERSION_REQUIREMENT): string[] {
	return requirementText.split("&").filter((versionRequirement) => versionRequirement !== ANY_VERSION_REQUIREMENT)
}

function areReadableRequirements(versionRequirements: string[]): boolean {
	return satisfiesGemRequirements("0", versionRequirements) !== undefined
}
