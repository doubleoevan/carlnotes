// build the release evidence of a gem from RubyGems.org and the gem's GitHub repository
import { toPackagePageUrl } from "@carlnotes/contracts/inspectionPackageChanges"
import { isListedGem } from "./gemDependencies"
import { findGemRepository } from "./gemReleaseLinks"
import { createGitHubRepositoryReader } from "./githubRepositoryReader"
import type { PackageChangeRead } from "./packageChangeFinder"
import { isRegistryOutage } from "./packageRegistryFetch"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { createUpstreamEvidenceReader, recordPackageCoverageGap } from "./packageUpstreamEvidence"
import { createPublicPackageRecord } from "./publicPackageRecord"
import type { PackageRegistry } from "./registryPackageChanges"
import type { RepositoryReader } from "./repositoryReader"
import {
	clearRubyGemsReads,
	type GemRelease,
	type GemReleaseLinks,
	readGemReleaseLinks,
	readGemReleases,
} from "./rubyGemsRegistry"
import { compareGemVersions, isStableGemVersion } from "./rubyGemVersions"

// the mark of every version on record. the record has a version alone and once more with the checksum of each of its
// files
const LISTED_VERSION_MARK = "listed"

// the reasons for missing evidence
const UNREAD_LINKS_REASON = "Couldn’t read what a release says about itself on RubyGems.org."
const NO_REPOSITORY_REASON = "The package lists no source repository on RubyGems.org."

// the gems that RubyGems.org returned during a public repository's read. the list of public gems holds the others
const publicGems = createPublicPackageRecord()

/**
 * Reads a gem's releases from the lowest installed version up.
 */
export type GemEvidenceReader = (gemName: string, installedVersions: string[]) => Promise<PackageReleaseEvidence>

/**
 * Returns RubyGems.org as the registry that package changes are read from.
 */
export function createRubyGemsRegistry(
	{ isPrivate, asOf, loadGemEvidence }: PackageChangeRead,
	signal?: AbortSignal,
): PackageRegistry {
	return {
		ecosystem: "rubygems",
		versionLabel: "package version",
		replacementLabel: "replacement package",
		isPublicVersion: ({ packageName, installedPackageVersion, lockChecksum }) =>
			isListedGem(packageName) ||
			publicGems.hasVersion({
				packageName,
				packageVersion: toRecordedVersion(installedPackageVersion, lockChecksum),
				lockedHash: LISTED_VERSION_MARK,
			}),
		isPublicName: isListedGem,
		readEvidence: loadGemEvidence ?? createGemEvidenceReader({ isPublicRepository: !isPrivate, asOf, signal }),
	}
}

/**
 * Forgets the release lists and the public gems of earlier Inspections.
 */
export function clearRubyGemsRegistryReads(): void {
	clearRubyGemsReads()
	publicGems.clearRecord()
}

type CreateGemEvidenceReaderOptions = {
	// the inspected repository is public, so each version that RubyGems.org returns is recorded as public
	isPublicRepository: boolean
	asOf?: Date
	repositoryReader?: RepositoryReader
	signal?: AbortSignal
}

// create the reader of a gem's releases as of the time of the Inspection
export function createGemEvidenceReader({
	isPublicRepository,
	asOf = new Date(),
	repositoryReader = createGitHubRepositoryReader(),
	signal,
}: CreateGemEvidenceReaderOptions): GemEvidenceReader {
	const readUpstreamEvidence = createUpstreamEvidenceReader(repositoryReader, asOf)
	return async (gemName, installedVersions) => {
		// only a public repository's read records the versions as public
		const gemReleases = await readGemReleases(gemName, signal)
		if (isPublicRepository && !isListedGem(gemName)) {
			recordPublicVersions(gemName, gemReleases)
		}
		const [earliestInstalledVersion = ""] = installedVersions.toSorted(compareGemVersions)
		const releaseEvidence = toReleaseEvidence({ gemName, earliestInstalledVersion, gemReleases, asOf })

		// a gem with no later release has nothing to report, so nothing else is read
		const { latestStablePackageVersion } = releaseEvidence
		if (
			latestStablePackageVersion &&
			(!earliestInstalledVersion || compareGemVersions(latestStablePackageVersion, earliestInstalledVersion) > 0)
		) {
			await addReleaseNotes({ gemName, releaseEvidence, readUpstreamEvidence, signal })
		}

		// a requested Stop ends the read
		signal?.throwIfAborted()
		return releaseEvidence
	}
}

function recordPublicVersions(gemName: string, gemReleases: GemRelease[]): void {
	const markedVersions = gemReleases.flatMap(({ gemVersion, fileChecksums }) =>
		[undefined, ...fileChecksums].map((fileChecksum): [string, string] => [
			toRecordedVersion(gemVersion, fileChecksum),
			LISTED_VERSION_MARK,
		]),
	)
	publicGems.recordVersions(gemName, new Map(markedVersions))
}

// a lock can have no checksums, and then the version alone is looked for
function toRecordedVersion(gemVersion: string, fileChecksum?: string): string {
	return fileChecksum ? `${gemVersion} ${fileChecksum}` : gemVersion
}

type ToReleaseEvidenceOptions = {
	gemName: string
	earliestInstalledVersion: string
	gemReleases: GemRelease[]
	asOf: Date
}

// build the evidence that the list alone gives
function toReleaseEvidence({
	gemName,
	earliestInstalledVersion,
	gemReleases,
	asOf,
}: ToReleaseEvidenceOptions): PackageReleaseEvidence {
	// a release before every installed version has nothing to compare
	const knownReleases = gemReleases.filter(
		({ gemVersion, publishedAt }) =>
			Date.parse(publishedAt) <= asOf.getTime() && !(compareGemVersions(gemVersion, earliestInstalledVersion) < 0),
	)
	const stableVersions = knownReleases
		.map(({ gemVersion }) => gemVersion)
		.filter(isStableGemVersion)
		.sort(compareGemVersions)
	return {
		ecosystem: "rubygems",
		latestStablePackageVersion: stableVersions.at(-1) ?? "",
		packageMetadataByVersion: Object.fromEntries(
			knownReleases.map(({ gemVersion, rubyRequirements: versionRequirements, neededGems }) => [
				gemVersion,
				{ engines: { ruby: { versionRequirements, neededGems } } },
			]),
		),
		publishedAtByPackageVersion: Object.fromEntries(
			knownReleases.map(({ gemVersion, publishedAt }) => [gemVersion, publishedAt]),
		),
		url: toPackagePageUrl("rubygems", gemName),
		changes: [],
		archived: false,
	}
}

type AddReleaseNotesOptions = {
	gemName: string
	releaseEvidence: PackageReleaseEvidence
	readUpstreamEvidence: ReturnType<typeof createUpstreamEvidenceReader>
	signal?: AbortSignal
}

// add the notes from the repository that the latest release links
async function addReleaseNotes({
	gemName,
	releaseEvidence,
	readUpstreamEvidence,
	signal,
}: AddReleaseNotesOptions): Promise<void> {
	const gemVersion = releaseEvidence.latestStablePackageVersion
	const releaseLinks = await readGemReleaseLinks({ gemName, gemVersion, signal }).catch(
		(readError: unknown): GemReleaseLinks | undefined => {
			// an outage of RubyGems.org fails the gem and ends the lookups
			signal?.throwIfAborted()
			if (isRegistryOutage(readError)) {
				throw readError
			}
			recordPackageCoverageGap(releaseEvidence, UNREAD_LINKS_REASON)
			return undefined
		},
	)
	if (!releaseLinks) {
		return
	}

	// a gem can name its homepage alone
	releaseEvidence.packageDocumentationUrl = releaseLinks.homepageUrl ?? undefined
	const gemRepository = findGemRepository(releaseLinks, gemVersion)
	if (!gemRepository) {
		recordPackageCoverageGap(releaseEvidence, NO_REPOSITORY_REASON)
		return
	}
	await readUpstreamEvidence(releaseEvidence, { ecosystem: "rubygems", packageName: gemName, ...gemRepository })
}
