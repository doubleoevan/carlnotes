// build the release evidence of a Maven package from Maven Central and the package's GitHub repository
import { toPackagePageUrl } from "@carlnotes/contracts/inspectionPackageChanges"
import type { MavenPom } from "@carlnotes/contracts/sourceReaderManifests"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { createGitHubRepositoryReader } from "./githubRepositoryReader"
import type { MavenCentralReader } from "./mavenCentralReader"
import { type MavenCoordinate, toMavenPackageName } from "./mavenRegistry"
import { readMavenSourceRepository } from "./mavenSourceRepository"
import { compareMavenVersions, isExactMavenVersion, listFlavorReleases } from "./mavenVersions"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { createUpstreamEvidenceReader, recordPackageCoverageGap } from "./packageUpstreamEvidence"

// Maven Central serves the time and the Java requirement of each release separately. only the newest releases are read
const MAX_RELEASES_READ = 40
const MAX_CONCURRENT_READS = 6

/**
 * Reads a package's releases after the installed version, or returns why Maven Central says nothing about them.
 */
export type MavenEvidenceReader = (
	installedCoordinate: MavenCoordinate,
) => Promise<{ releaseEvidence: PackageReleaseEvidence } | { packageCoverageReason: string }>

type MavenEvidenceReaderOptions = {
	mavenCentralReader: MavenCentralReader
	repositoryReader?: ReturnType<typeof createGitHubRepositoryReader>
	asOf?: Date
	shouldIncludeReleaseFacts?: boolean
}

// the package that one call reads and the evidence that the call fills
type PackageRead = {
	installedCoordinate: MavenCoordinate
	mavenCentralReader: MavenCentralReader
	releaseEvidence: PackageReleaseEvidence
	asOf: Date
}

// the newest release whose POM could be read
type LatestRelease = { releaseVersion: string; mavenPom: MavenPom }

/**
 * Creates the reader of a Maven package's releases as of the time of the Inspection.
 */
export function createMavenEvidenceReader({
	mavenCentralReader,
	repositoryReader = createGitHubRepositoryReader(),
	asOf = new Date(),
	shouldIncludeReleaseFacts = true,
}: MavenEvidenceReaderOptions): MavenEvidenceReader {
	const readUpstreamEvidence = createUpstreamEvidenceReader(repositoryReader, asOf)
	return async (installedCoordinate) => {
		const versionsRead = await mavenCentralReader.readVersions(installedCoordinate)
		if ("packageCoverageReason" in versionsRead) {
			return versionsRead
		}

		// start with every listed version and nothing that needs the release's own files
		const packageName = toMavenPackageName(installedCoordinate)
		const listedVersions = versionsRead.mavenDocument.filter(isExactMavenVersion).sort(compareMavenVersions)
		const releaseEvidence: PackageReleaseEvidence = {
			ecosystem: "maven",
			latestStablePackageVersion: listedVersions.at(-1) ?? "",
			packageMetadataByVersion: Object.fromEntries(listedVersions.map((listedVersion) => [listedVersion, {}])),
			publishedAtByPackageVersion: {},
			url: toPackagePageUrl("maven", packageName),
			changes: [],
			archived: false,
		}

		// the newest POM names the artifact that took over, or else the source repository
		const packageRead: PackageRead = { installedCoordinate, mavenCentralReader, releaseEvidence, asOf }
		const latestRelease = await readLatestRelease(packageRead, listedVersions)
		if (latestRelease && !addRelocation(packageRead, latestRelease)) {
			const { mavenPom, releaseVersion } = latestRelease
			const { repositoryUrl } = await readMavenSourceRepository({ mavenCentralReader, mavenPom, releaseVersion })
			await addSourceEvidence({ packageRead, repositoryUrl, readUpstreamEvidence })
		}

		// add the time and the Java requirement of each release that a finding can name
		if (shouldIncludeReleaseFacts) {
			await addReleaseFacts(packageRead)
		}
		return { releaseEvidence }
	}
}

// find the latest release of the installed flavor that Maven Central had at the time of the Inspection, and read the
// newest POM that a request may ask for
async function readLatestRelease(
	packageRead: PackageRead,
	listedVersions: string[],
): Promise<LatestRelease | undefined> {
	const { installedCoordinate, mavenCentralReader, releaseEvidence, asOf } = packageRead
	const releaseVersions = listFlavorReleases(listedVersions, installedCoordinate.version)

	// go from the newest release to older ones until a POM can be read
	let latestVersion: string | undefined
	for (const releaseVersion of releaseVersions.reverse().slice(0, MAX_RELEASES_READ)) {
		const releaseRead = await mavenCentralReader.readRelease({ ...installedCoordinate, version: releaseVersion })
		const mavenRelease = "mavenDocument" in releaseRead ? releaseRead.mavenDocument : undefined
		// a retry can see a release that is newer than the original Inspection
		if (Date.parse(mavenRelease?.publishedAt ?? "") > asOf.getTime()) {
			continue
		}

		// the newest release stays the latest one even if its POM cannot be read
		latestVersion ??= releaseVersion
		releaseEvidence.latestStablePackageVersion = latestVersion
		if (mavenRelease) {
			releaseEvidence.packageDocumentationUrl = mavenRelease.documentationUrl
			addPublishTime(releaseEvidence, { releaseVersion, publishedAt: mavenRelease.publishedAt })
			return { releaseVersion, mavenPom: mavenRelease.mavenPom }
		}

		// say why the newer release adds nothing
		if ("packageCoverageReason" in releaseRead) {
			recordReleaseGap(releaseEvidence, releaseRead.packageCoverageReason)
		}
	}
	return undefined
}

// a response with no time leaves the time unknown, and a release with no known time is never recommended
function addPublishTime(
	{ publishedAtByPackageVersion }: PackageReleaseEvidence,
	{ releaseVersion, publishedAt }: { releaseVersion: string; publishedAt?: string },
): void {
	if (publishedAt) {
		publishedAtByPackageVersion[releaseVersion] = publishedAt
	}
}

type AddSourceEvidenceOptions = {
	packageRead: PackageRead
	repositoryUrl?: string
	readUpstreamEvidence: ReturnType<typeof createUpstreamEvidenceReader>
}

async function addSourceEvidence({
	packageRead,
	repositoryUrl,
	readUpstreamEvidence,
}: AddSourceEvidenceOptions): Promise<void> {
	const { installedCoordinate, releaseEvidence } = packageRead
	if (!repositoryUrl) {
		recordPackageCoverageGap(releaseEvidence, "The package’s POM lists no source repository.")
		return
	}
	await readUpstreamEvidence(releaseEvidence, {
		ecosystem: "maven",
		packageName: toMavenPackageName(installedCoordinate),
		repositoryUrl,
		earliestInstalledVersion: installedCoordinate.version,
		readReleaseTag: (releaseVersion) => readReleaseTag(packageRead, releaseVersion),
	})
}

// an author who moves a package publishes a last POM that names the new artifact. returns whether this POM does
function addRelocation(
	{ installedCoordinate, releaseEvidence }: PackageRead,
	{ releaseVersion, mavenPom: { relocation } }: LatestRelease,
): boolean {
	const { groupId = installedCoordinate.groupId, artifactId = installedCoordinate.artifactId } = relocation ?? {}
	const successorName = toMavenPackageName({ groupId, artifactId })
	if (!relocation || successorName === toMavenPackageName(installedCoordinate)) {
		return false
	}

	// mark every version, so that no last POM of the old artifact counts as an upgrade. a relocation that names no
	// version keeps the version of its own POM
	for (const versionMetadata of Object.values(releaseEvidence.packageMetadataByVersion)) {
		versionMetadata.deprecated = `Maven Central lists ${successorName} as the new name of this package`
		versionMetadata.replacementPackageName = successorName
		versionMetadata.replacementPackageVersion = relocation.version ?? releaseVersion
	}
	releaseEvidence.packageReplacementReviewUrl = `${releaseEvidence.url}/${releaseVersion}`
	return true
}

async function readReleaseTag(packageRead: PackageRead, releaseVersion: string): Promise<string | undefined> {
	// a release that cannot be read names no tag
	const { installedCoordinate, mavenCentralReader } = packageRead
	const releaseRead = await mavenCentralReader.readRelease({ ...installedCoordinate, version: releaseVersion })
	if ("packageCoverageReason" in releaseRead) {
		return undefined
	}

	// take the tag from the release's POM or from a parent of the same release
	const { mavenPom } = releaseRead.mavenDocument
	return (await readMavenSourceRepository({ mavenCentralReader, mavenPom, releaseVersion })).tagName
}

// a release needs its time and its Java requirement before Tech Stack can recommend it
async function addReleaseFacts(packageRead: PackageRead): Promise<void> {
	const { installedCoordinate, releaseEvidence } = packageRead
	const { latestStablePackageVersion, packageMetadataByVersion } = releaseEvidence

	// every release after the installed version that has notes, and the latest one
	const notedVersions = releaseEvidence.changes
		.map(({ version }) => version)
		.filter((releaseVersion) => compareMavenVersions(releaseVersion, installedCoordinate.version) > 0)
	const releaseVersions = [...new Set([...notedVersions, latestStablePackageVersion])]
		.sort(compareMavenVersions)
		.slice(-MAX_RELEASES_READ)

	// the review of a package that moved names the time of the installed version
	const isRelocated = !!packageMetadataByVersion[installedCoordinate.version]?.replacementPackageName
	const factVersions = isRelocated ? [...releaseVersions, installedCoordinate.version] : releaseVersions
	await runWithConcurrency([...new Set(factVersions)], MAX_CONCURRENT_READS, (releaseVersion) =>
		addReleaseFact(packageRead, releaseVersion),
	)
}

async function addReleaseFact(packageRead: PackageRead, releaseVersion: string): Promise<void> {
	// read the time from the response that has the POM
	const { installedCoordinate, mavenCentralReader, releaseEvidence } = packageRead
	const releaseCoordinate = { ...installedCoordinate, version: releaseVersion }
	const releaseRead = await mavenCentralReader.readRelease(releaseCoordinate)
	if ("packageCoverageReason" in releaseRead) {
		recordReleaseGap(releaseEvidence, releaseRead.packageCoverageReason)
		return
	}

	addPublishTime(releaseEvidence, { releaseVersion, publishedAt: releaseRead.mavenDocument.publishedAt })

	// an artifact with no module file has no known Java requirement, which is no gap
	const javaRead = await mavenCentralReader.readJavaRequirement(releaseCoordinate)
	if ("packageCoverageReason" in javaRead) {
		recordReleaseGap(releaseEvidence, javaRead.packageCoverageReason)
	} else if (javaRead.mavenDocument) {
		releaseEvidence.packageMetadataByVersion[releaseVersion] = {
			...releaseEvidence.packageMetadataByVersion[releaseVersion],
			engines: { java: javaRead.mavenDocument },
		}
	}
}

// the releases of one package often miss the same thing
function recordReleaseGap(releaseEvidence: PackageReleaseEvidence, packageCoverageReason: string): void {
	if (!releaseEvidence.packageCoverageReasons?.includes(packageCoverageReason)) {
		recordPackageCoverageGap(releaseEvidence, packageCoverageReason)
	}
}
