// read the newest major versions of widely used packages from every registry
import { type SkillRegistry, skillRegistryIds } from "@carlnotes/contracts/packageSkills"
import { MINUTE_MS } from "@carlnotes/contracts/time"
import { toTimeLimitedSignal } from "@carlnotes/server/timeLimitedSignal"
import { reportIngestFailure } from "../ingest/reportIngestFailure"
import type { PlacedMajorRelease } from "./chooseMajorReleases"
import { countPackageUses } from "./countPackageUses"
import { findMajorRelease } from "./findMajorRelease"
import { createPackageReader } from "./packageReader"

// how long one registry can hold up the Scan. the slowest registry takes three minutes
const REGISTRY_TIME_LIMIT_MS = 10 * MINUTE_MS

// a package is widely used if it has one of these places and at least this many repositories name it
const MAX_REGISTRY_PLACE = 100
const MIN_REPOSITORY_COUNT = 10

/** The major versions that the registries returned, and what could not be read. */
type ReadMajorReleasesResult = {
	majorReleases: PlacedMajorRelease[]
	// a registry that is down has none of its packages in the list
	unreadRegistries: SkillRegistry[]
	unreadPackageKeys: string[]
}

type ReadMajorReleasesOptions = { now: Date; signal?: AbortSignal }

/**
 * Reads the newest major version of every widely used package. A registry that fails or takes too long leaves out only
 * its own packages.
 */
export async function readMajorReleases(options: ReadMajorReleasesOptions): Promise<ReadMajorReleasesResult> {
	const readRegistryMajorReleasesResults = await Promise.all(
		skillRegistryIds.map((packageRegistry) =>
			readRegistryMajorReleases(packageRegistry, {
				now: options.now,
				signal: toTimeLimitedSignal(REGISTRY_TIME_LIMIT_MS, options.signal),
			}).catch((readError): ReadMajorReleasesResult => {
				// a stopped Scan is no failure of the registry
				options.signal?.throwIfAborted()
				reportIngestFailure({
					failureMessage: `the packages of ${packageRegistry} can't be read`,
					error: readError,
					failureDetails: { registry: packageRegistry },
				})
				return { majorReleases: [], unreadRegistries: [packageRegistry], unreadPackageKeys: [] }
			}),
		),
	)

	// put the registries together
	return {
		majorReleases: readRegistryMajorReleasesResults.flatMap(({ majorReleases }) => majorReleases),
		unreadRegistries: readRegistryMajorReleasesResults.flatMap(({ unreadRegistries }) => unreadRegistries),
		unreadPackageKeys: readRegistryMajorReleasesResults.flatMap(({ unreadPackageKeys }) => unreadPackageKeys),
	}
}

// read one package after the other, because the registries limit how many requests a client sends
async function readRegistryMajorReleases(
	packageRegistry: SkillRegistry,
	{ now, signal }: ReadMajorReleasesOptions,
): Promise<ReadMajorReleasesResult> {
	const packageUses = await countPackageUses(packageRegistry, signal)
	const readPackage = createPackageReader(signal)
	const majorReleases: PlacedMajorRelease[] = []
	const unreadPackageKeys: string[] = []

	// the packages come in the order of their places
	for (const packageUse of packageUses) {
		const { packageKey, registryPlace, repositoryCount } = packageUse
		if (registryPlace > MAX_REGISTRY_PLACE || repositoryCount < MIN_REPOSITORY_COUNT) {
			break
		}

		// null means that the package has no new major version, and undefined that its read failed
		const majorRelease = await readPackage(packageKey, (packageSignal) =>
			findMajorRelease(packageUse, { now, signal: packageSignal }),
		)
		if (majorRelease) {
			majorReleases.push({ ...majorRelease, registryPlace })
		} else if (majorRelease === undefined) {
			unreadPackageKeys.push(packageKey)
		}
	}

	// the registry responded, even if some of its packages failed
	return { majorReleases, unreadRegistries: [], unreadPackageKeys }
}
