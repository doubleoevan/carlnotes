// read a crate's public metadata from crates.io and build the crate's release evidence

import { toPackagePageUrl } from "@carlnotes/contracts/inspectionPackageChanges"
import { z } from "zod"
import { createGitHubRepositoryReader } from "./githubRepositoryReader"
import type { PackageChangeRead } from "./packageChangeFinder"
import {
	PackageRegistryError,
	REGISTRY_CLIENT_HEADERS,
	type RegistryDocumentCache,
	readRegistryDocument,
} from "./packageRegistryFetch"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { createUpstreamEvidenceReader, type PackageUpstream } from "./packageUpstreamEvidence"
import { isCrateVersion, isStableVersion } from "./packageVersions"
import { createPublicPackageRecord } from "./publicPackageRecord"
import type { PackageRegistry } from "./registryPackageChanges"
import { createRegistryRequestPace } from "./registryRequestPace"
import type { RepositoryReader } from "./repositoryReader"
import { isCrateName } from "./rustDependencies"

// where crates.io serves a crate's metadata, and the most bytes of metadata read
const CRATE_METADATA_URL_PREFIX = "https://crates.io/api/v1/crates/"
const MAX_METADATA_BYTES = 8_000_000

// crates.io asks an API client for at most one request a second
const cratesIoPace = createRegistryRequestPace({ key: "rate-limit:crates-io-requests", slotMs: 1000 })

// what a yanked release shows as its deprecation message
const YANKED_RELEASE_MESSAGE = "Release yanked on crates.io"

// a link to another crate's page on crates.io. an author who yanks a release with such a link in the yank message names
// that crate as the replacement. no other wording of a message names one
const REPLACEMENT_CRATE_LINK_PATTERN = /https:\/\/crates\.io\/crates\/([\w-]+)/

// the Rust version that a release needs, as Cargo accepts it in a manifest: one to three numbers and nothing else
const REQUIRED_RUST_VERSION_PATTERN = /^\d{1,9}(?:\.\d{1,9}){0,2}$/

// the fields of a crate's metadata that the release evidence reads
const crateMetadataSchema = z.object({
	crate: z.object({
		name: z.string(),
		repository: z.string().nullish(),
		documentation: z.string().nullish(),
		homepage: z.string().nullish(),
	}),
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

/**
 * The crates that crates.io returned during a public repository's read, each version with the checksum of its file.
 */
export const publicCrates = createPublicPackageRecord()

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
			const crateVersions = crateMetadata.versions.map((crateVersion): [string, string] => [
				crateVersion.num,
				crateVersion.checksum,
			])
			publicCrates.recordVersions(packageName, new Map(crateVersions))
		}
		const releaseEvidence = toReleaseEvidence({ packageName, crateMetadata, asOf })

		// add the notes from the repository that crates.io names
		const repositoryUrl = crateMetadata.crate.repository
		releaseEvidence.packageDocumentationUrl =
			crateMetadata.crate.documentation ?? crateMetadata.crate.homepage ?? undefined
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

/**
 * Returns crates.io as the registry that package changes are read from.
 */
export function createCratesIoRegistry(
	{ isPrivate, asOf, loadRustEvidence }: PackageChangeRead,
	signal?: AbortSignal,
): PackageRegistry {
	return {
		ecosystem: "cargo",
		versionLabel: "crate version",
		replacementLabel: "replacement crate",
		isPublicVersion: ({ packageName, installedPackageVersion: packageVersion, lockChecksum: lockedHash = "" }) =>
			publicCrates.hasVersion({ packageName, packageVersion, lockedHash }),
		isPublicName: publicCrates.hasName,
		readEvidence: loadRustEvidence ?? createRustEvidenceReader({ isPublicRepository: !isPrivate, asOf, signal }),
	}
}

/**
 * Forgets the crates.io metadata, the checksums of public versions and the time of the next request.
 */
export function clearRustRegistryReads(): void {
	crateMetadataCache.clear()
	publicCrates.clearRecord()
	cratesIoPace.clearRequestPace()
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
		requestHeaders: REGISTRY_CLIENT_HEADERS,
		parseDocument: (metadataText) => parseCrateMetadata(packageName, metadataText),
		maxBytes: MAX_METADATA_BYTES,
		documentCache: crateMetadataCache,
		signal,
		waitForRequestTurn: cratesIoPace.waitForRequestTurn,
	}).finally(cratesIoPace.delayNextRequest)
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
