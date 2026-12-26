// the locks of Ruby projects, a stub of RubyGems.org that returns the documents recorded from it and the gems that a test
// adds, and the Ruby project that the Tech Stack tests share
import { mock, spyOn } from "bun:test"
import * as redisRateLimits from "@carlnotes/db/redisRateLimits"
import recording from "../fixtures/rubygems-recording.json"
import { clearRubyGemsRegistryReads } from "./gemReleaseEvidence"
import { type PackageRegistryStub, type StubRepository, stubPackageRegistry } from "./packageRegistryTestFixtures"
import { readPackageReport } from "./packageReportTestFixtures"

/**
 * Returns the text of a Gemfile.lock that installs gems from RubyGems.org. Each gem has its version and its needs, as
 * in `{ "faraday 2.9.0": ["faraday-net_http (>= 2.0)"] }`. The other sections come before the section of the gems.
 */
export function toGemfileLock(neededGemsByGem: Record<string, string[]>, otherSections = ""): string {
	const gemLines = Object.entries(neededGemsByGem).flatMap(([gemLabel, neededGems]) => [
		`    ${gemLabel.replace(" ", " (")})`,
		...neededGems.map((neededGem) => `      ${neededGem}`),
	])
	return [
		otherSections,
		"GEM",
		"  remote: https://rubygems.org/",
		"  specs:",
		...gemLines,
		"",
		"PLATFORMS",
		"  ruby",
		"",
		"BUNDLED WITH",
		"   2.6.2",
		"",
	].join("\n")
}

/**
 * The start of the addresses of a gem's release list and of the description of a release.
 */
export const RELEASE_LISTS_URL = "https://index.rubygems.org/info/"
export const RELEASES_URL = "https://rubygems.org/api/v2/rubygems/"

/**
 * A release that a test adds to RubyGems.org.
 */
export type StubGemRelease = {
	version: string
	publishedAt: string
	// the gems that the release needs and the versions of Ruby that it allows, as the list writes them
	neededGems?: string
	rubyRequirement?: string
	// the pages that the release links. its source is acme/kettle unless a test names another one
	releaseLinks?: Record<string, string | null>
}

/**
 * Returns the checksum that the tests give the file of a release.
 */
export function toFileChecksum(gemName: string, gemVersion: string): string {
	return new Bun.CryptoHasher("sha256").update(`${gemName} ${gemVersion}`).digest("hex")
}

/** Returns the release list of a gem as RubyGems.org writes it, in the order of the given releases. */
export function toGemReleaseList(gemName: string, stubReleases: StubGemRelease[]): string {
	const releaseLines = stubReleases.map(
		({ version: gemVersion, publishedAt, neededGems = "", rubyRequirement = ">= 3.0" }) =>
			`${gemVersion} ${neededGems}|checksum:${toFileChecksum(gemName, gemVersion)},ruby:${rubyRequirement},created_at:${publishedAt}`,
	)
	return ["---", ...releaseLines, ""].join("\n")
}

type StubRubyGems = {
	// gems beside the recorded ones, by name
	releasesByGemName?: Record<string, StubGemRelease[]>
	repositories?: Record<string, StubRepository>
	// the response of a request that fails, by the request's url and how many times that url was requested
	toFailureResponse?: (requestUrl: string, requestCount: number) => Response | undefined
}

// the stub that runs now. the next stub or the end of the test restores the real fetch
let activeStub: PackageRegistryStub | undefined

/**
 * Starts the stub in place of an earlier stub of the same test. The rate limit that all processes share lets every
 * request through, and no wait takes time.
 */
export function stubRubyGems({
	releasesByGemName = {},
	repositories: stubRepositories = { "acme/kettle": {} },
	toFailureResponse,
}: StubRubyGems = {}): PackageRegistryStub {
	activeStub?.restoreFetch()
	spyOn(redisRateLimits, "takeRateLimitSlot").mockResolvedValue(0)
	spyOn(Bun, "sleep").mockImplementation(async () => {})

	// the recorded documents and the documents that the test adds
	const documentsByPath: Record<string, unknown> = { ...recording }
	for (const [gemName, stubReleases] of Object.entries(releasesByGemName)) {
		documentsByPath[`info/${gemName}`] = toGemReleaseList(gemName, stubReleases)
		for (const { version: gemVersion, releaseLinks } of stubReleases) {
			documentsByPath[`api/v2/rubygems/${gemName}/versions/${gemVersion}.json`] = {
				source_code_uri: "https://github.com/acme/kettle",
				...releaseLinks,
			}
		}
	}
	activeStub = stubPackageRegistry({
		registryHost: ["index.rubygems.org", "rubygems.org"],
		toRegistryResponse: (requestPath) => {
			const stubDocument = documentsByPath[requestPath]
			if (stubDocument === undefined) {
				return new Response("This gem could not be found", { status: 404 })
			}
			return typeof stubDocument === "string" ? new Response(stubDocument) : Response.json(stubDocument)
		},
		repositories: stubRepositories,
		toFailureResponse,
	})
	return activeStub
}

/**
 * Restores the real fetch and wait after a test, and forgets every version that the test proved public.
 */
export function restoreRubyGems(): void {
	activeStub?.restoreFetch()
	activeStub = undefined
	mock.restore()
	clearRubyGemsRegistryReads()
}

/**
 * Lists the requests that went to RubyGems.org.
 */
export function toRubyGemsRequests(requestedUrls: string[]): string[] {
	return requestedUrls.filter((requestedUrl) => new URL(requestedUrl).host.endsWith("rubygems.org"))
}

// the shared project. it declares faraday on line 3 of its Gemfile and calls it on line 3 of its service
export const GEMFILE_TEXT = 'source "https://rubygems.org"\n\ngem "faraday", "~> 2.9"\n'
export const EXPORT_PATH = "app/services/rental_export.rb"
export const EXPORT_FILE_TEXT = `class RentalExport
  def connection
    Faraday.new(url: "https://bikes.acme.example")
  end
end
`

// what the shared project installs, and the repository of the gem that RubyGems.org's recorded releases link. the newest
// release adds to the called method
export const FARADAY_LOCK = toGemfileLock({
	"faraday 2.9.0": ["faraday-net_http (>= 2.0, < 3.2)"],
	"faraday-net_http 3.1.0": ["net-http"],
	"net-http 0.4.1": ["uri"],
	"uri 1.0.2": [],
})
export const FARADAY_REPOSITORY: StubRepository = {
	releases: [
		{ tagName: "v2.17.0", publishedAt: "2026-12-21T20:04:38Z", body: "- Add a retry limit to `Faraday.new`" },
		{ tagName: "v2.16.0", publishedAt: "2026-12-09T10:55:26Z", body: "- Fix a header" },
	],
	// the repository has no changelog at the tag
	filesByTag: { "v2.17.0": {} },
}

type PackageReportOptions = Parameters<typeof readPackageReport>[0]

/**
 * Runs Tech Stack over the shared project, or over the files that a test gives, as of 25 December 2026. Every recorded
 * release is older.
 */
export function readRubyPackageReport({
	snapshotFiles = new Map([
		["Gemfile", GEMFILE_TEXT],
		[EXPORT_PATH, EXPORT_FILE_TEXT],
	]),
	packageMetadata = [["Gemfile.lock", FARADAY_LOCK]],
	...packageChangeRead
}: Partial<PackageReportOptions> = {}): ReturnType<typeof readPackageReport> {
	const asOf = new Date("2026-12-25T00:00:00Z")
	return readPackageReport({ snapshotFiles, packageMetadata, asOf, ...packageChangeRead })
}
