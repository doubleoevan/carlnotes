// build the release evidence of a NuGet package from nuget.org and the package's GitHub repository
import { toPackagePageUrl } from "@carlnotes/contracts/inspectionPackageChanges"
import { createGitHubRepositoryReader } from "./githubRepositoryReader"
import { isNugetPackageName } from "./nugetLock"
import {
	clearNugetReleaseLists,
	type NugetDeprecation,
	type NugetRelease,
	readNugetReleases,
	readNugetSpecification,
} from "./nugetRegistry"
import { findNugetSource, listNoteLines, removeEarlierLines, toVersionNotes } from "./nugetReleaseNotes"
import type { NugetSpecification } from "./nugetSpecification"
import {
	compareNugetVersions,
	isStableNugetVersion,
	toLowestNugetVersion,
	toNormalizedNugetVersion,
} from "./nugetVersions"
import type { PackageChangeRead } from "./packageChangeFinder"
import { isRegistryOutage, isRequestLimit, PackageRegistryError } from "./packageRegistryFetch"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { createUpstreamEvidenceReader, recordPackageCoverageGap } from "./packageUpstreamEvidence"
import { createPublicPackageRecord } from "./publicPackageRecord"
import type { PackageRegistry } from "./registryPackageChanges"
import type { RepositoryReader } from "./repositoryReader"

// a .NET repository can declare hundreds of packages
const MAX_PUBLIC_PACKAGES = 512
// NuGet's list has no hash of a release, so the record keeps one mark for each version that the list has
const LISTED_VERSION_MARK = "listed"

// how many packages in a row nuget.org can limit before an Inspection stops asking
const MAX_LIMITED_PACKAGES = 3

// how many releases have the notes of their own metadata read
const MAX_NOTED_RELEASES = 12

// the reasons for missing evidence
const UNREAD_PAGES_REASON = "NuGet lists more releases of this package than Carl reads, so he read the newest ones."
const UNREAD_SPECIFICATION_REASON = "Couldn’t read what a release says about itself on NuGet."
const NO_REPOSITORY_REASON = "The package lists no source repository on NuGet."

/**
 * The packages that nuget.org returned during a public repository's read, by their lower-case names.
 */
const publicNugetPackages = createPublicPackageRecord(MAX_PUBLIC_PACKAGES)

/**
 * Reads a package's releases from the lowest installed version up. A replacement has no installed version.
 */
export type NugetEvidenceReader = (packageName: string, installedVersions: string[]) => Promise<PackageReleaseEvidence>

type CreateNugetEvidenceReaderOptions = {
	// the inspected repository is public, so each version that nuget.org returns is recorded as public
	isPublicRepository: boolean
	asOf?: Date
	repositoryReader?: RepositoryReader
	signal?: AbortSignal
}

// the package that one call reads and the evidence that the call fills
type PackageRead = {
	packageName: string
	earliestInstalledVersion?: string
	releaseEvidence: PackageReleaseEvidence
	// what each release says about itself, once a step asked for it. the repository and the notes come from one read
	specificationReads: Map<string, Promise<NugetSpecification | undefined>>
	signal?: AbortSignal
}

/**
 * Creates the reader of a package's releases as of the time of the Inspection.
 */
export function createNugetEvidenceReader({
	isPublicRepository,
	asOf = new Date(),
	repositoryReader = createGitHubRepositoryReader(),
	signal,
}: CreateNugetEvidenceReaderOptions): NugetEvidenceReader {
	const readUpstreamEvidence = createUpstreamEvidenceReader(repositoryReader, asOf)
	return async (packageName, installedVersions) => {
		// only a public repository's read records the versions as public
		const { nugetReleases, hasUnreadPages } = await readNugetReleases({ packageName, installedVersions, signal })
		if (isPublicRepository) {
			recordPublicVersions(packageName, nugetReleases)
		}

		// start with what the list says
		const releaseEvidence = toReleaseEvidence({ packageName, installedVersions, nugetReleases, asOf })
		if (hasUnreadPages) {
			recordPackageCoverageGap(releaseEvidence, UNREAD_PAGES_REASON)
		}

		// add the notes of the repository and those of the releases themselves
		const [earliestInstalledVersion] = installedVersions.toSorted(compareNugetVersions)
		const packageRead: PackageRead = {
			packageName,
			earliestInstalledVersion,
			releaseEvidence,
			specificationReads: new Map(),
			signal,
		}
		await addReleaseNotes(packageRead, readUpstreamEvidence)

		// a requested Stop ends the read
		signal?.throwIfAborted()
		return releaseEvidence
	}
}

/**
 * Returns nuget.org as the registry that package changes are read from.
 */
export function createNugetRegistry(
	{ isPrivate, asOf, loadNugetEvidence }: PackageChangeRead,
	signal?: AbortSignal,
): PackageRegistry {
	const readEvidence = loadNugetEvidence ?? createNugetEvidenceReader({ isPublicRepository: !isPrivate, asOf, signal })
	return {
		ecosystem: "nuget",
		versionLabel: "package version",
		replacementLabel: "replacement package",
		isPublicVersion: ({ packageName, installedPackageVersion }) =>
			publicNugetPackages.hasVersion({
				packageName: packageName.toLowerCase(),
				packageVersion: toNormalizedNugetVersion(installedPackageVersion),
				lockedHash: LISTED_VERSION_MARK,
			}),
		isPublicName: (packageName) => publicNugetPackages.hasName(packageName.toLowerCase()),
		readEvidence: countLimitedPackages(readEvidence),
	}
}

/**
 * Forgets the release lists and the public packages of earlier Inspections.
 */
export function clearNugetRegistryReads(): void {
	clearNugetReleaseLists()
	publicNugetPackages.clearRecord()
}

// a limited request fails only its own package. after several limited packages in a row the original error ends the
// lookups
function countLimitedPackages(readEvidence: NugetEvidenceReader): NugetEvidenceReader {
	let limitedPackageCount = 0
	return async (packageName, installedVersions) => {
		// anything but a limited request starts the count again
		try {
			const releaseEvidence = await readEvidence(packageName, installedVersions)
			limitedPackageCount = 0
			return releaseEvidence
		} catch (readError) {
			// an error with nuget.org's own status costs only its package
			limitedPackageCount = isRequestLimit(readError) ? limitedPackageCount + 1 : 0
			const canContinueLookups = limitedPackageCount > 0 && limitedPackageCount < MAX_LIMITED_PACKAGES
			throw canContinueLookups ? new PackageRegistryError(429) : readError
		}
	}
}

function recordPublicVersions(packageName: string, nugetReleases: NugetRelease[]): void {
	const markedVersions = nugetReleases.map(({ packageVersion }): [string, string] => [
		toNormalizedNugetVersion(packageVersion),
		LISTED_VERSION_MARK,
	])
	publicNugetPackages.recordVersions(packageName.toLowerCase(), new Map(markedVersions))
}

// read what a release says about itself. a release that can't be read leaves a gap, and an outage fails the package
function readSpecification(
	{ packageName, releaseEvidence, specificationReads, signal }: PackageRead,
	packageVersion: string,
): Promise<NugetSpecification | undefined> {
	return specificationReads.getOrInsertComputed(packageVersion, () =>
		readNugetSpecification({ packageName, packageVersion, signal }).catch((readError: unknown) => {
			signal?.throwIfAborted()
			if (isRegistryOutage(readError)) {
				throw readError
			}

			// one reason stands for every release
			if (!releaseEvidence.packageCoverageReasons?.includes(UNREAD_SPECIFICATION_REASON)) {
				recordPackageCoverageGap(releaseEvidence, UNREAD_SPECIFICATION_REASON)
			}
			return undefined
		}),
	)
}

type ToReleaseEvidenceOptions = {
	packageName: string
	installedVersions: string[]
	nugetReleases: NugetRelease[]
	asOf: Date
}

// build the evidence that the list alone gives
function toReleaseEvidence({
	packageName,
	installedVersions,
	nugetReleases,
	asOf,
}: ToReleaseEvidenceOptions): PackageReleaseEvidence {
	// a release before every installed version has nothing to compare
	const laterReleases = nugetReleases.filter(
		({ packageVersion }) =>
			!installedVersions.length ||
			installedVersions.some((installedVersion) => compareNugetVersions(packageVersion, installedVersion) >= 0),
	)

	// an unlisted release counts only if the repository has it
	const listedReleases = laterReleases.filter(({ publishedAt = "" }) => Date.parse(publishedAt) <= asOf.getTime())
	const installedReleases = laterReleases.filter(({ packageVersion }) =>
		installedVersions.some((installedVersion) => compareNugetVersions(packageVersion, installedVersion) === 0),
	)
	const knownReleases = [...new Set([...listedReleases, ...installedReleases])]
	const stableVersions = listedReleases
		.map(({ packageVersion }) => packageVersion)
		.filter(isStableNugetVersion)
		.sort(compareNugetVersions)
	return {
		ecosystem: "nuget",
		latestStablePackageVersion: stableVersions.at(-1) ?? "",
		packageMetadataByVersion: Object.fromEntries(
			knownReleases.map((nugetRelease) => [nugetRelease.packageVersion, toVersionMetadata(packageName, nugetRelease)]),
		),
		publishedAtByPackageVersion: Object.fromEntries(
			knownReleases.flatMap(({ packageVersion, publishedAt }) => (publishedAt ? [[packageVersion, publishedAt]] : [])),
		),
		url: toPackagePageUrl("nuget", packageName),
		changes: [],
		archived: false,
	}
}

// what nuget.org says about one version
function toVersionMetadata(
	packageName: string,
	{ dependencyGroups, deprecation: nugetDeprecation }: NugetRelease,
): PackageReleaseEvidence["packageMetadataByVersion"][string] {
	// an author can name a later version of the package itself
	const { packageName: alternateName = "" } = nugetDeprecation?.alternatePackage ?? {}
	const isOtherPackage = isNugetPackageName(alternateName) && alternateName.toLowerCase() !== packageName.toLowerCase()
	return {
		...(dependencyGroups.length ? { engines: { dotnet: dependencyGroups } } : {}),
		...(nugetDeprecation ? { deprecated: toDeprecationText(nugetDeprecation, isOtherPackage) } : {}),
		...(isOtherPackage ? { replacementPackageName: alternateName } : {}),
	}
}

// name the cause and what takes the place of the release. the author's own message can say anything, so it never reaches
// a report or a prompt
function toDeprecationText(
	{ reasons: deprecationReasons, alternatePackage }: NugetDeprecation,
	isOtherPackage: boolean,
): string {
	const maintenanceCause = deprecationReasons.includes("Legacy") ? " because it is no longer maintained" : ""
	const deprecationCause = deprecationReasons.includes("CriticalBugs") ? " because of critical bugs" : maintenanceCause

	// the author can name another package or a later version of the same one
	const laterVersion = toLowestNugetVersion(alternatePackage?.versionRange ?? "")
	const laterVersionLabel = laterVersion ? `${laterVersion} or a later version` : undefined
	const alternateLabel = isOtherPackage ? alternatePackage?.packageName : alternatePackage && laterVersionLabel
	const alternateText = alternateLabel ? ` and names ${alternateLabel} instead` : ""
	return `NuGet marks this version as deprecated${deprecationCause}${alternateText}`
}

async function addReleaseNotes(
	packageRead: PackageRead,
	readUpstreamEvidence: ReturnType<typeof createUpstreamEvidenceReader>,
): Promise<void> {
	// the latest release names the repository
	const { packageName, earliestInstalledVersion, releaseEvidence, specificationReads } = packageRead
	const { latestStablePackageVersion } = releaseEvidence
	const latestMetadata = releaseEvidence.packageMetadataByVersion[latestStablePackageVersion]
	const latestSpecification = latestMetadata && (await readSpecification(packageRead, latestStablePackageVersion))
	if (!latestSpecification) {
		return
	}

	// read the notes at the commit that the release was built from
	const nugetSource = findNugetSource(latestSpecification)
	if (nugetSource) {
		latestMetadata.gitHead = latestSpecification.commit
		await readUpstreamEvidence(releaseEvidence, {
			ecosystem: "nuget",
			packageName,
			...nugetSource,
			earliestInstalledVersion,
			readReleaseCommit: async (releaseVersion) => (await readSpecification(packageRead, releaseVersion))?.commit,
		})

		// readUpstreamEvidence records every failure as a gap. wait for the reads again, so an outage of nuget.org still
		// throws its error
		await Promise.all(specificationReads.values())
	} else {
		recordPackageCoverageGap(releaseEvidence, NO_REPOSITORY_REASON)
	}

	// most packages only link their notes, and then their earlier releases do too
	if (toVersionNotes(latestSpecification.releaseNotes ?? "", latestStablePackageVersion)) {
		await addPackageNotes(packageRead)
	}
}

// add the notes that a release has in its own metadata, for each version that the repository has no notes of
async function addPackageNotes(packageRead: PackageRead): Promise<void> {
	// a package that takes another one's place needs no notes
	const { earliestInstalledVersion, releaseEvidence } = packageRead
	const { packageMetadataByVersion, publishedAtByPackageVersion, changes: releaseChanges } = releaseEvidence
	if (!earliestInstalledVersion) {
		return
	}

	// take the newest versions that have no notes
	const notedVersions = new Set(releaseChanges.map((releaseChange) => releaseChange.version))
	const versionsWithoutNotes = Object.keys(packageMetadataByVersion)
		.filter(
			(packageVersion) =>
				isStableNugetVersion(packageVersion) &&
				compareNugetVersions(packageVersion, earliestInstalledVersion) > 0 &&
				!notedVersions.has(packageVersion),
		)
		.sort(compareNugetVersions)
		.slice(-MAX_NOTED_RELEASES)

	// many packages keep old notes in a new version, so only the lines that no earlier version has are about the version
	const readPackageNotes = async (packageVersion: string): Promise<string> =>
		(await readSpecification(packageRead, packageVersion))?.releaseNotes ?? ""
	const earlierLines = new Set(listNoteLines(await readPackageNotes(earliestInstalledVersion)))

	// the page of a version on nuget.org shows the same notes
	for (const versionWithoutNotes of versionsWithoutNotes) {
		const releaseNotes = await readPackageNotes(versionWithoutNotes)
		const versionNotes = toVersionNotes(removeEarlierLines(releaseNotes, earlierLines), versionWithoutNotes)
		for (const noteLine of listNoteLines(releaseNotes)) {
			earlierLines.add(noteLine)
		}
		if (versionNotes) {
			releaseChanges.push({
				version: versionWithoutNotes,
				publishedAt: publishedAtByPackageVersion[versionWithoutNotes],
				text: versionNotes.slice(0, 12000),
				url: `${releaseEvidence.url}/${versionWithoutNotes}#releasenotes-body-tab`,
			})
		}
	}
	releaseChanges.sort((firstChange, secondChange) => compareNugetVersions(firstChange.version, secondChange.version))
}
