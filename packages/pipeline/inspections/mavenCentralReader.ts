// read Maven Central for one Inspection. nothing about a private repository leaves without proof that it is public,
// and a registry that stays down is asked once
import {
	type MavenArtifact,
	type MavenCoordinate,
	type MavenRelease,
	readMavenRelease,
	readMavenVersions,
	readRequiredJavaRelease,
	toMavenPackageName,
} from "./mavenRegistry"
import { packageRegistryFailureReason, unconfirmedPackageReason } from "./packageCoverage"
import { isRegistryOutage, PackageRegistryError } from "./packageRegistryFetch"
import { setNewestEntry } from "./setNewestEntry"

// how many packages one worker process remembers as public, each with the versions that Maven Central returned
const MAX_PUBLIC_PACKAGES = 512

// how many packages in a row Maven Central can limit before an Inspection stops asking
const MAX_LIMITED_PACKAGES = 3

const GOOGLE_PACKAGE_REASON =
	"Carl skipped this package because it’s published on Google’s Maven repository, which Tech Stack doesn’t read."

// what a read returned, or why a report says nothing about it
export type MavenCentralRead<Document> = { mavenDocument: Document } | { packageCoverageReason: string }

export type MavenCentralReader = {
	readVersions: (mavenCoordinate: MavenCoordinate) => Promise<MavenCentralRead<string[]>>
	readRelease: (mavenCoordinate: MavenCoordinate) => Promise<MavenCentralRead<MavenRelease>>
	readJavaRequirement: (mavenCoordinate: MavenCoordinate) => Promise<MavenCentralRead<number | undefined>>
}

function throwIfMissingVersionList(error: unknown, shouldThrow: boolean) {
	if (shouldThrow && error instanceof PackageRegistryError && error.status === 404) {
		throw error
	}
}

type MavenCentralReaderOptions = {
	isRepositoryPublic: boolean
	signal?: AbortSignal
	shouldThrowIfVersionListMissing?: boolean
}

/**
 * Creates the one reader of Maven Central that every step of an Inspection shares.
 */
export function createMavenCentralReader({
	isRepositoryPublic,
	signal,
	shouldThrowIfVersionListMissing = false,
}: MavenCentralReaderOptions): MavenCentralReader {
	// why the Inspection asks nothing more, and the packages that Maven Central limited since its last response
	let registryStopReason: string | undefined
	const limitedPackageNames = new Set<string>()

	async function readMavenCentral<Document>(
		mavenCoordinate: MavenCoordinate,
		readDocument: () => Promise<Document>,
		isVersionList = false,
	): Promise<MavenCentralRead<Document>> {
		// send nothing for a coordinate that fails a check or after the registry stopped responding
		signal?.throwIfAborted()
		const skipReason = findSkipReason({ mavenCoordinate, isRepositoryPublic }) ?? registryStopReason
		if (skipReason) {
			return { packageCoverageReason: skipReason }
		}

		// a response ends a run of limited packages
		try {
			const mavenDocument = await readDocument()
			limitedPackageNames.clear()
			return { mavenDocument }
		} catch (error) {
			signal?.throwIfAborted()
			// Let an explicit public package lookup distinguish a missing coordinate.
			throwIfMissingVersionList(error, isVersionList && shouldThrowIfVersionListMissing)
			const packageCoverageReason = packageRegistryFailureReason(error, "maven")

			// one limited package says nothing about the registry. several in a row do
			const isLimited = error instanceof PackageRegistryError && error.status === 429
			if (isLimited) {
				limitedPackageNames.add(toMavenPackageName(mavenCoordinate))
			}

			// every later read takes the reason of an outage
			if (isRegistryOutage(error) || limitedPackageNames.size >= MAX_LIMITED_PACKAGES) {
				registryStopReason = packageCoverageReason
			}
			return { packageCoverageReason }
		}
	}

	// a private repository's read proves nothing. it asks only for what is proven already
	const rememberIfPublic = (mavenArtifact: MavenArtifact, provenVersions: string[]): void => {
		if (isRepositoryPublic) {
			rememberPublicVersions(mavenArtifact, provenVersions)
		}
	}

	// a list proves each of its versions, and a POM proves its own
	return {
		readVersions: (mavenCoordinate) =>
			readMavenCentral(
				mavenCoordinate,
				async () => {
					const listedVersions = await readMavenVersions(mavenCoordinate, signal)
					rememberIfPublic(mavenCoordinate, listedVersions)
					return listedVersions
				},
				true,
			),
		readRelease: (mavenCoordinate) =>
			readMavenCentral(mavenCoordinate, async () => {
				const mavenRelease = await readMavenRelease(mavenCoordinate, signal)
				rememberIfPublic(mavenCoordinate, [mavenCoordinate.version])
				return mavenRelease
			}),
		readJavaRequirement: (mavenCoordinate) =>
			readMavenCentral(mavenCoordinate, () => readRequiredJavaRelease(mavenCoordinate, signal)),
	}
}

type FindSkipReasonOptions = { mavenCoordinate: MavenCoordinate; isRepositoryPublic: boolean }

function findSkipReason({ mavenCoordinate, isRepositoryPublic }: FindSkipReasonOptions): string | undefined {
	// Google publishes the Android libraries on its own repository
	if (/^(?:androidx|com\.google\.android)\./.test(mavenCoordinate.groupId)) {
		return GOOGLE_PACKAGE_REASON
	}
	return isRepositoryPublic || isPublicMavenVersion(mavenCoordinate)
		? undefined
		: unconfirmedPackageReason("maven", "package version")
}

// the versions that Maven Central returned for each package during a public repository's Inspection
const publicVersions = new Map<string, Set<string>>()

function isPublicMavenVersion(mavenCoordinate: MavenCoordinate): boolean {
	return !!publicVersions.get(toMavenPackageName(mavenCoordinate))?.has(mavenCoordinate.version)
}

function rememberPublicVersions(mavenArtifact: MavenArtifact, provenVersions: string[]): void {
	// add the versions to those of an earlier read
	const packageName = toMavenPackageName(mavenArtifact)
	const packageVersions = publicVersions.get(packageName) ?? new Set()
	for (const provenVersion of provenVersions) {
		packageVersions.add(provenVersion)
	}
	setNewestEntry({
		entries: publicVersions,
		maxEntries: MAX_PUBLIC_PACKAGES,
		key: packageName,
		value: packageVersions,
	})
}

/**
 * Forgets every package that an earlier Inspection proved public.
 */
export function clearPublicMavenVersions(): void {
	publicVersions.clear()
}
