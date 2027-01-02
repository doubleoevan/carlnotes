// find the first release of a package's newest major version
import { type SkillRegistry, skillPackageFromKey, skillPackageKey } from "@carlnotes/contracts/packageSkills"
import { DAY_MS } from "@carlnotes/contracts/time"
import { toGoModulePath } from "../inspections/goModules"
import { removeMavenFlavor } from "../inspections/mavenVersions"
import { isUnknownPackageError } from "../inspections/packageRegistryFetch"
import { toVersionRules } from "../inspections/packageVersions"
import type { PackageUse } from "./countPackageUses"
import { type PackageHistory, readPackageHistory } from "./readPackageHistory"

/** The length of a year in milliseconds. */
export const YEAR_MS = 365 * DAY_MS

// the first two numbers of a version. a first number with more than four digits is a date, such as 20040616
const VERSION_NUMBERS_PATTERN = /^v?(\d{1,4})(?:\.(\d+))?(?!\d)/

// a first number from here on is a year
const MIN_YEAR_NUMBER = 2000

/** The first release of a package's newest major version. */
export type MajorRelease = Pick<PackageUse, "packageKey" | "packageName"> &
	Pick<PackageHistory, "repositoryUrl" | "repositoryDirectory"> & {
		packageVersion: string
		publishedAt: Date
		// how many major versions the package had in the last year, this one included
		yearlyMajorVersionCount: number
	}

// one major version of a package, with its stable versions from the first one on
type MajorVersion = { majorVersionPart: string; stableVersions: string[]; usableVersions: string[] }

type PublishedVersion = { packageVersion: string; publishedAt: Date }
type ReadFirstVersion = (packageVersions: string[]) => Promise<PublishedVersion | null>

/**
 * Returns the part of a version that a breaking release changes: 7 for 7.0.2, and 0.17 for 0.17.3. Returns undefined
 * for a text with another form.
 */
export function toMajorVersionPart(packageVersion: string): string | undefined {
	const [, majorNumber, minorNumber = "0"] = packageVersion.match(VERSION_NUMBERS_PATTERN) ?? []
	return majorNumber === "0" ? `0.${minorNumber}` : majorNumber
}

/**
 * Returns the first usable release of a package's newest major version. Returns null if there is none, if the registry
 * doesn't know the package or if the versions follow the year. Throws an error if the registry doesn't respond.
 */
export async function findMajorRelease(
	{ packageKey, packageName }: Pick<PackageUse, "packageKey" | "packageName">,
	{ now, signal }: { now: Date; signal?: AbortSignal },
): Promise<MajorRelease | null> {
	const packageIdentity = skillPackageFromKey(packageKey)
	const { registry: packageRegistry } = packageIdentity
	const packageHistory = await readPackageHistory(packageIdentity, signal).catch(ignoreUnknownPackage)
	if (!packageHistory) {
		return null
	}

	// take the newest major version with a release that is still usable
	const readFirstVersion = createFirstVersionReader(packageKey, packageHistory)
	const majorVersions = listMajorVersions(packageRegistry, packageHistory)
	const newestMajorVersionIndex = majorVersions.findLastIndex(({ usableVersions }) => usableVersions.length > 0)
	const { majorVersionPart = "", usableVersions = [] } = majorVersions[newestMajorVersionIndex] ?? {}
	const firstUsableVersion = await readFirstVersion(usableVersions)
	if (!firstUsableVersion) {
		return null
	}

	// leave out versions that only follow the calendar
	const { packageVersion, publishedAt } = firstUsableVersion
	const previousMajorVersion = majorVersions[newestMajorVersionIndex - 1]
	if (await isVersionNamedAfterYear({ majorVersionPart, publishedAt, previousMajorVersion, readFirstVersion })) {
		return null
	}

	// count the major versions of the last year, from the newest one down
	let yearlyMajorVersionCount = 0
	for (const { stableVersions } of majorVersions.toReversed()) {
		const firstVersion = await readFirstVersion(stableVersions)
		if (!firstVersion || now.getTime() - firstVersion.publishedAt.getTime() > YEAR_MS) {
			break
		}
		yearlyMajorVersionCount++
	}

	// each major version of a Go module is a package of its own
	const { repositoryUrl, repositoryDirectory } = packageHistory
	const modulePath = packageRegistry === "go" ? toGoModulePath(packageIdentity.name, packageVersion) : undefined
	return {
		packageKey: modulePath ? skillPackageKey({ registry: packageRegistry, name: modulePath }) : packageKey,
		packageName: modulePath ?? packageName,
		packageVersion: removeRegistrySuffix(packageRegistry, packageVersion),
		publishedAt,
		yearlyMajorVersionCount,
		repositoryUrl,
		repositoryDirectory,
	}
}

// a manifest can name a package that its registry removed
function ignoreUnknownPackage(readError: unknown): null {
	if (isUnknownPackageError(readError)) {
		return null
	}
	throw readError
}

// read the first installable version of a list, with its date
// the Go proxy can't return a listed version whose go.mod names another path
function createFirstVersionReader(packageKey: string, { readPublishedAt }: PackageHistory): ReadFirstVersion {
	return async (packageVersions) => {
		for (const packageVersion of packageVersions) {
			const publishedAtText = await readPublishedAt(packageVersion).catch(ignoreUnknownPackage)
			if (publishedAtText === null) {
				continue
			}

			// a release without a date can't take a place in the order
			const publishedAt = new Date(publishedAtText ?? "")
			if (Number.isNaN(publishedAt.getTime())) {
				throw new Error(`The registry has no date for ${packageKey} ${packageVersion}`)
			}
			return { packageVersion, publishedAt }
		}

		// none of the versions can be installed
		return null
	}
}

// the major versions with a stable release, the earliest first
function listMajorVersions(packageRegistry: SkillRegistry, { publishedVersions }: PackageHistory): MajorVersion[] {
	const { compareVersions, isStableVersion } = toVersionRules(packageRegistry)
	const stablePublishedVersions = publishedVersions
		.filter(({ packageVersion }) => isStableVersion(packageVersion))
		.toSorted((firstPublishedVersion, secondPublishedVersion) =>
			compareVersions(firstPublishedVersion.packageVersion, secondPublishedVersion.packageVersion),
		)

	// leave out a version that is a date, such as 20040616
	const majorVersionByPart = new Map<string, MajorVersion>()
	for (const { packageVersion, isUsableVersion } of stablePublishedVersions) {
		const majorVersionPart = toMajorVersionPart(packageVersion)
		if (majorVersionPart) {
			// a withdrawn version counts as one of the major versions, but it isn't usable
			const majorVersion = majorVersionByPart.getOrInsert(majorVersionPart, {
				majorVersionPart,
				stableVersions: [],
				usableVersions: [],
			})
			majorVersion.stableVersions.push(packageVersion)
			majorVersion.usableVersions.push(...(isUsableVersion ? [packageVersion] : []))
		}
	}
	return [...majorVersionByPart.values()]
}

type IsVersionNamedAfterYearOptions = {
	majorVersionPart: string
	publishedAt: Date
	previousMajorVersion?: MajorVersion
	readFirstVersion: ReadFirstVersion
}

// whether the first number of a version is the year of its release, such as 2026 or 26
// a package that counts up to 26 in 2026 had its version 25 in another year than 2025
async function isVersionNamedAfterYear({
	majorVersionPart,
	publishedAt,
	previousMajorVersion,
	readFirstVersion,
}: IsVersionNamedAfterYearOptions): Promise<boolean> {
	const majorNumber = Number(majorVersionPart)
	if (majorNumber >= MIN_YEAR_NUMBER) {
		return true
	}
	if (!isReleaseYear(majorNumber, publishedAt)) {
		return false
	}

	// a package that starts at 26 or jumps from 9 to 26 doesn't count up
	const previousMajorNumber = majorNumber - 1
	if (previousMajorVersion?.majorVersionPart !== String(previousMajorNumber)) {
		return true
	}
	const previousMajorFirstVersion = await readFirstVersion(previousMajorVersion.stableVersions)
	return !previousMajorFirstVersion || isReleaseYear(previousMajorNumber, previousMajorFirstVersion.publishedAt)
}

function isReleaseYear(yearNumber: number, publishedAt: Date): boolean {
	return yearNumber === publishedAt.getUTCFullYear() % 100
}

// remove the suffix that the registry adds to the maker's version
function removeRegistrySuffix(packageRegistry: SkillRegistry, packageVersion: string): string {
	return packageRegistry === "maven" ? removeMavenFlavor(packageVersion) : packageVersion.replace(/\+incompatible$/, "")
}
