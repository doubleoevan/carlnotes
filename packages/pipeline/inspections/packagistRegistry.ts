// read a package's public releases from Packagist and build the package's release evidence

import { toPackagePageUrl } from "@carlnotes/contracts/inspectionPackageChanges"
import { z } from "zod"
import { isComposerPackageName } from "./composerLock"
import { compareComposerVersions, isStableComposerVersion } from "./composerVersions"
import { createGitHubRepositoryReader } from "./githubRepositoryReader"
import type { PackageChangeRead } from "./packageChangeFinder"
import { REGISTRY_CLIENT_HEADERS, type RegistryDocumentCache, readRegistryDocument } from "./packageRegistryFetch"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { createUpstreamEvidenceReader } from "./packageUpstreamEvidence"
import { createPublicPackageRecord } from "./publicPackageRecord"
import type { PackageRegistry } from "./registryPackageChanges"
import { createRegistryRequestPace } from "./registryRequestPace"
import type { RepositoryReader } from "./repositoryReader"

// where Packagist lists a package's tagged releases. the largest public list has 1.7 MB
const PACKAGE_METADATA_URL_PREFIX = "https://repo.packagist.org/p2/"
const MAX_METADATA_BYTES = 6_000_000

// Packagist allows ten requests at once. a request ends after twelve seconds, so one start in 1.2 seconds leaves at
// most ten of them open
const packagistPace = createRegistryRequestPace({ key: "rate-limit:packagist-requests", slotMs: 1200 })

// what each release of an abandoned package shows as its deprecation message
const ABANDONED_PACKAGE_MESSAGE = "Package marked as abandoned on Packagist"

// a list in the short form names a field again only if the field changed, and marks a field that went away
const SHORT_LIST_FORM = "composer/2.0"
const REMOVED_FIELD_MARK = "__unset"

// the PHP versions that a release allows: numbers, operators and the names of the stabilities. the text can reach a Fix
// Prompt, so no other word is accepted
const PHP_CONSTRAINT_PATTERN = /^(?:[\dvx.,|*^~<>=!@\s-]|dev|alpha|beta|rc|stable)+$/i
const MAX_PHP_CONSTRAINT_LENGTH = 200

// the fields of a release that the evidence reads. an entry of the short form has only the fields that changed
const packageOriginSchema = z
	.object({ url: z.string().nullish(), reference: z.string().nullish() })
	.optional()
	.catch(undefined)
const releaseEntrySchema = z.object({
	version: z.string(),
	// when Packagist listed the release. an older release has only the time of its commit
	"published-time": z.string().optional(),
	time: z.string().optional(),
	// keep the PHP requirement alone. a list can have thousands of releases, and each one would read the table again
	require: z.record(z.string(), z.unknown()).catch({}).transform(findPhpConstraint).optional(),
	source: packageOriginSchema,
	dist: packageOriginSchema,
	// true, or the name of the package that takes this one's place
	abandoned: z.union([z.boolean(), z.string()]).optional(),
})
const packageMetadataSchema = z.object({
	minified: z.string().optional(),
	packages: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
})

type ReleaseFields = z.infer<typeof releaseEntrySchema>
type PackagistRelease = {
	packageVersion: string
	publishedAt: string
	allowedPhpVersions?: string
	sourceCommit?: string
	repositoryUrl?: string
	isPackageAbandoned: boolean
	replacementPackageName?: string
}

// the releases of the packages that Packagist returned last
const releasesByDocumentUrl: RegistryDocumentCache<PackagistRelease[]> = new Map()

/**
 * The packages that Packagist returned during a public repository's read, each version with the commit of its source.
 */
export const publicComposerPackages = createPublicPackageRecord()

/**
 * Reads a package's releases.
 */
export type PackagistEvidenceReader = (packageName: string) => Promise<PackageReleaseEvidence>

type CreatePackagistEvidenceReaderOptions = {
	// the inspected repository is public, so each version that Packagist returns is recorded as public
	isPublicRepository: boolean
	asOf?: Date
	repositoryReader?: RepositoryReader
	signal?: AbortSignal
}

/**
 * Creates the reader of a package's releases as of the time of the Inspection.
 */
export function createPackagistEvidenceReader({
	isPublicRepository,
	asOf = new Date(),
	repositoryReader = createGitHubRepositoryReader(),
	signal,
}: CreatePackagistEvidenceReaderOptions): PackagistEvidenceReader {
	const readUpstreamEvidence = createUpstreamEvidenceReader(repositoryReader, asOf)
	return async (packageName) => {
		// read the package's public releases. only a public repository's read records them as public
		const packagistReleases = await readPackagistReleases(packageName, signal)
		if (isPublicRepository) {
			const packageVersions = packagistReleases.map(({ packageVersion, sourceCommit = "" }): [string, string] => [
				packageVersion,
				sourceCommit,
			])
			publicComposerPackages.recordVersions(packageName, new Map(packageVersions))
		}
		const releasesAtInspection = packagistReleases.filter(
			({ publishedAt }) => Date.parse(publishedAt) <= asOf.getTime(),
		)
		const releaseEvidence = toReleaseEvidence(packageName, releasesAtInspection)

		// add the notes from the repository that the latest release was published from
		const latestRelease =
			releasesAtInspection.find(
				({ packageVersion }) => packageVersion === releaseEvidence.latestStablePackageVersion,
			) ?? releasesAtInspection[0]
		if (latestRelease?.repositoryUrl) {
			const { repositoryUrl } = latestRelease
			await readUpstreamEvidence(releaseEvidence, { ecosystem: "composer", packageName, repositoryUrl })
		}

		// a requested Stop ends the read
		signal?.throwIfAborted()
		return releaseEvidence
	}
}

/**
 * Returns Packagist as the registry that package changes are read from.
 */
export function createPackagistRegistry(
	{ isPrivate, asOf, loadPackagistEvidence }: PackageChangeRead,
	signal?: AbortSignal,
): PackageRegistry {
	return {
		ecosystem: "composer",
		versionLabel: "package version",
		replacementLabel: "replacement package",
		isPublicVersion: ({ packageName, installedPackageVersion: packageVersion, lockCommit: lockedHash = "" }) =>
			publicComposerPackages.hasVersion({ packageName, packageVersion, lockedHash }),
		isPublicName: publicComposerPackages.hasName,
		readEvidence:
			loadPackagistEvidence ?? createPackagistEvidenceReader({ isPublicRepository: !isPrivate, asOf, signal }),
	}
}

/**
 * Forgets the releases, the commits of public versions and the pace of the requests.
 */
export function clearPackagistRegistryReads(): void {
	releasesByDocumentUrl.clear()
	publicComposerPackages.clearRecord()
	packagistPace.clearRequestPace()
}

// read a package's releases from Packagist
async function readPackagistReleases(packageName: string, signal?: AbortSignal): Promise<PackagistRelease[]> {
	// send nothing for a name that Packagist cannot list
	signal?.throwIfAborted()
	if (!isComposerPackageName(packageName)) {
		throw new Error("Invalid package name")
	}

	// name the client and send no credential. every request waits for its turn, a retry included
	return readRegistryDocument({
		documentUrl: `${PACKAGE_METADATA_URL_PREFIX}${packageName}.json`,
		requestHeaders: REGISTRY_CLIENT_HEADERS,
		parseDocument: (metadataText) => parsePackagistReleases(packageName, metadataText),
		maxBytes: MAX_METADATA_BYTES,
		documentCache: releasesByDocumentUrl,
		signal,
		waitForRequestTurn: packagistPace.waitForRequestTurn,
	}).finally(packagistPace.delayNextRequest)
}

function parsePackagistReleases(packageName: string, metadataText: string): PackagistRelease[] {
	const { minified: packagistListForm, packages: entriesByPackageName } = packageMetadataSchema.parse(
		JSON.parse(metadataText),
	)
	const releaseEntries = z.array(z.record(z.string(), z.unknown())).parse(entriesByPackageName[packageName])

	// complete each entry of the short form with the fields of the entry before it. a removed field reads as undefined
	let earlierReleaseFields: Partial<ReleaseFields> = {}
	return releaseEntries.flatMap((releaseEntry) => {
		const changedFields = Object.entries(releaseEntry).map(([fieldName, fieldValue]) => [
			fieldName,
			fieldValue === REMOVED_FIELD_MARK ? undefined : fieldValue,
		])
		const releaseFields = { ...earlierReleaseFields, ...releaseEntrySchema.parse(Object.fromEntries(changedFields)) }
		earlierReleaseFields = packagistListForm === SHORT_LIST_FORM ? releaseFields : {}
		return toPackagistRelease(releaseFields) ?? []
	})
}

// a package's requirement for PHP itself. Composer reads its name in any letter case
function findPhpConstraint(requiredPackages: Record<string, unknown>): string | undefined {
	const [, phpConstraint] =
		Object.entries(requiredPackages).find(([packageName]) => packageName.toLowerCase() === "php") ?? []
	return typeof phpConstraint === "string" ? phpConstraint : undefined
}

// a release whose version or PHP requirement has another form than Composer's is left out
function toPackagistRelease({
	version: packageVersion,
	require: allowedPhpVersions,
	source: packageSource,
	dist: packageDist,
	abandoned: abandonedMark,
	...releaseTimes
}: ReleaseFields): PackagistRelease | undefined {
	if (!isReleaseVersion(packageVersion) || (allowedPhpVersions !== undefined && !isPhpConstraint(allowedPhpVersions))) {
		return undefined
	}

	// read the mark, which names a package or is true
	const replacementPackageName = typeof abandonedMark === "string" ? abandonedMark.toLowerCase() : ""
	return {
		packageVersion,
		publishedAt: releaseTimes["published-time"] ?? releaseTimes.time ?? "",
		allowedPhpVersions,
		sourceCommit: packageSource?.reference ?? packageDist?.reference ?? undefined,
		repositoryUrl: packageSource?.url ?? undefined,
		isPackageAbandoned: !!abandonedMark,
		replacementPackageName: isComposerPackageName(replacementPackageName) ? replacementPackageName : undefined,
	}
}

// a version that Composer can order. a build part after a plus can hold any text, and Composer ignores it
function isReleaseVersion(packageVersion: string): boolean {
	return !packageVersion.includes("+") && compareComposerVersions(packageVersion, packageVersion) === 0
}

function isPhpConstraint(phpConstraint: string): boolean {
	return phpConstraint.length <= MAX_PHP_CONSTRAINT_LENGTH && PHP_CONSTRAINT_PATTERN.test(phpConstraint)
}

// build the evidence that Packagist alone gives
function toReleaseEvidence(packageName: string, packagistReleases: PackagistRelease[]): PackageReleaseEvidence {
	const stableVersions = packagistReleases
		.map(({ packageVersion }) => packageVersion)
		.filter((packageVersion) => isStableComposerVersion(packageVersion))
	return {
		ecosystem: "composer",
		latestStablePackageVersion: stableVersions.sort(compareComposerVersions).at(-1) ?? "",
		packageMetadataByVersion: Object.fromEntries(
			packagistReleases.map((packagistRelease) => [
				packagistRelease.packageVersion,
				toVersionMetadata(packagistRelease),
			]),
		),
		publishedAtByPackageVersion: Object.fromEntries(
			packagistReleases.map(({ packageVersion, publishedAt }) => [packageVersion, publishedAt]),
		),
		url: toPackagePageUrl("composer", packageName),
		changes: [],
		archived: false,
	}
}

// what Packagist says about one version. the mark of an abandoned package counts for each of its releases
function toVersionMetadata({
	allowedPhpVersions,
	sourceCommit,
	isPackageAbandoned,
	replacementPackageName,
}: PackagistRelease): PackageReleaseEvidence["packageMetadataByVersion"][string] {
	return {
		...(allowedPhpVersions ? { engines: { php: allowedPhpVersions } } : {}),
		...(sourceCommit ? { gitHead: sourceCommit } : {}),
		...(isPackageAbandoned ? { deprecated: ABANDONED_PACKAGE_MESSAGE } : {}),
		...(replacementPackageName ? { replacementPackageName } : {}),
	}
}
