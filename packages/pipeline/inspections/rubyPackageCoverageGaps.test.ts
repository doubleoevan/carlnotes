// check the gaps that an outage of RubyGems.org, a missing gem, an unexpected response and a missing version leave
import { afterEach, expect, test } from "bun:test"
import { files as npmFiles, npmLockRow } from "./packageChangeTestFixtures"
import { PackageRegistryError } from "./packageRegistryFetch"
import {
	EXPORT_FILE_TEXT,
	EXPORT_PATH,
	FARADAY_REPOSITORY,
	RELEASE_LISTS_URL,
	RELEASES_URL,
	readRubyPackageReport,
	restoreRubyGems,
	type StubGemRelease,
	stubRubyGems,
	toGemfileLock,
	toRubyGemsRequests,
} from "./rubyPackageTestFixtures"

afterEach(restoreRubyGems)

const OUTAGE_REASON = "Couldn’t read the package metadata from RubyGems.org."
const UNKNOWN_NAMES_REASON =
	"Couldn’t tell which code uses this package, because Carl doesn’t know the names that it defines."
const stubRepositories = { "lostisland/faraday": FARADAY_REPOSITORY }
const toUnavailableResponse = (): Response => new Response("unavailable", { status: 503 })

// an app of three gems, each one from RubyGems.org
const shopFiles = new Map([
	["Gemfile", 'source "https://rubygems.org"\n\ngem "faraday"\ngem "pundit"\ngem "nokogiri"\n'],
	[EXPORT_PATH, EXPORT_FILE_TEXT],
])
const shopLock = toGemfileLock({ "faraday 2.9.0": [], "nokogiri 1.19.8": [], "pundit 2.4.0": [] })
const readShopReport = (
	reportOptions: Parameters<typeof readRubyPackageReport>[0] = {},
): ReturnType<typeof readRubyPackageReport> =>
	readRubyPackageReport({
		snapshotFiles: shopFiles,
		packageMetadata: [["Gemfile.lock", shopLock]],
		...reportOptions,
	})

test("a lookup that recovers leaves no gap", async () => {
	const { requestedUrls } = stubRubyGems({
		repositories: stubRepositories,
		toFailureResponse: (requestedUrl, requestCount) =>
			requestedUrl.includes("rubygems.org") && requestCount === 1 ? toUnavailableResponse() : undefined,
	})
	const { packageChanges, packageCoverageGaps } = await readRubyPackageReport()
	expect(packageChanges).toMatchObject([{ packageName: "faraday", targetPackageVersion: "2.17.0" }])
	expect(packageCoverageGaps).toEqual([])
	expect(toRubyGemsRequests(requestedUrls)).toHaveLength(4)
})

test("an outage costs one gem's retries, leaves one reason and still ends with a report", async () => {
	// keep RubyGems.org down past its retries, beside an npm package that has a change
	const { requestedUrls } = stubRubyGems({ toFailureResponse: toUnavailableResponse })
	const {
		packageChanges,
		packageCoverageGaps,
		fixes: packageFixes,
		unfinishedSubjects,
	} = await readShopReport({
		snapshotFiles: new Map([...npmFiles, ...shopFiles]),
		packageMetadata: [["Gemfile.lock", shopLock], npmLockRow],
	})

	// expect the npm package to keep its change and its Fix Prompt, and the report to be graded on it
	expect(packageChanges.map(({ packageName }) => packageName)).toEqual(["pages"])
	expect(Object.keys(packageFixes)).toEqual([packageChanges[0]?.packageChangeActionId ?? ""])
	expect(unfinishedSubjects).toEqual([])

	// only the first gem was asked about, five times, and every gem has the one reason
	expect(new Set(requestedUrls)).toEqual(new Set([`${RELEASE_LISTS_URL}faraday`]))
	expect(requestedUrls).toHaveLength(5)
	expect(packageCoverageGaps).toEqual(
		["faraday", "pundit", "nokogiri"].map((packageName) => ({ packageName, packageCoverageReason: OUTAGE_REASON })),
	)
})

test("an outage between the list and the latest release ends the lookups too", async () => {
	const { requestedUrls } = stubRubyGems({
		repositories: stubRepositories,
		toFailureResponse: (requestedUrl) => (requestedUrl.startsWith(RELEASES_URL) ? toUnavailableResponse() : undefined),
	})
	const { packageChanges, packageCoverageGaps } = await readShopReport()
	expect(packageChanges).toEqual([])
	expect(packageCoverageGaps.map(({ packageCoverageReason }) => packageCoverageReason)).toEqual(
		Array.from({ length: 3 }, () => OUTAGE_REASON),
	)
	expect(toRubyGemsRequests(requestedUrls)).toHaveLength(6)
})

test("a repository of Ruby alone leaves Stack health unfinished after an outage", async () => {
	stubRubyGems({ toFailureResponse: toUnavailableResponse })
	const { packageChanges, packageCoverageGaps, unfinishedSubjects } = await readRubyPackageReport()
	expect(packageChanges).toEqual([])
	expect(packageCoverageGaps).toEqual([{ packageName: "faraday", packageCoverageReason: OUTAGE_REASON }])
	expect(unfinishedSubjects).toEqual(["stackHealth"])
})

test("a gem that is missing or returned in another shape leaves a gap of its own, with no retry", async () => {
	const { requestedUrls } = stubRubyGems({
		toFailureResponse: (requestedUrl) => {
			if (requestedUrl.endsWith("/faraday")) {
				return new Response("This gem could not be found", { status: 404 })
			}
			return requestedUrl.endsWith("/pundit") ? new Response("<html>Sign in</html>") : undefined
		},
	})
	const { packageCoverageGaps, unfinishedSubjects } = await readShopReport()

	// expect one request for each gem. the listed gem leaves the report graded
	expect(requestedUrls).toHaveLength(3)
	expect(packageCoverageGaps).toEqual([
		{ packageName: "faraday", packageCoverageReason: "RubyGems.org did not list this package." },
		{ packageName: "pundit", packageCoverageReason: "Couldn’t parse the RubyGems.org metadata." },
	])
	expect(unfinishedSubjects).toEqual([])
})

test("a latest release that cannot be read or links no repository says why its notes are missing", async () => {
	const missingNotesReason = "Missing release notes or dates for 2.16.0, 2.17.0."
	const readReasons = async (releaseDocument: unknown): Promise<(string | undefined)[]> => {
		stubRubyGems({
			repositories: stubRepositories,
			toFailureResponse: (requestedUrl) =>
				requestedUrl.startsWith(RELEASES_URL) ? Response.json(releaseDocument) : undefined,
		})
		const { packageCoverageGaps } = await readRubyPackageReport()
		return packageCoverageGaps.map(({ packageCoverageReason }) => packageCoverageReason)
	}
	expect(await readReasons({ homepage_uri: 7 })).toEqual([
		"Couldn’t read what a release says about itself on RubyGems.org.",
		missingNotesReason,
	])
	expect(await readReasons({ homepage_uri: "https://kettle.acme.example" })).toEqual([
		"The package lists no source repository on RubyGems.org.",
		missingNotesReason,
	])
	expect(await readReasons({ source_code_uri: "https://gitlab.com/acme/kettle" })).toEqual([
		"The listed repository isn’t a supported GitHub URL.",
		missingNotesReason,
	])
})

test("a gemspec at the root that cannot be read leaves a gap, because plain tags then count for nothing", async () => {
	stubRubyGems({
		releasesByGemName: {
			faraday: [
				{ version: "2.9.0", publishedAt: "2024-01-09T00:00:00Z" },
				{ version: "2.10.0", publishedAt: "2026-10-01T00:00:00Z" },
			],
		},
		repositories: {
			"acme/kettle": {
				releases: [{ tagName: "v2.10.0", publishedAt: "2026-10-01T00:00:00Z", body: "- Add retries to `Faraday.new`" }],
			},
		},
		toFailureResponse: (requestedUrl) =>
			requestedUrl.includes("faraday.gemspec") ? new Response("teapot", { status: 418 }) : undefined,
	})
	const { packageChanges, packageCoverageGaps } = await readRubyPackageReport()
	expect(packageChanges).toEqual([])
	expect(packageCoverageGaps).toEqual([
		{ packageName: "faraday", packageCoverageReason: "Couldn’t read the gemspec at the root of the repository." },
		{ packageName: "faraday", packageCoverageReason: "Missing release notes or dates for 2.10.0." },
	])
})

test("an Inspection looks up at most 1,000 gems and says how many it skipped", async () => {
	const gemNames = Array.from({ length: 1_002 }, (_, gemIndex) => `acme-kettle${gemIndex}`)
	const lookedUpNames: string[] = []
	const { packageCoverageGaps } = await readRubyPackageReport({
		snapshotFiles: new Map([
			["Gemfile", ['source "https://rubygems.org"', ...gemNames.map((gemName) => `gem "${gemName}"`)].join("\n")],
		]),
		packageMetadata: [
			["Gemfile.lock", toGemfileLock(Object.fromEntries(gemNames.map((gemName) => [`${gemName} 1.0.0`, []])))],
		],
		loadGemEvidence: (gemName) => {
			lookedUpNames.push(gemName)
			return Promise.reject(new PackageRegistryError(404))
		},
	})
	expect(lookedUpNames).toEqual(gemNames.slice(0, 1_000))
	expect(packageCoverageGaps).toContainEqual({
		packageCoverageReason: "Carl looks up at most 1,000 packages on RubyGems.org, so he skipped 2.",
	})
	expect(packageCoverageGaps).toContainEqual({
		packageName: "acme-kettle0",
		filePath: "Gemfile",
		packageCoverageReason: UNKNOWN_NAMES_REASON,
	})
})

test("a stopped Inspection asks about no further gem and keeps the changes that it found", async () => {
	stubRubyGems({ repositories: stubRepositories })

	// stop the Inspection while the first of three gems is looked up
	const stopCheckResults = [false, true]
	const { packageChanges, packageCoverageGaps } = await readShopReport({
		stopRequested: async () => stopCheckResults.shift() ?? true,
	})
	expect(packageChanges).toMatchObject([{ packageName: "faraday", targetPackageVersion: "2.17.0" }])
	expect(packageCoverageGaps).toEqual([
		{ packageCoverageReason: "The Inspection was stopped before Carl looked up every package on RubyGems.org." },
	])
})

test("an installed version that RubyGems.org does not list has a gap and no change", async () => {
	stubRubyGems({ repositories: stubRepositories })
	const { packageChanges, packageCoverageGaps } = await readRubyPackageReport({
		packageMetadata: [["Gemfile.lock", toGemfileLock({ "faraday 2.9.1": [] })]],
	})
	expect(packageChanges).toEqual([])
	expect(packageCoverageGaps).toContainEqual({
		packageName: "faraday",
		packageCoverageReason: "The installed version 2.9.1 is missing from RubyGems.org.",
	})
})

test("a release after the Inspection and a pre-release are no target", async () => {
	const laterReleases: StubGemRelease[] = [
		{ version: "2.9.0", publishedAt: "2024-01-09T00:00:00Z" },
		{ version: "2.10.0.beta1", publishedAt: "2026-10-01T00:00:00Z" },
		{ version: "2.10.0", publishedAt: "2026-12-30T00:00:00Z" },
	]
	const { requestedUrls } = stubRubyGems({
		releasesByGemName: { faraday: laterReleases },
		repositories: stubRepositories,
	})
	const { packageChanges, packageCoverageGaps } = await readRubyPackageReport()
	expect(packageChanges).toEqual([])
	expect(packageCoverageGaps).toEqual([])

	// no later stable release was out at the time of the Inspection, so no links are read
	expect(requestedUrls).toEqual([`${RELEASE_LISTS_URL}faraday`])
})
