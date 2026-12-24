// check what leaves the system for a private repository: the packages that Packagist is asked about, and the server
// addresses and credentials in a request, a Fix Prompt and a coverage reason
import { afterEach, expect, test } from "bun:test"
import { clearPackagistRegistryReads } from "./packagistRegistry"
import {
	FAKER_RELEASES,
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

const UNCONFIRMED_VERSION_REASON =
	"Carl skipped the Packagist lookup because he couldn’t confirm this package version was public."
const GUZZLE_LIST_URL = "https://repo.packagist.org/p2/guzzlehttp/guzzle.json"
const PSR_LOG_LIST_URL = "https://repo.packagist.org/p2/psr/log.json"

// every package below is on Packagist at the version and commit of the lock
const packagistOptions = {
	releasesByPackageName: {
		"guzzlehttp/guzzle": GUZZLE_RELEASES,
		"psr/log": [{ version: "3.0.2", publishedAt: "2024-09-11T00:00:00Z" }],
		"acme/pricing": [{ version: "1.4.0", publishedAt: "2026-01-01T00:00:00Z" }],
	},
	repositories: { "guzzlehttp/guzzle": GUZZLE_REPOSITORY },
}

// a private project that requires two public packages and one of its company
const shopFiles = new Map([
	["composer.json", toComposerManifest({ "guzzlehttp/guzzle": "^7.8", "psr/log": "^3.0", "acme/pricing": "^1.0" })],
	["src/Prices.php", PRICES_FILE_TEXT],
])
const shopLock = toComposerLock({
	packages: [
		GUZZLE_LOCK_ENTRY,
		{ name: "psr/log", version: "3.0.2", classPrefixes: ["Psr\\Log\\"] },
		{ name: "acme/pricing", version: "1.4.0", classPrefixes: ["Acme\\Pricing\\"] },
	],
})
const readShopReport = (composerLock = shopLock): ReturnType<typeof readPhpPackageReport> =>
	readPhpPackageReport({
		snapshotFiles: shopFiles,
		packageMetadata: [["composer.lock", composerLock]],
		isPrivate: true,
	})

test("a private repository asks Packagist only about a package version that is on record as public", async () => {
	// expect no request with nothing on record, although the lock says that each package comes from Packagist
	const firstPackagistStub = stubPackagist(packagistOptions)
	const firstReport = await readShopReport()
	expect(firstPackagistStub.requestedUrls).toEqual([])
	expect(firstReport.packageChanges).toEqual([])
	expect(firstReport.packageCoverageGaps).toEqual(
		["guzzlehttp/guzzle", "psr/log", "acme/pricing"].map((packageName) => ({
			packageName,
			packageCoverageReason: UNCONFIRMED_VERSION_REASON,
		})),
	)
	expect(firstReport.unfinishedSubjects).toEqual(["stackHealth"])

	// put one package on record with a public repository's read of it
	await readPhpPackageReport()
	expect(firstPackagistStub.requestedUrls[0]).toBe(GUZZLE_LIST_URL)

	// expect the private repository to ask about that package and about no other
	const laterPackagistStub = stubPackagist(packagistOptions)
	const laterReport = await readShopReport()
	expect(laterPackagistStub.requestedUrls.filter((requestedUrl) => requestedUrl.includes("packagist.org"))).toEqual([
		GUZZLE_LIST_URL,
	])
	expect(laterReport.packageChanges).toMatchObject([
		{ packageName: "guzzlehttp/guzzle", targetPackageVersion: "7.10.0" },
	])
	expect(laterReport.packageCoverageGaps.map(({ packageName }) => packageName)).toEqual(["psr/log", "acme/pricing"])
	expect(laterReport.unfinishedSubjects).toEqual([])

	// expect the company's package to stay inside, because a private read puts nothing on record
	expect(JSON.stringify(laterPackagistStub.requestedUrls)).not.toContain("acme")
})

test("an internal package of a public name and version has another commit, so its name stays inside", async () => {
	stubPackagist(packagistOptions)
	await readPhpPackageReport()

	// name a commit in the lock of the internal package that Packagist never returned
	const internalLock = toComposerLock({
		packages: [
			{ ...GUZZLE_LOCK_ENTRY, lockEntryFields: { source: { type: "git", url: "", reference: "0".repeat(40) } } },
		],
	})
	const laterPackagistStub = stubPackagist(packagistOptions)
	const { packageCoverageGaps } = await readShopReport(internalLock)
	expect(laterPackagistStub.requestedUrls).toEqual([])
	expect(packageCoverageGaps).toContainEqual({
		packageName: "guzzlehttp/guzzle",
		packageCoverageReason: UNCONFIRMED_VERSION_REASON,
	})
})

test("the record is checked right before each request", async () => {
	// put two packages on record
	stubPackagist(packagistOptions)
	await readPhpPackageReport({ snapshotFiles: shopFiles, packageMetadata: [["composer.lock", shopLock]] })

	// remove the record of the second package while the first one is read
	const laterPackagistStub = stubPackagist({
		...packagistOptions,
		toFailureResponse: (requestedUrl) => {
			if (requestedUrl === GUZZLE_LIST_URL) {
				clearPackagistRegistryReads()
			}
			return undefined
		},
	})
	const { packageCoverageGaps } = await readShopReport()
	expect(laterPackagistStub.requestedUrls).toContain(GUZZLE_LIST_URL)
	expect(laterPackagistStub.requestedUrls).not.toContain(PSR_LOG_LIST_URL)
	expect(packageCoverageGaps).toContainEqual({
		packageName: "psr/log",
		packageCoverageReason: UNCONFIRMED_VERSION_REASON,
	})
})

test("a private repository asks about a replacement only if that package is on record as public", async () => {
	const { "fzaninotto/faker": abandonedReleases = [] } = FAKER_RELEASES
	const stubRepositories = { "fakerphp/faker": {} }
	const readFakerReport = (isPrivate: boolean): ReturnType<typeof readPhpPackageReport> =>
		readPhpPackageReport({
			snapshotFiles: new Map([["composer.json", toComposerManifest({ "fzaninotto/faker": "^1.9" })]]),
			packageMetadata: [
				["composer.lock", toComposerLock({ packages: [{ name: "fzaninotto/faker", version: "v1.9.2" }] })],
			],
			isPrivate,
		})

	// put the abandoned package on record with a public read of a Packagist that does not list the replacement yet
	stubPackagist({ releasesByPackageName: { "fzaninotto/faker": abandonedReleases } })
	await readFakerReport(false)

	// expect the private read to withhold the replacement and to keep the review of the abandoned package
	const privateRepositoryStub = stubPackagist({ releasesByPackageName: FAKER_RELEASES, repositories: stubRepositories })
	const privateReport = await readFakerReport(true)
	expect(JSON.stringify(privateRepositoryStub.requestedUrls)).not.toContain("fakerphp")
	expect(privateReport.packageCoverageGaps).toContainEqual({
		packageName: "fzaninotto/faker",
		packageCoverageReason:
			"Carl skipped the Packagist lookup because he couldn’t confirm this replacement package was public.",
	})
	expect(privateReport.packageChanges).toMatchObject([{ packageChangeSummary: "fzaninotto/faker is abandoned." }])

	// ask about the replacement in a private read once a public read returned it
	await readFakerReport(false)
	const laterPackagistStub = stubPackagist({ releasesByPackageName: FAKER_RELEASES, repositories: stubRepositories })
	const laterReport = await readFakerReport(true)
	expect(laterPackagistStub.requestedUrls).toContain("https://repo.packagist.org/p2/fakerphp/faker.json")
	expect(laterReport.packageChanges).toMatchObject([
		{ packageChangeSummary: "Replace fzaninotto/faker with fakerphp/faker" },
	])
})

test("no request and no text of a report holds an address or a credential that the project declares", async () => {
	// a company server with a credential in its address, a git server, and a folder of the repository
	const manifestText = toComposerManifest(
		{ "guzzlehttp/guzzle": "^7.8", "acme/pricing": "^1.0", "acme/fork": "dev-main", "acme/shared": "*" },
		{
			repositories: [
				{ type: "composer", url: "https://deploy:hunter2@satis.corp.example" },
				{ type: "vcs", url: "git@git.corp.example:team/fork.git" },
				{ type: "path", url: "../shared" },
			],
			config: { "http-basic": { "satis.corp.example": { username: "deploy", password: "hunter2" } } },
		},
	)
	const toServerFields = (repositoryType: string, repositoryUrl: string): Record<string, unknown> => ({
		"notification-url": undefined,
		source: { type: "git", url: "git@git.corp.example:team/code.git", reference: "f".repeat(40) },
		dist: { type: repositoryType, url: repositoryUrl, reference: "f".repeat(40), shasum: "" },
	})
	const composerLock = toComposerLock({
		packages: [
			GUZZLE_LOCK_ENTRY,
			{
				name: "acme/pricing",
				version: "1.4.0",
				lockEntryFields: toServerFields("zip", "https://satis.corp.example/a.zip"),
			},
			{
				name: "acme/fork",
				version: "dev-main",
				lockEntryFields: toServerFields("zip", "https://git.corp.example/b.zip"),
			},
			{ name: "acme/shared", version: "1.0.0", lockEntryFields: toServerFields("path", "../shared") },
		],
	})
	const readServerReport = (isPrivate: boolean): ReturnType<typeof readPhpPackageReport> =>
		readPhpPackageReport({
			snapshotFiles: new Map([
				["composer.json", manifestText],
				["auth.json", '{"http-basic":{"satis.corp.example":{"username":"deploy","password":"hunter2"}}}'],
				["src/Prices.php", PRICES_FILE_TEXT],
			]),
			packageMetadata: [["composer.lock", composerLock]],
			isPrivate,
		})

	// expect a public repository to ask about the public package alone and to say why the others were not looked up
	const publicRepositoryStub = stubPackagist(packagistOptions)
	const publicReport = await readServerReport(false)
	expect(publicReport.packageChanges).toMatchObject([{ packageName: "guzzlehttp/guzzle" }])
	expect(publicReport.packageCoverageGaps.map(({ packageName }) => packageName)).toEqual([
		"acme/pricing",
		"acme/fork",
		"acme/shared",
	])

	// expect a private repository to ask about the package that the public read recorded
	const privateRepositoryStub = stubPackagist(packagistOptions)
	const privateReport = await readServerReport(true)
	expect(privateReport.packageChanges).toMatchObject([{ packageName: "guzzlehttp/guzzle" }])

	// expect no request to name another package or another server, and no header to hold a credential for Packagist
	const requestedHosts = [...publicRepositoryStub.requestedUrls, ...privateRepositoryStub.requestedUrls].map(
		(requestedUrl) => new URL(requestedUrl).host,
	)
	expect([...new Set(requestedHosts)].toSorted()).toEqual(["api.github.com", "repo.packagist.org"])
	const packagistHeaders = privateRepositoryStub.requestHeaders.filter((_, requestIndex) =>
		privateRepositoryStub.requestedUrls[requestIndex]?.includes("packagist.org"),
	)
	expect(packagistHeaders.map((requestHeaders) => [...requestHeaders.keys()])).toEqual([["user-agent"]])

	// expect no server and no credential in anything that a person or a coding agent gets
	const deliveredText = JSON.stringify([
		publicRepositoryStub.requestedUrls,
		privateRepositoryStub.requestedUrls,
		publicReport,
		privateReport,
	])
	expect(deliveredText).not.toMatch(/corp\.example|hunter2|deploy|\.\.\/shared/)
	expect(JSON.stringify([...publicRepositoryStub.requestedUrls, ...privateRepositoryStub.requestedUrls])).not.toContain(
		"acme",
	)
})
