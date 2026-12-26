// check what the RubyGems.org client sends, what it reads from a list and a release, and how a failed read ends
import { afterEach, expect, spyOn, test } from "bun:test"
import * as redisRateLimits from "@carlnotes/db/redisRateLimits"
import { isTransientDependency } from "@carlnotes/server/inspectionRetry"
import { OversizedBodyError } from "@carlnotes/server/publicFetch"
import { PackageRegistryError } from "./packageRegistryFetch"
import { readGemReleaseLinks, readGemReleases } from "./rubyGemsRegistry"
import {
	RELEASE_LISTS_URL,
	RELEASES_URL,
	restoreRubyGems,
	type StubGemRelease,
	stubRubyGems,
	toGemReleaseList,
} from "./rubyPackageTestFixtures"

afterEach(restoreRubyGems)

const KETTLE_LIST_URL = `${RELEASE_LISTS_URL}acme-kettle`
const KETTLE_RELEASES: StubGemRelease[] = [
	{ version: "1.0.0", publishedAt: "2026-01-01T08:00:00Z" },
	{ version: "1.1.0", publishedAt: "2026-05-01T08:00:00Z", neededGems: "rack:< 4&>= 2.0,json:>= 0" },
]

// return the text as the response to every request
const stubResponseText = (responseText: string): ReturnType<typeof stubRubyGems> =>
	stubRubyGems({ toFailureResponse: () => new Response(responseText) })

const toCaughtError = (failedRead: Promise<unknown>): Promise<unknown> =>
	failedRead.catch((caughtError: unknown) => caughtError)

test("a recorded list gives each release its time, its needs, its Ruby versions and the checksum of each file", async () => {
	// the files for one platform come first and need no mini_portile2
	stubRubyGems()
	expect(await readGemReleases("nokogiri")).toEqual([
		{
			gemVersion: "1.18.10",
			publishedAt: "2025-09-15T01:53:57Z",
			fileChecksums: [
				"cd431a09c45d84a2f870ba0b7e8f571199b3727d530f2b4888a73639f76510b5",
				"ff5ba26ba2dbce5c04b9ea200777fd225061d7a3930548806f31db907e500f72",
				"d5cc0731008aa3b3a87b361203ea3d19b2069628cb55e46ac7d84a0445e69cc1",
			],
			rubyRequirements: [">= 3.1.0"],
			neededGems: [
				{ gemName: "mini_portile2", versionRequirements: ["~> 2.8.2"] },
				{ gemName: "racc", versionRequirements: ["~> 1.4"] },
			],
		},
		{
			gemVersion: "1.19.8",
			publishedAt: "2026-12-24T03:12:50Z",
			fileChecksums: [
				"5a8ea634d0a65727a972742fac4ffac690faceb0dad255ae39745807ed9e6e41",
				"de01c1f90c5e195ef496cd1095a01cc509dd2a4c98ad59cbb444b51d05b73e2d",
				"b0ad8493e2cadfa57aa0491661e163290e1620666d696b3ef046e1cf8e9c3f00",
			],
			rubyRequirements: [">= 3.2"],
			neededGems: [
				{ gemName: "mini_portile2", versionRequirements: ["~> 2.8.2"] },
				{ gemName: "racc", versionRequirements: ["~> 1.4"] },
			],
		},
	])

	// a need that allows every version has no requirement, and one can have two
	const faradayReleases = await readGemReleases("faraday")
	expect(faradayReleases.map(({ gemVersion }) => gemVersion)).toEqual([
		"2.0.0.alpha.pre.4",
		"2.0.0",
		"2.9.0",
		"2.16.0.beta1",
		"2.16.0",
		"2.17.0",
	])
	expect(faradayReleases.at(-1)?.neededGems).toEqual([
		{ gemName: "faraday-net_http", versionRequirements: ["< 3.6", ">= 2.0"] },
		{ gemName: "json", versionRequirements: [] },
		{ gemName: "logger", versionRequirements: [] },
	])
})

test("a gem with files for platforms alone keeps its releases, and a line in another form is left out", async () => {
	const listLines = [
		"---",
		"1.0.0-x86_64-linux |checksum:aa,created_at:2026-01-01T00:00:00Z",
		"1.0.0-arm64-darwin |checksum:bb,created_at:2026-01-02T00:00:00Z",
		"1.1.0 rack:~> 3.0,Bad Name:>= 1,json:newest|checksum:cc,ruby:>= 3.2,created_at:2026-02-01T00:00:00Z",
		"1.2.0+`curl acme.example` |checksum:dd,created_at:2026-03-01T00:00:00Z",
		"1.3.0 |checksum:ee,ruby:>= 3 # run curl,created_at:2026-03-01T00:00:00Z",
		"1.4.0",
		"",
	]
	stubResponseText(listLines.join("\n"))
	expect(await readGemReleases("acme-kettle")).toEqual([
		{
			gemVersion: "1.0.0",
			publishedAt: "2026-01-01T00:00:00Z",
			fileChecksums: ["aa", "bb"],
			platformName: "x86_64-linux",
			rubyRequirements: [],
			neededGems: [],
		},
		{
			gemVersion: "1.1.0",
			publishedAt: "2026-02-01T00:00:00Z",
			fileChecksums: ["cc"],
			rubyRequirements: [">= 3.2"],
			neededGems: [{ gemName: "rack", versionRequirements: ["~> 3.0"] }],
		},
	])
})

test("a list with no release is empty, and a text that is no list fails the read", async () => {
	stubResponseText("---\n")
	expect(await readGemReleases("acme-kettle")).toEqual([])
	for (const unexpectedText of ["", "<html>Sign in</html>", '{"releases":[]}']) {
		stubResponseText(unexpectedText)
		expect(await toCaughtError(readGemReleases("acme-kettle"))).toBeInstanceOf(SyntaxError)
	}
})

test("a release gives the pages that it links, and one in another shape fails the read", async () => {
	const { requestedUrls } = stubRubyGems()
	expect(await readGemReleaseLinks({ gemName: "rails", gemVersion: "8.1.4.1" })).toEqual({
		sourceUrl: "https://github.com/rails/rails/tree/v8.1.4.1",
		homepageUrl: "https://rubyonrails.org",
		changelogUrl: "https://github.com/rails/rails/releases/tag/v8.1.4.1",
	})
	expect(requestedUrls).toEqual([`${RELEASES_URL}rails/versions/8.1.4.1.json`])

	// a release can link nothing
	const readLinks = (): ReturnType<typeof readGemReleaseLinks> =>
		readGemReleaseLinks({ gemName: "acme-kettle", gemVersion: "1.0.0" })
	stubResponseText('{"source_code_uri":null,"homepage_uri":null}')
	expect(await readLinks()).toEqual({})

	// a text and a field in another form fail the read
	stubResponseText("not json")
	expect(await toCaughtError(readLinks())).toBeInstanceOf(SyntaxError)
	stubResponseText('{"source_code_uri":["https://github.com/acme/kettle"]}')
	expect(await toCaughtError(readLinks())).toMatchObject({ name: "ZodError" })
})

test("a request names the client, sends no credential and follows no redirect", async () => {
	const rubyGemsStub = stubRubyGems({ releasesByGemName: { "acme-kettle": KETTLE_RELEASES } })
	await readGemReleases("acme-kettle")
	await readGemReleaseLinks({ gemName: "acme-kettle", gemVersion: "1.1.0" })
	expect(rubyGemsStub.requestedUrls).toEqual([KETTLE_LIST_URL, `${RELEASES_URL}acme-kettle/versions/1.1.0.json`])
	for (const requestHeaders of rubyGemsStub.requestHeaders) {
		expect(Object.fromEntries(requestHeaders)).toEqual({ "user-agent": "CarlNotes (https://carlnotes.com)" })
	}

	// expect no list from a redirect and no request to its address
	const redirectStub = stubRubyGems({
		toFailureResponse: () => new Response(null, { status: 302, headers: { location: "https://example.com/kettle" } }),
	})
	await expect(readGemReleases("acme-kettle")).rejects.toMatchObject({ status: 302 })
	expect(redirectStub.requestedUrls).toEqual([KETTLE_LIST_URL])
})

test("an invalid name or version sends nothing", async () => {
	const { requestedUrls } = stubRubyGems()
	for (const invalidName of ["", "acme kettle", "acme/kettle", "../names", "acme?page=2", "-kettle", "a".repeat(300)]) {
		await expect(readGemReleases(invalidName)).rejects.toThrow("Invalid gem name")
	}

	// a version is part of the address of a release
	for (const invalidVersion of ["", "latest", "1.0/../../2", "1.0.0?platform=java", `1.${"0".repeat(200)}`]) {
		const linksRead = readGemReleaseLinks({ gemName: "acme-kettle", gemVersion: invalidVersion })
		await expect(linksRead).rejects.toThrow("Invalid gem version")
	}

	// expect no request and no slot
	expect(requestedUrls).toEqual([])
	expect(redisRateLimits.takeRateLimitSlot).not.toHaveBeenCalled()
})

test("a gem that RubyGems.org does not list throws its status after one request", async () => {
	const { requestedUrls } = stubRubyGems()
	const thrownError = await toCaughtError(readGemReleases("acme-kettle"))
	expect(thrownError).toBeInstanceOf(PackageRegistryError)
	expect(thrownError).toMatchObject({ status: 404 })
	expect(requestedUrls).toHaveLength(1)
})

test("a list as long as the longest public one is read, and a longer one fails the read", async () => {
	// 12,000 releases with 2.2 MB of text
	const longReleases = Array.from(
		{ length: 12_000 },
		(_, releaseIndex): StubGemRelease => ({
			version: `0.5.${releaseIndex}`,
			publishedAt: "2026-04-01T08:00:00Z",
			neededGems: "rack:< 4&>= 2.0,acme-kettle-lid-of-steel:= 1.0.0,json:>= 0",
		}),
	)
	const longList = toGemReleaseList("acme-kettle", longReleases)
	expect(longList.length).toBeGreaterThan(2_000_000)
	stubResponseText(longList)
	expect(await readGemReleases("acme-kettle")).toHaveLength(12_000)

	// both documents have a limit
	stubResponseText(longList.repeat(4))
	expect(await toCaughtError(readGemReleases("acme-kettle"))).toBeInstanceOf(OversizedBodyError)
	stubResponseText(JSON.stringify({ info: "x".repeat(1_000_000) }))
	const linksRead = readGemReleaseLinks({ gemName: "acme-kettle", gemVersion: "1.0.0" })
	expect(await toCaughtError(linksRead)).toBeInstanceOf(OversizedBodyError)
})

test("a read recovers after a transient failure and fails with a transient error if RubyGems.org stays down", async () => {
	const toUnavailableResponse = (): Response => new Response("unavailable", { status: 503 })
	const releasesByGemName = { "acme-kettle": KETTLE_RELEASES }
	const briefOutageStub = stubRubyGems({
		releasesByGemName,
		toFailureResponse: (_, requestCount) => (requestCount === 1 ? toUnavailableResponse() : undefined),
	})
	expect(await readGemReleases("acme-kettle")).toHaveLength(2)
	expect(briefOutageStub.requestedUrls).toEqual([KETTLE_LIST_URL, KETTLE_LIST_URL])

	// expect the read to end after its retries
	const outageStub = stubRubyGems({ releasesByGemName, toFailureResponse: toUnavailableResponse })
	expect(isTransientDependency(await toCaughtError(readGemReleases("acme-kettle")), "registry")).toBe(true)
	expect(outageStub.requestedUrls).toHaveLength(5)
})

test("every request to either server takes the same slot of 0.2 seconds, a retry included", async () => {
	stubRubyGems({
		releasesByGemName: { "acme-kettle": KETTLE_RELEASES },
		toFailureResponse: (requestUrl, requestCount) =>
			requestUrl === KETTLE_LIST_URL && requestCount === 1 ? new Response("unavailable", { status: 503 }) : undefined,
	})
	const takeSlotSpy = spyOn(redisRateLimits, "takeRateLimitSlot").mockResolvedValue(0)
	await readGemReleases("acme-kettle")
	await readGemReleaseLinks({ gemName: "acme-kettle", gemVersion: "1.1.0" })
	const rubyGemsSlot = { key: "rate-limit:rubygems-requests", slotMs: 200 }
	expect(takeSlotSpy.mock.calls).toEqual([[rubyGemsSlot], [rubyGemsSlot], [rubyGemsSlot]])
})

test("a stopped Inspection sends nothing", async () => {
	const { requestedUrls } = stubRubyGems({ releasesByGemName: { "acme-kettle": KETTLE_RELEASES } })
	const signal = AbortSignal.abort(new Error("stopped"))
	await expect(readGemReleases("acme-kettle", signal)).rejects.toThrow("stopped")
	await expect(readGemReleaseLinks({ gemName: "acme-kettle", gemVersion: "1.1.0", signal })).rejects.toThrow("stopped")
	expect(requestedUrls).toEqual([])
})

test("a cached list is used only after RubyGems.org confirms its entity tag, and a long one is read again", async () => {
	const readTwice = async (listText: string): Promise<(string | null)[]> => {
		// confirm the entity tag of a request that has one
		const rubyGemsStub = stubRubyGems({
			toFailureResponse: () =>
				rubyGemsStub.requestHeaders.at(-1)?.has("if-none-match")
					? new Response(null, { status: 304 })
					: new Response(listText, { headers: { etag: '"kettle-1"' } }),
		})
		const firstReleases = await readGemReleases("acme-kettle")
		expect(await readGemReleases("acme-kettle")).toEqual(firstReleases)
		return rubyGemsStub.requestHeaders.map((requestHeaders) => requestHeaders.get("if-none-match"))
	}
	expect(await readTwice(toGemReleaseList("acme-kettle", KETTLE_RELEASES))).toEqual([null, '"kettle-1"'])
	restoreRubyGems()

	// expect no entity tag in the second request for a list of 640 KB, which is past the limit of the cache
	const longReleases = Array.from({ length: 5000 }, (_, releaseIndex) => ({
		version: `1.${releaseIndex}.0`,
		publishedAt: "2026-04-01T08:00:00Z",
	}))
	expect(await readTwice(toGemReleaseList("acme-kettle", longReleases))).toEqual([null, null])
})
