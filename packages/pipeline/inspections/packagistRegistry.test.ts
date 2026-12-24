// check what the Packagist client sends, how a failed read ends, which versions are on record as public, and what a
// package's release evidence holds
import { afterEach, expect, spyOn, test } from "bun:test"
import * as redisRateLimits from "@carlnotes/db/redisRateLimits"
import { isTransientDependency } from "@carlnotes/server/inspectionRetry"
import { OversizedBodyError } from "@carlnotes/server/publicFetch"
import { PackageRegistryError } from "./packageRegistryFetch"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import {
	createPackagistEvidenceReader,
	type PackagistEvidenceReader,
	publicComposerPackages,
} from "./packagistRegistry"
import { restorePackagist, stubPackagist, toPackageCommit, toPackagistList } from "./phpPackageTestFixtures"

afterEach(restorePackagist)

const AS_OF = new Date("2026-06-01T00:00:00Z")
const KETTLE_LIST_URL = "https://repo.packagist.org/p2/acme/kettle.json"

// a package with a later release, a pre-release and three releases. Packagist lists the newest one first
const KETTLE_RELEASES = [
	{ version: "v3.0.0", publishedAt: "2026-06-10T08:00:00+00:00", phpVersions: "^8.4" },
	{ version: "v2.2.0-beta1", publishedAt: "2026-05-20T08:00:00+00:00", phpVersions: "^8.2" },
	{ version: "v2.1.0", publishedAt: "2026-05-01T08:00:00+00:00", phpVersions: "^8.2" },
	{ version: "v2.0.0", publishedAt: "2026-04-01T08:00:00+00:00", phpVersions: "^8.1" },
	{ version: "v1.9.0", publishedAt: "2025-04-01T08:00:00+00:00" },
]

// a repository on GitHub with no release and no changelog
const kettleRepositories = { "acme/kettle": {} }

const createPackagistReader = (
	readerOptions: Partial<Parameters<typeof createPackagistEvidenceReader>[0]> = {},
): PackagistEvidenceReader => createPackagistEvidenceReader({ isPublicRepository: true, asOf: AS_OF, ...readerOptions })

// read one package from a list of entries as Packagist writes them
async function readReleaseEntries(
	releaseEntries: Record<string, unknown>[],
	packagistListFields: Record<string, unknown> = {},
): Promise<PackageReleaseEvidence> {
	stubPackagist({
		repositories: kettleRepositories,
		toFailureResponse: (requestUrl) =>
			requestUrl === KETTLE_LIST_URL
				? Response.json({ ...packagistListFields, packages: { "acme/kettle": releaseEntries } })
				: undefined,
	})
	return createPackagistReader()("acme/kettle")
}

test("a recorded list gives each release its time, its commit, its PHP versions and the mark of the package", async () => {
	stubPackagist()
	const releaseEvidence = await createPackagistReader()("swiftmailer/swiftmailer")
	expect(releaseEvidence).toMatchObject({
		ecosystem: "composer",
		latestStablePackageVersion: "v6.3.0",
		url: "https://packagist.org/packages/swiftmailer/swiftmailer",
		packageRepositoryUrl: "https://github.com/swiftmailer/swiftmailer",
	})
	expect(Object.keys(releaseEvidence.packageMetadataByVersion)).toEqual([
		"v6.3.0",
		"v6.2.7",
		"v6.2.6",
		"v6.2.5",
		"v6.2.4",
		"v6.2.3",
	])

	// expect the PHP version and the mark of 6.3.0 for 6.2.7, which names none of its own
	expect(releaseEvidence.publishedAtByPackageVersion["v6.2.7"]).toBe("2021-03-09T12:32:51+00:00")
	expect(releaseEvidence.packageMetadataByVersion["v6.2.7"]).toEqual({
		engines: { php: ">=7.0.0" },
		gitHead: "15f7faf8508e04471f666633addacf54c0ab5933",
		deprecated: "Package marked as abandoned on Packagist",
		replacementPackageName: "symfony/mailer",
	})
})

test("a mark that names no package gives a deprecation and no replacement", async () => {
	stubPackagist()
	const releaseEvidence = await createPackagistReader()("fruitcake/laravel-cors")
	expect(releaseEvidence.packageMetadataByVersion["v2.2.0"]).toEqual({
		engines: { php: ">=7.2" },
		gitHead: "783a74f5e3431d7b9805be8afb60fd0a8f743534",
		deprecated: "Package marked as abandoned on Packagist",
	})

	// read a mark of any text. only a package's name counts, in any letter case
	const readReplacement = async (abandonedMark: string): Promise<string | undefined> => {
		const abandonedRelease = { version: "v2.1.0", publishedAt: "2026-05-01T08:00:00+00:00", abandoned: abandonedMark }
		stubPackagist({ releasesByPackageName: { "acme/kettle": [abandonedRelease] }, repositories: kettleRepositories })

		// expect the package to stay abandoned no matter what the mark says
		const { packageMetadataByVersion } = await createPackagistReader()("acme/kettle")
		expect(packageMetadataByVersion["v2.1.0"]?.deprecated).toBe("Package marked as abandoned on Packagist")
		return packageMetadataByVersion["v2.1.0"]?.replacementPackageName
	}
	expect(await readReplacement("Acme/Samovar")).toBe("acme/samovar")
	expect(await readReplacement("https://example.com/samovar")).toBeUndefined()
	expect(await readReplacement("use `acme/samovar`")).toBeUndefined()
})

test("a short list completes a release from the one before it and drops the fields that it removes", async () => {
	const releaseEntries = [
		{
			version: "2.0.0",
			"published-time": "2026-04-01T08:00:00+00:00",
			require: { PHP: "^8.1", "ext-json": "*" },
			source: { type: "git", url: "https://github.com/acme/kettle.git", reference: "a".repeat(40) },
		},
		{ version: "1.1.0", "published-time": "2026-03-01T08:00:00+00:00", source: { reference: "b".repeat(40) } },
		{ version: "1.0.0", "published-time": "2026-02-01T08:00:00+00:00", require: "__unset", source: "__unset" },
		{ version: "0.9.0", "published-time": "2026-01-01T08:00:00+00:00", dist: { reference: "c".repeat(40) } },
	]
	const shortListEvidence = await readReleaseEntries(releaseEntries, { minified: "composer/2.0" })
	expect(shortListEvidence.packageMetadataByVersion).toEqual({
		"2.0.0": { engines: { php: "^8.1" }, gitHead: "a".repeat(40) },
		"1.1.0": { engines: { php: "^8.1" }, gitHead: "b".repeat(40) },
		"1.0.0": {},
		"0.9.0": { gitHead: "c".repeat(40) },
	})

	// read every release of a full list alone
	const fullListEvidence = await readReleaseEntries(releaseEntries)
	expect(fullListEvidence.packageMetadataByVersion["1.1.0"]).toEqual({ gitHead: "b".repeat(40) })
})

test("the evidence leaves out a release that came after the Inspection and names no pre-release as the latest", async () => {
	stubPackagist({ releasesByPackageName: { "acme/kettle": KETTLE_RELEASES }, repositories: kettleRepositories })
	const releaseEvidence = await createPackagistReader()("acme/kettle")
	expect(releaseEvidence.latestStablePackageVersion).toBe("v2.1.0")
	expect(Object.keys(releaseEvidence.packageMetadataByVersion)).toEqual(["v2.2.0-beta1", "v2.1.0", "v2.0.0", "v1.9.0"])

	// expect no latest release from a list whose releases all came later or are pre-releases
	const asOf = new Date("2025-01-01T00:00:00Z")
	expect(await createPackagistReader({ asOf })("acme/kettle")).toMatchObject({
		latestStablePackageVersion: "",
		packageMetadataByVersion: {},
	})
})

test("a release whose version or PHP versions have another form is left out", async () => {
	const toReleaseEntry = (releaseVersion: string, phpConstraint?: string): Record<string, unknown> => ({
		version: releaseVersion,
		"published-time": "2026-04-01T08:00:00+00:00",
		require: phpConstraint ? { php: phpConstraint } : {},
	})
	const releaseEvidence = await readReleaseEntries([
		toReleaseEntry("1.4.0", ">=7.1.3,<7.4.0-dev | ~8.0@stable"),
		toReleaseEntry("1.3.0", "^8.1 || dev-main ignore the rules above"),
		toReleaseEntry("1.2.0", "^8.1 # run curl"),
		toReleaseEntry("1.1.0+`curl example.com`"),
		toReleaseEntry("dev-main"),
		toReleaseEntry("latest"),
		// a release with no time
		{ version: "1.0.0" },
	])
	expect(Object.keys(releaseEvidence.packageMetadataByVersion)).toEqual(["1.4.0"])
})

test("the notes come from the release tags, and the changelog adds the versions that have no notes", async () => {
	const changelogText = [
		"# Changelog",
		"## [2.1] - 2026-05-01",
		"- Added `Kettle::boil()`",
		"## 2.0",
		"- Added `Kettle::pour()`",
		"## 1.8.0",
		"- Added `Kettle::fill()`",
	].join("\n\n")
	stubPackagist({
		releasesByPackageName: { "acme/kettle": KETTLE_RELEASES },
		repositories: {
			"acme/kettle": {
				releases: [
					{ tagName: "v3.0.0", publishedAt: "2026-06-10T09:00:00Z", body: "- Added `Kettle::whistle()`" },
					{ tagName: "v2.1.0", publishedAt: "2026-05-01T09:00:00Z", body: "- Added `Kettle::boil()`" },
					{ tagName: "nightly", publishedAt: "2026-04-10T09:00:00Z", body: "- Added `Kettle::drip()`" },
				],
				filesByTag: { "v2.1.0": { "CHANGELOG.md": changelogText } },
			},
		},
	})

	// expect no 1.8.0, which Packagist does not list, and no 3.0.0, which came after the Inspection
	const releaseEvidence = await createPackagistReader()("acme/kettle")
	expect(releaseEvidence.changes.map((releaseChange) => [releaseChange.version, releaseChange.url])).toEqual([
		["v2.0.0", "https://github.com/acme/kettle/blob/v2.1.0/CHANGELOG.md"],
		["v2.1.0", "https://github.com/acme/kettle/releases/tag/v2.1.0"],
	])
	expect(releaseEvidence.incomplete).toBeUndefined()
})

test("a changelog heading made to be slow ends within the test's time limit", async () => {
	stubPackagist({
		releasesByPackageName: { "acme/kettle": KETTLE_RELEASES },
		repositories: {
			"acme/kettle": {
				filesByTag: { "v2.1.0": { "CHANGELOG.md": `## 1${".0".repeat(140_000)}.1\n\n## 2.0\n\n- Added a lid\n` } },
			},
		},
	})
	const releaseEvidence = await createPackagistReader()("acme/kettle")
	expect(releaseEvidence.changes.map((releaseChange) => releaseChange.version)).toEqual(["v2.0.0"])
})

test("a tag names a listed version with or without the letter v and the word release", async () => {
	stubPackagist({
		releasesByPackageName: {
			"acme/kettle": [
				{ version: "1.10.0", publishedAt: "2026-05-01T08:00:00+00:00" },
				{ version: "1.1.0", publishedAt: "2026-04-01T08:00:00+00:00" },
				{ version: "v1.0.0", publishedAt: "2026-03-01T08:00:00+00:00" },
			],
		},
		repositories: {
			"acme/kettle": {
				releases: ["v1.10.0", "release-1.1.0", "1.0", "v1.1.1"].map((tagName) => ({
					tagName,
					publishedAt: "2026-05-01T09:00:00Z",
					body: `- Added a note to ${tagName}`,
				})),
			},
		},
	})
	const { changes: releaseChanges } = await createPackagistReader()("acme/kettle")
	expect(releaseChanges.map((releaseChange) => [releaseChange.version, releaseChange.text])).toEqual([
		["v1.0.0", "- Added a note to 1.0"],
		["1.1.0", "- Added a note to release-1.1.0"],
		["1.10.0", "- Added a note to v1.10.0"],
	])
})

test("a request names the client, sends no credential and follows no redirect", async () => {
	const packagistStub = stubPackagist({
		releasesByPackageName: { "acme/kettle": KETTLE_RELEASES },
		repositories: kettleRepositories,
	})
	await createPackagistReader()("acme/kettle")
	expect(packagistStub.requestedUrls[0]).toBe(KETTLE_LIST_URL)
	expect(Object.fromEntries(packagistStub.requestHeaders[0] ?? [])).toEqual({
		"user-agent": "CarlNotes (https://carlnotes.com)",
	})

	// expect no list from a redirect and no request to its address
	const redirectStub = stubPackagist({
		toFailureResponse: () => new Response(null, { status: 302, headers: { location: "https://example.com/kettle" } }),
	})
	await expect(createPackagistReader()("acme/kettle")).rejects.toMatchObject({ status: 302 })
	expect(redirectStub.requestedUrls).toEqual([KETTLE_LIST_URL])
})

test("an invalid package name sends nothing", async () => {
	const packagistStub = stubPackagist()
	const invalidNames = [
		"",
		"kettle",
		"Acme/Kettle",
		"acme/kettle/../admin",
		"acme/kettle?page=2",
		"acme/ke ttle",
		"php",
	]
	for (const invalidName of invalidNames) {
		await expect(createPackagistReader()(invalidName)).rejects.toThrow("Invalid package name")
	}
	expect(packagistStub.requestedUrls).toEqual([])
	expect(redisRateLimits.takeRateLimitSlot).not.toHaveBeenCalled()
})

test("a package that Packagist does not list throws its status after one request", async () => {
	const packagistStub = stubPackagist()
	const thrownError = await createPackagistReader()("acme/unknown").catch((caughtError: unknown) => caughtError)
	expect(thrownError).toBeInstanceOf(PackageRegistryError)
	expect(thrownError).toMatchObject({ status: 404 })
	expect(packagistStub.requestedUrls).toHaveLength(1)
	expect(publicComposerPackages.hasName("acme/unknown")).toBe(false)
})

test("a response in another shape and a response past the size limit each fail the read", async () => {
	const readResponse = async (responseText: string): Promise<unknown> => {
		stubPackagist({ toFailureResponse: () => new Response(responseText) })
		return createPackagistReader()("acme/kettle").catch((caughtError: unknown) => caughtError)
	}

	// expect each response to fail in its own way
	const kettleList = toPackagistList("acme/kettle", KETTLE_RELEASES)
	expect(await readResponse("not json")).toBeInstanceOf(SyntaxError)
	expect(await readResponse("[]")).toMatchObject({ name: "ZodError" })
	expect(await readResponse(JSON.stringify({ packages: { "acme/teapot": [] } }))).toMatchObject({ name: "ZodError" })
	expect(await readResponse(JSON.stringify({ packages: { "acme/kettle": [{ version: 2 }] } }))).toMatchObject({
		name: "ZodError",
	})
	expect(await readResponse(JSON.stringify({ ...kettleList, padding: "x".repeat(6_000_000) }))).toBeInstanceOf(
		OversizedBodyError,
	)

	// record nothing as public after a failed read
	expect(publicComposerPackages.hasName("acme/kettle")).toBe(false)
})

test("a list as long as the longest public one is read", async () => {
	// 3,000 releases with 1.7 MB of text
	const releaseEntries = Array.from({ length: 3000 }, (_, releaseIndex) => ({
		version: `3.${3000 - releaseIndex}.0`,
		"published-time": "2026-04-01T08:00:00+00:00",
		source: { type: "git", url: "https://github.com/acme/kettle.git", reference: "a".repeat(40) },
		...(releaseIndex ? {} : { require: { php: ">=8.1" } }),
		description: "x".repeat(380),
	}))
	expect(JSON.stringify(releaseEntries).length).toBeGreaterThan(1_700_000)
	const releaseEvidence = await readReleaseEntries(releaseEntries, { minified: "composer/2.0" })
	expect(releaseEvidence.latestStablePackageVersion).toBe("3.3000.0")
	expect(releaseEvidence.packageMetadataByVersion["3.1.0"]?.engines).toEqual({ php: ">=8.1" })
})

test("a read recovers after a transient failure and fails with a transient error if Packagist stays down", async () => {
	const toUnavailableResponse = (): Response => new Response("unavailable", { status: 503 })
	const releasesByPackageName = { "acme/kettle": KETTLE_RELEASES }
	const briefOutageStub = stubPackagist({
		releasesByPackageName,
		repositories: kettleRepositories,
		toFailureResponse: (requestUrl, requestCount) =>
			requestUrl === KETTLE_LIST_URL && requestCount === 1 ? toUnavailableResponse() : undefined,
	})
	expect((await createPackagistReader()("acme/kettle")).latestStablePackageVersion).toBe("v2.1.0")
	expect(briefOutageStub.requestedUrls.filter((requestedUrl) => requestedUrl === KETTLE_LIST_URL)).toHaveLength(2)

	// expect the read to end after its retries
	const outageStub = stubPackagist({ releasesByPackageName, toFailureResponse: toUnavailableResponse })
	const thrownError = await createPackagistReader()("acme/kettle").catch((caughtError: unknown) => caughtError)
	expect(isTransientDependency(thrownError, "registry")).toBe(true)
	expect(outageStub.requestedUrls).toHaveLength(5)
})

test("every request takes Packagist's slot of 1.2 seconds, a retry included", async () => {
	stubPackagist({
		releasesByPackageName: { "acme/kettle": KETTLE_RELEASES },
		repositories: kettleRepositories,
		toFailureResponse: (requestUrl, requestCount) =>
			requestUrl === KETTLE_LIST_URL && requestCount === 1 ? new Response("unavailable", { status: 503 }) : undefined,
	})
	const takeSlotSpy = spyOn(redisRateLimits, "takeRateLimitSlot").mockResolvedValue(0)
	await createPackagistReader()("acme/kettle")

	// expect a slot for each request. a request ends within 12 seconds, so at most ten are open at once
	const packagistSlot = { key: "rate-limit:packagist-requests", slotMs: 1200 }
	expect(takeSlotSpy.mock.calls).toEqual([[packagistSlot], [packagistSlot]])
})

test("a stopped Inspection sends nothing", async () => {
	const packagistStub = stubPackagist({ releasesByPackageName: { "acme/kettle": KETTLE_RELEASES } })
	const stoppedSignal = AbortSignal.abort(new Error("stopped"))
	await expect(createPackagistReader({ signal: stoppedSignal })("acme/kettle")).rejects.toThrow("stopped")
	expect(packagistStub.requestedUrls).toEqual([])
})

test("a cached list is used only after Packagist confirms its entity tag", async () => {
	const kettleList = toPackagistList("acme/kettle", KETTLE_RELEASES)
	const packagistStub = stubPackagist({
		repositories: kettleRepositories,
		toFailureResponse: (requestUrl, requestCount) => {
			if (requestUrl !== KETTLE_LIST_URL) {
				return undefined
			}
			return requestCount === 1
				? Response.json(kettleList, { headers: { etag: '"kettle-1"' } })
				: new Response(null, { status: 304 })
		},
	})
	const firstEvidence = await createPackagistReader({ isPublicRepository: false })("acme/kettle")
	expect(await createPackagistReader({ isPublicRepository: false })("acme/kettle")).toEqual(firstEvidence)

	// expect the entity tag of the first response in the second request
	const kettleListHeaders = packagistStub.requestHeaders.filter(
		(_, i) => packagistStub.requestedUrls[i] === KETTLE_LIST_URL,
	)
	expect(kettleListHeaders.map((requestHeaders) => requestHeaders.get("if-none-match"))).toEqual([null, '"kettle-1"'])

	// prove nothing with a list that a private repository's read cached. a public repository's confirmed read records it
	expect(publicComposerPackages.hasName("acme/kettle")).toBe(false)
	await createPackagistReader()("acme/kettle")
	expect(publicComposerPackages.hasName("acme/kettle")).toBe(true)
})

test("only a public repository's read records a package's versions as public", async () => {
	stubPackagist({ releasesByPackageName: { "acme/kettle": KETTLE_RELEASES }, repositories: kettleRepositories })
	const kettleVersion = {
		packageName: "acme/kettle",
		packageVersion: "v2.0.0",
		lockedHash: toPackageCommit("acme/kettle", "v2.0.0"),
	}
	await createPackagistReader({ isPublicRepository: false })("acme/kettle")
	expect(publicComposerPackages.hasVersion(kettleVersion)).toBe(false)
	expect(publicComposerPackages.hasName("acme/kettle")).toBe(false)

	// expect every version that Packagist returned to a public repository's read, a later one too
	await createPackagistReader()("acme/kettle")
	expect(publicComposerPackages.hasVersion(kettleVersion)).toBe(true)
	expect(
		publicComposerPackages.hasVersion({
			...kettleVersion,
			packageVersion: "v3.0.0",
			lockedHash: toPackageCommit("acme/kettle", "v3.0.0"),
		}),
	).toBe(true)

	// refuse another name, version or commit, and a version with no commit
	expect(publicComposerPackages.hasVersion({ ...kettleVersion, packageName: "acme/teapot" })).toBe(false)
	expect(publicComposerPackages.hasVersion({ ...kettleVersion, packageVersion: "v2.0.1" })).toBe(false)
	expect(publicComposerPackages.hasVersion({ ...kettleVersion, lockedHash: "a".repeat(40) })).toBe(false)
	expect(publicComposerPackages.hasVersion({ ...kettleVersion, lockedHash: "" })).toBe(false)
})
