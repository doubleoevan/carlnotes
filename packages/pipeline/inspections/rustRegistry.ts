// read a crate's public metadata from crates.io and build the crate's release evidence

import { toPackagePageUrl } from "@carlnotes/contracts/inspectionPackageChanges"
import type { TakeRateLimitSlotOptions } from "@carlnotes/db/redisRateLimits"
import { waitForRateLimitSlot } from "@carlnotes/db/waitForRateLimitSlot"
import { z } from "zod"
import { createGitHubRepositoryReader } from "./githubRepositoryReader"
import { PackageRegistryError, type RegistryDocumentCache, readRegistryDocument } from "./packageRegistryFetch"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { createUpstreamEvidenceReader, type PackageUpstream } from "./packageUpstreamEvidence"
import { isCrateVersion, isStableVersion } from "./packageVersions"
import type { RepositoryReader } from "./repositoryReader"
import { isCrateName } from "./rustDependencies"
import { setNewestEntry } from "./setNewestEntry"

// where crates.io serves a crate's metadata, and how the client names itself to crates.io
const CRATE_METADATA_URL_PREFIX = "https://crates.io/api/v1/crates/"
const USER_AGENT = "CarlNotes (https://carlnotes.com)"

// the most bytes of metadata read, and the least time between two requests that crates.io asks of an API client
const MAX_METADATA_BYTES = 8_000_000
const REQUEST_INTERVAL_MS = 1000

// the slot that each request to crates.io takes. every process shares the slot, because each replica of the worker can
// read crates at the same time
const CRATES_IO_SLOT: TakeRateLimitSlotOptions = { key: "rate-limit:crates-io-requests", slotMs: REQUEST_INTERVAL_MS }

// how many crates have the checksums of their public versions kept
const MAX_PUBLIC_CRATE_NAMES = 64

// what a yanked release shows as its deprecation message
const YANKED_RELEASE_MESSAGE = "Release yanked on crates.io"

// a link to another crate's page on crates.io. an author who yanks a release with such a link in the yank message names
// that crate as the replacement. no other wording of a message names one
const REPLACEMENT_CRATE_LINK_PATTERN = /https:\/\/crates\.io\/crates\/([\w-]+)/

// the Rust version that a release needs, as Cargo accepts it in a manifest: one to three numbers and nothing else
const REQUIRED_RUST_VERSION_PATTERN = /^\d{1,9}(?:\.\d{1,9}){0,2}$/

// the fields of a crate's metadata that the release evidence reads
const crateMetadataSchema = z.object({
	crate: z.object({ name: z.string(), repository: z.string().nullish() }),
	versions: z.array(
		z.object({
			num: z.string(),
			yanked: z.boolean(),
			yank_message: z.string().nullish(),
			created_at: z.string(),
			rust_version: z.string().nullish(),
			checksum: z.string(),
		}),
	),
})
type CrateMetadata = z.infer<typeof crateMetadataSchema>

// the public metadata of the crates that crates.io returned last
const crateMetadataCache: RegistryDocumentCache<CrateMetadata> = new Map()

// the checksum of each version that crates.io returned during a public repository's read, by crate name
const publicCrateChecksums = new Map<string, Map<string, string>>()

// the timer that paces this process's requests while Redis cannot be reached: the earliest time for the next request, on
// the clock of performance.now, and whether the last try for the shared slot found no Redis
let nextRequestTimeMs = 0
let isTimerPacingRequests = false

/**
 * Reads a crate's releases. A bare version tag is checked only for a release after the lowest installed version.
 */
export type RustEvidenceReader = (packageName: string, installedVersions: string[]) => Promise<PackageReleaseEvidence>

type CreateRustEvidenceReaderOptions = {
	// the inspected repository is public, so each crate version that crates.io returns is recorded as public
	isPublicRepository: boolean
	asOf?: Date
	repositoryReader?: RepositoryReader
	signal?: AbortSignal
}

/**
 * Creates the reader of a crate's releases as of the time of the Inspection.
 */
export function createRustEvidenceReader({
	isPublicRepository,
	asOf = new Date(),
	repositoryReader = createGitHubRepositoryReader(),
	signal,
}: CreateRustEvidenceReaderOptions): RustEvidenceReader {
	const readUpstreamEvidence = createUpstreamEvidenceReader(repositoryReader, asOf)
	return async (packageName, installedVersions) => {
		// read the crate's public metadata. only a public repository's read records the crate's versions as public
		const crateMetadata = await readCrateMetadata(packageName, signal)
		if (isPublicRepository) {
			recordPublicCrateVersions(packageName, crateMetadata)
		}
		const releaseEvidence = toReleaseEvidence({ packageName, crateMetadata, asOf })

		// add the notes from the repository that crates.io names
		const repositoryUrl = crateMetadata.crate.repository
		if (repositoryUrl) {
			const earliestInstalledVersion = toEarliestInstalledVersion(installedVersions, releaseEvidence)
			const packageUpstream: PackageUpstream = {
				ecosystem: "cargo",
				packageName,
				repositoryUrl,
				earliestInstalledVersion,
			}
			await readUpstreamEvidence(releaseEvidence, packageUpstream)
		}
		signal?.throwIfAborted()
		return releaseEvidence
	}
}

type IsPublicCrateVersionOptions = {
	packageName: string
	crateVersion: string
	// the sha256 of the version's crate file, as Cargo.lock records it
	crateChecksum: string
}

/**
 * Checks the record of public crate versions without sending a request. Only the same name, version and checksum
 * that crates.io returned during a public repository's read proves a crate version public.
 */
export function isPublicCrateVersion({
	packageName,
	crateVersion,
	crateChecksum,
}: IsPublicCrateVersionOptions): boolean {
	return crateChecksum !== "" && publicCrateChecksums.get(packageName)?.get(crateVersion) === crateChecksum
}

/**
 * Checks the record for a crate that crates.io returned during a public repository's read, without sending a request.
 * A replacement crate has no lock entry to match, so only the crate's name can be on record.
 */
export function isPublicCrateName(packageName: string): boolean {
	return publicCrateChecksums.has(packageName)
}

/**
 * Forgets the crates.io metadata, the checksums of public versions and the time of the next request.
 */
export function clearRustRegistryReads(): void {
	crateMetadataCache.clear()
	publicCrateChecksums.clear()
	nextRequestTimeMs = 0
	isTimerPacingRequests = false
}

// read a crate's metadata from crates.io
async function readCrateMetadata(packageName: string, signal?: AbortSignal): Promise<CrateMetadata> {
	// send nothing for a name that crates.io cannot list
	signal?.throwIfAborted()
	if (!isCrateName(packageName)) {
		throw new Error("Invalid crate name")
	}

	// name the client and send no credential. every request waits for its turn, a retry included
	return readRegistryDocument({
		documentUrl: `${CRATE_METADATA_URL_PREFIX}${packageName}`,
		requestHeaders: { "User-Agent": USER_AGENT },
		parseDocument: (metadataText) => parseCrateMetadata(packageName, metadataText),
		maxBytes: MAX_METADATA_BYTES,
		documentCache: crateMetadataCache,
		signal,
		waitForRequestTurn,
	}).finally(delayNextRequest)
}

// parse the metadata of the crate that was asked about. crates.io also finds a crate whose name has a hyphen for an
// underscore, and to Cargo that is another crate
function parseCrateMetadata(packageName: string, metadataText: string): CrateMetadata {
	const crateMetadata = crateMetadataSchema.parse(JSON.parse(metadataText))
	if (crateMetadata.crate.name !== packageName) {
		throw new PackageRegistryError(404)
	}
	return crateMetadata
}

// wait for the request's turn. crates.io asks an API client for at most one request a second
async function waitForRequestTurn(signal?: AbortSignal): Promise<void> {
	let hasRequestTurn = false
	while (!hasRequestTurn) {
		// a request without Redis left the shared slot free, so wait for the timer before asking for the slot
		if (isTimerPacingRequests) {
			await Bun.sleep(Math.max(0, nextRequestTimeMs - performance.now()))
		}

		// a request that has the slot goes out now. without Redis, it waits again if another request of this process went
		// out in the meantime
		const isSlotTaken = await waitForRateLimitSlot({ ...CRATES_IO_SLOT, signal })
		isTimerPacingRequests = !isSlotTaken
		hasRequestTurn = isSlotTaken || performance.now() >= nextRequestTimeMs
	}

	// set the timer for the next request, which may find no Redis
	nextRequestTimeMs = performance.now() + REQUEST_INTERVAL_MS
	signal?.throwIfAborted()
}

// without Redis, keep a full interval between the end of a read and the next request
function delayNextRequest(): void {
	if (isTimerPacingRequests) {
		nextRequestTimeMs = performance.now() + REQUEST_INTERVAL_MS
	}
}

// record as public every version that crates.io returned, with the checksum of its crate file
function recordPublicCrateVersions(packageName: string, { versions }: CrateMetadata): void {
	const checksumByVersion = new Map(versions.map(({ num: crateVersion, checksum }) => [crateVersion, checksum]))
	setNewestEntry({
		entries: publicCrateChecksums,
		maxEntries: MAX_PUBLIC_CRATE_NAMES,
		key: packageName,
		value: checksumByVersion,
	})
}

// build the evidence that crates.io alone gives. a version published after the Inspection's time is left out
function toReleaseEvidence({
	packageName,
	crateMetadata,
	asOf,
}: {
	packageName: string
	crateMetadata: CrateMetadata
	asOf: Date
}): PackageReleaseEvidence {
	// leave out a release if Cargo does not accept its version or its required Rust version
	const crateReleasesAtInspection = crateMetadata.versions.filter(
		({ num: crateVersion, rust_version: rustVersion, created_at: publishedAt }) =>
			isCrateVersion(crateVersion) &&
			(!rustVersion || REQUIRED_RUST_VERSION_PATTERN.test(rustVersion)) &&
			Date.parse(publishedAt) <= asOf.getTime(),
	)
	// ponytail: the shared rule counts a version with build metadata, such as 0.4.72+curl-8.6.0, as no stable release.
	// widen isStableVersion if crates that publish only such versions matter
	const stableVersions = crateReleasesAtInspection.flatMap(({ num: crateVersion, yanked: isYanked }) =>
		!isYanked && isStableVersion(crateVersion) ? [crateVersion] : [],
	)
	return {
		latestStablePackageVersion: stableVersions.sort(Bun.semver.order).at(-1) ?? "",
		packageMetadataByVersion: Object.fromEntries(
			crateReleasesAtInspection.map((crateRelease) => [crateRelease.num, toVersionMetadata(crateRelease)]),
		),
		publishedAtByPackageVersion: Object.fromEntries(
			crateReleasesAtInspection.map(({ num: crateVersion, created_at: publishedAt }) => [crateVersion, publishedAt]),
		),
		url: toPackagePageUrl("cargo", packageName),
		changes: [],
		archived: false,
	}
}

// what crates.io says about one version. a yanked release counts as a retracted one. its yank message is the author's
// own text, so only a linked crate is read from it and the message itself is never shown
function toVersionMetadata({
	yanked: isYanked,
	yank_message: yankMessage,
	rust_version: rustVersion,
}: CrateMetadata["versions"][number]): PackageReleaseEvidence["packageMetadataByVersion"][string] {
	const linkedCrateName = isYanked ? yankMessage?.match(REPLACEMENT_CRATE_LINK_PATTERN)?.[1] : undefined
	return {
		...(rustVersion ? { engines: { rust: rustVersion } } : {}),
		...(isYanked ? { deprecated: YANKED_RELEASE_MESSAGE, isRetracted: true } : {}),
		...(linkedCrateName && isCrateName(linkedCrateName) ? { replacementPackageName: linkedCrateName } : {}),
	}
}

// the lowest installed version that crates.io lists
function toEarliestInstalledVersion(
	installedVersions: string[],
	{ packageMetadataByVersion }: PackageReleaseEvidence,
): string | undefined {
	const listedInstalledVersions = installedVersions.filter((installedVersion) =>
		Object.hasOwn(packageMetadataByVersion, installedVersion),
	)
	return listedInstalledVersions.sort(Bun.semver.order)[0]
}
