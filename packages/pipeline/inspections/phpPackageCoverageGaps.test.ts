// check the gaps that a Packagist outage, a missing package, an unexpected reply and a missing version leave
import { afterEach, expect, test } from "bun:test"
import { files as npmFiles } from "./packageChangeTestFixtures"
import { PackageRegistryError } from "./packageRegistryFetch"
import {
	GUZZLE_LOCK_ENTRY,
	GUZZLE_RELEASES,
	GUZZLE_REPOSITORY,
	PRICES_FILE_TEXT,
	readPhpPackageReport,
	restorePackagist,
	stubPackagist,
	toComposerLock,
	toComposerManifest,
} from "./phpPackageTestFixtures"

afterEach(restorePackagist)

const PACKAGIST_OUTAGE_REASON = "Couldn’t read the package metadata from Packagist."

// a project of three packages, each one from Packagist
const shopFiles = new Map([
	["composer.json", toComposerManifest({ "guzzlehttp/guzzle": "^7.8", "psr/log": "^3.0", "monolog/monolog": "^3.0" })],
	["src/Prices.php", PRICES_FILE_TEXT],
])
const shopLock = toComposerLock({
	packages: [
		GUZZLE_LOCK_ENTRY,
		{ name: "psr/log", version: "3.0.2", classPrefixes: ["Psr\\Log\\"] },
		{ name: "monolog/monolog", version: "3.7.0", classPrefixes: ["Monolog\\"] },
	],
})
const readShopReport = (): ReturnType<typeof readPhpPackageReport> =>
	readPhpPackageReport({ snapshotFiles: shopFiles, packageMetadata: [["composer.lock", shopLock]] })

const toPackagistRequests = (requestedUrls: string[]): string[] =>
	requestedUrls.filter((requestedUrl) => requestedUrl.startsWith("https://repo.packagist.org/"))

test("a lookup that recovers leaves no gap", async () => {
	const { requestedUrls } = stubPackagist({
		releasesByPackageName: { "guzzlehttp/guzzle": GUZZLE_RELEASES },
		repositories: { "guzzlehttp/guzzle": GUZZLE_REPOSITORY },
		toFailureResponse: (requestedUrl, requestCount) =>
			requestedUrl.includes("packagist.org") && requestCount === 1
				? new Response("unavailable", { status: 503 })
				: undefined,
	})
	const { packageChanges, packageCoverageGaps } = await readPhpPackageReport()
	expect(packageChanges).toMatchObject([{ packageName: "guzzlehttp/guzzle", targetPackageVersion: "7.10.0" }])
	expect(packageCoverageGaps).toEqual([])
	expect(toPackagistRequests(requestedUrls)).toHaveLength(2)
})

test("a Packagist outage costs one package's retries, leaves one reason and still ends with a report", async () => {
	// keep Packagist down past its retries, beside an npm package that has a change
	const { requestedUrls } = stubPackagist({
		toFailureResponse: () => new Response("unavailable", { status: 503 }),
	})
	const {
		packageChanges,
		packageCoverageGaps,
		fixes: packageFixes,
		unfinishedSubjects,
	} = await readPhpPackageReport({
		snapshotFiles: new Map([...npmFiles, ...shopFiles]),
		packageMetadata: [
			["composer.lock", shopLock],
			["package-lock.json", JSON.stringify({ packages: { "node_modules/pages": { version: "1.0.0" } } })],
		],
	})

	// expect the npm package to keep its change and its Fix Prompt, and the report to be graded on it
	expect(packageChanges.map(({ packageName }) => packageName)).toEqual(["pages"])
	expect(Object.keys(packageFixes)).toEqual([packageChanges[0]?.packageChangeActionId ?? ""])
	expect(unfinishedSubjects).toEqual([])

	// only the first package was asked about, five times, and every package has the one reason
	expect(new Set(requestedUrls)).toEqual(new Set(["https://repo.packagist.org/p2/guzzlehttp/guzzle.json"]))
	expect(requestedUrls).toHaveLength(5)
	expect(packageCoverageGaps).toEqual(
		["guzzlehttp/guzzle", "psr/log", "monolog/monolog"].map((packageName) => ({
			packageName,
			packageCoverageReason: PACKAGIST_OUTAGE_REASON,
		})),
	)
})

test("a repository of PHP alone leaves Stack health unfinished after an outage", async () => {
	stubPackagist({ toFailureResponse: () => new Response("unavailable", { status: 503 }) })
	const { packageChanges, packageCoverageGaps, unfinishedSubjects } = await readPhpPackageReport()
	expect(packageChanges).toEqual([])
	expect(packageCoverageGaps).toEqual([
		{ packageName: "guzzlehttp/guzzle", packageCoverageReason: PACKAGIST_OUTAGE_REASON },
	])
	expect(unfinishedSubjects).toEqual(["stackHealth"])
})

test("a package that Packagist does not list or returns in another shape leaves a gap of its own, with no retry", async () => {
	const { requestedUrls } = stubPackagist({
		releasesByPackageName: { "monolog/monolog": [{ version: "3.7.0", publishedAt: "2026-01-01T00:00:00Z" }] },
		repositories: { "monolog/monolog": {} },
		toFailureResponse: (requestedUrl) =>
			requestedUrl.endsWith("/psr/log.json") ? Response.json({ packages: "none" }) : undefined,
	})
	const { packageCoverageGaps, unfinishedSubjects } = await readShopReport()

	// expect one request for each package. the listed package leaves the report graded
	expect(toPackagistRequests(requestedUrls)).toHaveLength(3)
	expect(packageCoverageGaps.slice(0, 2)).toEqual([
		{ packageName: "guzzlehttp/guzzle", packageCoverageReason: "Packagist did not list this package." },
		{ packageName: "psr/log", packageCoverageReason: "Couldn’t parse the Packagist metadata." },
	])
	expect(unfinishedSubjects).toEqual([])
})

test("an Inspection looks up at most 1,000 packages and says how many it skipped", async () => {
	const packageNames = Array.from({ length: 1_002 }, (_, i) => `acme/kettle${i}`)
	const lookedUpNames: string[] = []
	const { packageCoverageGaps } = await readPhpPackageReport({
		snapshotFiles: new Map([
			[
				"composer.json",
				toComposerManifest(Object.fromEntries(packageNames.map((packageName) => [packageName, "^1.0"]))),
			],
		]),
		packageMetadata: [
			[
				"composer.lock",
				toComposerLock({ packages: packageNames.map((packageName) => ({ name: packageName, version: "1.0.0" })) }),
			],
		],
		loadPackagistEvidence: (packageName) => {
			lookedUpNames.push(packageName)
			return Promise.reject(new PackageRegistryError(404))
		},
	})
	expect(lookedUpNames).toEqual(packageNames.slice(0, 1_000))
	expect(packageCoverageGaps).toContainEqual({
		packageCoverageReason: "Carl looks up at most 1,000 packages on Packagist, so he skipped 2.",
	})
})

test("a stopped Inspection asks about no further package and keeps the changes that it found", async () => {
	stubPackagist({
		releasesByPackageName: { "guzzlehttp/guzzle": GUZZLE_RELEASES },
		repositories: { "guzzlehttp/guzzle": GUZZLE_REPOSITORY },
	})

	// stop the Inspection while the first of three packages is looked up
	const stopCheckResults = [false, true]
	const { packageChanges, packageCoverageGaps } = await readPhpPackageReport({
		snapshotFiles: shopFiles,
		packageMetadata: [["composer.lock", shopLock]],
		stopRequested: async () => stopCheckResults.shift() ?? true,
	})
	expect(packageChanges).toMatchObject([{ packageName: "guzzlehttp/guzzle", targetPackageVersion: "7.10.0" }])
	expect(packageCoverageGaps).toEqual([
		{ packageCoverageReason: "The Inspection was stopped before Carl looked up every package on Packagist." },
	])
})

test("an installed version that Packagist does not list has a gap and no change", async () => {
	stubPackagist({
		releasesByPackageName: { "guzzlehttp/guzzle": GUZZLE_RELEASES.slice(0, 1) },
		repositories: { "guzzlehttp/guzzle": GUZZLE_REPOSITORY },
	})
	const { packageChanges, packageCoverageGaps } = await readPhpPackageReport()
	expect(packageChanges).toEqual([])
	expect(packageCoverageGaps).toContainEqual({
		packageName: "guzzlehttp/guzzle",
		packageCoverageReason: "The installed version 7.8.1 is missing from Packagist.",
	})
})
