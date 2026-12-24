// the Composer project that the Tech Stack tests share, a composer.lock written from a list of packages, and a stub of
// Packagist that returns the lists recorded from it and those that a test adds
import { mock, spyOn } from "bun:test"
import * as redisRateLimits from "@carlnotes/db/redisRateLimits"
import recording from "../fixtures/packagist-recording.json"
import { type PackageRegistryStub, type StubRepository, stubPackageRegistry } from "./packageRegistryTestFixtures"
import { readPackageReport } from "./packageReportTestFixtures"
import { clearPackagistRegistryReads } from "./packagistRegistry"

type LockPackage = {
	name: string
	version: string
	// the class prefixes of the package, each with a separator at its end
	classPrefixes?: string[]
	// any other field of the lock's entry. an undefined value leaves a field out
	lockEntryFields?: Record<string, unknown>
}

/**
 * Returns the commit that the tests give a version of a package.
 */
export function toPackageCommit(packageName: string, packageVersion: string): string {
	return new Bun.CryptoHasher("sha1").update(`${packageName} ${packageVersion}`).digest("hex")
}

/**
 * Returns a lock's entry for a package that Packagist serves.
 */
function toPackagistPackage({
	name: packageName,
	version: packageVersion,
	classPrefixes = [],
	lockEntryFields,
}: LockPackage): Record<string, unknown> {
	const packageCommit = toPackageCommit(packageName, packageVersion)
	return {
		name: packageName,
		version: packageVersion,
		source: { type: "git", url: `https://github.com/${packageName}.git`, reference: packageCommit },
		dist: {
			type: "zip",
			url: `https://api.github.com/repos/${packageName}/zipball/${packageCommit}`,
			reference: packageCommit,
			shasum: "",
		},
		type: "library",
		autoload: classPrefixes.length
			? { "psr-4": Object.fromEntries(classPrefixes.map((classPrefix) => [classPrefix, "src/"])) }
			: [],
		"notification-url": "https://packagist.org/downloads/",
		...lockEntryFields,
	}
}

type ComposerLockOptions = {
	packages?: LockPackage[]
	packagesForDevelopment?: LockPackage[]
	// any other field of the lock
	lockFields?: Record<string, unknown>
}

/**
 * Returns the text of a composer.lock that installs the packages.
 */
export function toComposerLock({
	packages: productionPackages = [],
	packagesForDevelopment = [],
	lockFields,
}: ComposerLockOptions): string {
	const lockFile = {
		"content-hash": "0123456789abcdef0123456789abcdef",
		packages: productionPackages.map(toPackagistPackage),
		"packages-dev": packagesForDevelopment.map(toPackagistPackage),
		"platform-overrides": {},
		...lockFields,
	}
	return JSON.stringify(lockFile, null, "\t")
}

/**
 * Returns the text of a composer.json with the requirements given. Each one stands on a line of its own, and the first
 * one on line 3.
 */
export function toComposerManifest(
	requiredPackages: Record<string, string>,
	manifestFields: Record<string, unknown> = {},
): string {
	return JSON.stringify({ require: requiredPackages, ...manifestFields }, null, "\t")
}

// the service of the shared project. it calls one method of the package's client, on line 15
export const PRICES_FILE_TEXT = `<?php

namespace App\\Services;

use GuzzleHttp\\Client;

class Prices
{
    public function __construct(private Client $client)
    {
    }

    public function load(object $request): object
    {
        return $this->client->sendRequest($request);
    }
}
`

// what the shared project's lock installs, and the releases that Packagist and GitHub list for it. the newest release
// adds to the called method
export const GUZZLE_LOCK_ENTRY = { name: "guzzlehttp/guzzle", version: "7.8.1", classPrefixes: ["GuzzleHttp\\"] }
export const GUZZLE_RELEASES: StubRelease[] = [
	{ version: "7.10.0", publishedAt: "2026-06-01T00:00:00Z", phpVersions: "^7.2.5 || ^8.0" },
	{ version: "7.8.1", publishedAt: "2025-01-01T00:00:00Z", phpVersions: "^7.2.5 || ^8.0" },
]
export const GUZZLE_REPOSITORY: StubRepository = {
	releases: [
		{ tagName: "7.10.0", publishedAt: "2026-06-01T00:00:00Z", body: "- Add a timeout to `Client::sendRequest`" },
		{ tagName: "7.8.1", publishedAt: "2025-01-01T00:00:00Z", body: "- Fix a header" },
	],
}

// a package that Packagist marks as abandoned in favor of another one
export const FAKER_RELEASES: Record<string, StubRelease[]> = {
	"fzaninotto/faker": [{ version: "v1.9.2", publishedAt: "2020-12-11T00:00:00Z", abandoned: "fakerphp/faker" }],
	"fakerphp/faker": [{ version: "v1.24.1", publishedAt: "2026-10-01T00:00:00Z", phpVersions: "^7.4 || ^8.0" }],
}

type PackageReportOptions = Parameters<typeof readPackageReport>[0]

/**
 * Runs Tech Stack over the shared project, or over the files that a test gives, as of a day after every release.
 */
export function readPhpPackageReport({
	snapshotFiles = new Map([
		["composer.json", toComposerManifest({ "guzzlehttp/guzzle": "^7.8", php: "^8.2" })],
		["src/Prices.php", PRICES_FILE_TEXT],
	]),
	packageMetadata = [["composer.lock", toComposerLock({ packages: [GUZZLE_LOCK_ENTRY] })]],
	...packageChangeRead
}: Partial<PackageReportOptions> = {}): ReturnType<typeof readPackageReport> {
	const asOf = new Date("2026-12-01T00:00:00Z")
	return readPackageReport({ snapshotFiles, packageMetadata, asOf, ...packageChangeRead })
}

type StubRelease = {
	version: string
	publishedAt: string
	// the PHP versions that the release allows. a release can name none
	phpVersions?: string
	// true, or the name of the package that takes this one's place
	abandoned?: boolean | string
}

type StubPackagist = {
	// packages beside the recorded ones, by name. each one's newest release comes first
	releasesByPackageName?: Record<string, StubRelease[]>
	repositories?: Record<string, StubRepository>
	// the response of a request that fails, by the request's url and how many times that url was requested
	toFailureResponse?: (url: string, requestCount: number) => Response | undefined
}

// the stub that runs now. the next stub or the end of the test restores the real fetch
let activeRegistryStub: PackageRegistryStub | undefined

/**
 * Starts the stub in place of an earlier stub of the same test. The slot that all processes share is free, and no wait
 * takes time.
 */
export function stubPackagist({
	releasesByPackageName = {},
	repositories: stubRepositories,
	toFailureResponse,
}: StubPackagist = {}): PackageRegistryStub {
	activeRegistryStub?.restoreFetch()
	spyOn(redisRateLimits, "takeRateLimitSlot").mockResolvedValue(0)
	spyOn(Bun, "sleep").mockImplementation(async () => {})

	// the recorded lists and the lists that the test adds
	const packagistLists: Record<string, unknown> = { ...recording }
	for (const [packageName, stubReleases] of Object.entries(releasesByPackageName)) {
		packagistLists[packageName] = toPackagistList(packageName, stubReleases)
	}
	activeRegistryStub = stubPackageRegistry({
		registryHost: "repo.packagist.org",
		toRegistryResponse: (requestPath) => {
			const packagistList = packagistLists[requestPath.replace(/^p2\/(.+)\.json$/, "$1")]
			return packagistList
				? Response.json(packagistList)
				: Response.json("404 not found, no packages here", { status: 404 })
		},
		repositories: stubRepositories,
		toFailureResponse,
	})
	return activeRegistryStub
}

/**
 * Returns what a Fix Prompt says about the installed packages that rule a release out.
 */
export function toBlockedReleaseNote(packageRelease: string): string {
	return `If Composer reports a conflict or keeps the old version, \`composer why-not ${packageRelease} --locked\` names the packages that hold it back. Upgrade them too, with \`--with-all-dependencies\` instead of \`--with-dependencies\`.`
}

/**
 * Restores the real fetch and wait after a test, and forgets every version that the test proved public.
 */
export function restorePackagist(): void {
	activeRegistryStub?.restoreFetch()
	activeRegistryStub = undefined
	mock.restore()
	clearPackagistRegistryReads()
}

/**
 * Returns Packagist's list of a package with the releases given. Each release comes from the package's GitHub
 * repository, at the commit that the test's lock names for the version.
 */
export function toPackagistList(packageName: string, stubReleases: StubRelease[]): Record<string, unknown> {
	const releaseEntries = stubReleases.map(
		({ version: packageVersion, publishedAt, phpVersions, abandoned: abandonedMark }) => ({
			...toPackagistPackage({ name: packageName, version: packageVersion }),
			"published-time": publishedAt,
			require: phpVersions ? { php: phpVersions } : {},
			...(abandonedMark ? { abandoned: abandonedMark } : {}),
		}),
	)
	return { packages: { [packageName]: releaseEntries } }
}
