// check what leaves the system for a private repository: the gems that RubyGems.org is asked about, and the server
// addresses and credentials in a request, a Fix Prompt and a coverage reason
import { afterEach, expect, test } from "bun:test"
import { clearRubyGemsRegistryReads } from "./gemReleaseEvidence"
import {
	EXPORT_FILE_TEXT,
	EXPORT_PATH,
	FARADAY_REPOSITORY,
	RELEASE_LISTS_URL,
	readRubyPackageReport,
	restoreRubyGems,
	stubRubyGems,
	toFileChecksum,
	toGemfileLock,
	toRubyGemsRequests,
} from "./rubyPackageTestFixtures"

afterEach(restoreRubyGems)

const UNCONFIRMED_VERSION_REASON =
	"Carl skipped the RubyGems.org lookup because he couldn’t confirm this package version was public."

// every gem below is on RubyGems.org at the version of the lock. faraday is on the list of public gems too
const rubyGemsOptions = {
	releasesByGemName: {
		"acme-kettle": [{ version: "1.0.0", publishedAt: "2026-01-01T00:00:00Z" }],
		"acme-lid": [{ version: "2.0.0", publishedAt: "2026-01-01T00:00:00Z" }],
	},
	repositories: { "lostisland/faraday": FARADAY_REPOSITORY, "acme/kettle": {} },
}

// a private app that declares a public gem and two of its company
const shopFiles = new Map([
	["Gemfile", 'source "https://rubygems.org"\n\ngem "faraday"\ngem "acme-kettle"\ngem "acme-lid"\n'],
	[EXPORT_PATH, EXPORT_FILE_TEXT],
])
const LOCKED_GEMS = { "faraday 2.9.0": [], "acme-kettle 1.0.0": [], "acme-lid 2.0.0": [] }

// add the checksum of each gem's file to the lock, as Bundler does
function toChecksumLock(checksumsByGem: Record<string, string>): string {
	const checksumLines = Object.entries(checksumsByGem).map(
		([gemLabel, fileChecksum]) => `  ${gemLabel.replace(" ", " (")}) sha256=${fileChecksum}`,
	)
	return `${toGemfileLock(LOCKED_GEMS)}\nCHECKSUMS\n${checksumLines.join("\n")}\n`
}

const readShopReport = (
	gemfileLock = toGemfileLock(LOCKED_GEMS),
	isPrivate = true,
): ReturnType<typeof readRubyPackageReport> =>
	readRubyPackageReport({ snapshotFiles: shopFiles, packageMetadata: [["Gemfile.lock", gemfileLock]], isPrivate })

const toRequestedGems = (requestedUrls: string[]): string[] =>
	requestedUrls
		.filter((requestedUrl) => requestedUrl.startsWith(RELEASE_LISTS_URL))
		.map((requestedUrl) => requestedUrl.slice(RELEASE_LISTS_URL.length))

test("a private repository asks only about a gem that is on the list or on record as public", async () => {
	const firstStub = stubRubyGems(rubyGemsOptions)
	const firstReport = await readShopReport()
	expect(toRequestedGems(firstStub.requestedUrls)).toEqual(["faraday"])
	expect(JSON.stringify(firstStub.requestedUrls)).not.toContain("acme")
	expect(firstReport.packageChanges).toMatchObject([{ packageName: "faraday", targetPackageVersion: "2.17.0" }])

	// expect a reason for each gem that was not looked up
	const skippedGems = firstReport.packageCoverageGaps.filter(
		({ packageCoverageReason }) => packageCoverageReason === UNCONFIRMED_VERSION_REASON,
	)
	expect(skippedGems.map(({ packageName }) => packageName)).toEqual(["acme-kettle", "acme-lid"])

	// put one gem on record with a public repository's read of it
	await readRubyPackageReport({
		snapshotFiles: new Map([["Gemfile", 'source "https://rubygems.org"\n\ngem "acme-kettle"\n']]),
		packageMetadata: [["Gemfile.lock", toGemfileLock({ "acme-kettle 1.0.0": [] })]],
	})
	const laterStub = stubRubyGems(rubyGemsOptions)
	await readShopReport()
	expect(toRequestedGems(laterStub.requestedUrls)).toEqual(["faraday", "acme-kettle"])
	expect(JSON.stringify(laterStub.requestedUrls)).not.toContain("acme-lid")
})

test("a company's gem of a public name has another version or checksum, so its name stays inside", async () => {
	stubRubyGems(rubyGemsOptions)
	await readShopReport(undefined, false)

	// lock acme-kettle with its public checksum and acme-lid with another checksum
	const laterStub = stubRubyGems(rubyGemsOptions)
	const checksumLock = toChecksumLock({
		"acme-kettle 1.0.0": toFileChecksum("acme-kettle", "1.0.0"),
		"acme-lid 2.0.0": "0".repeat(64),
	})
	await readShopReport(checksumLock)
	expect(toRequestedGems(laterStub.requestedUrls)).toEqual(["faraday", "acme-kettle"])

	// expect no request about a version that RubyGems.org does not list
	const otherStub = stubRubyGems(rubyGemsOptions)
	await readShopReport(toGemfileLock({ "faraday 2.9.0": [], "acme-kettle 1.0.1": [], "acme-lid 2.0.0.pre": [] }))
	expect(toRequestedGems(otherStub.requestedUrls)).toEqual(["faraday"])
})

test("the record is checked right before each request", async () => {
	stubRubyGems(rubyGemsOptions)
	await readShopReport(undefined, false)

	// clear the record while acme-kettle is read. acme-lid is then no longer on record
	const laterStub = stubRubyGems({
		...rubyGemsOptions,
		toFailureResponse: (requestedUrl) => {
			if (requestedUrl === `${RELEASE_LISTS_URL}acme-kettle`) {
				clearRubyGemsRegistryReads()
			}
			return undefined
		},
	})
	const { packageCoverageGaps } = await readShopReport()
	expect(toRequestedGems(laterStub.requestedUrls)).toEqual(["faraday", "acme-kettle"])
	expect(packageCoverageGaps).toContainEqual({
		packageName: "acme-lid",
		packageCoverageReason: UNCONFIRMED_VERSION_REASON,
	})
})

test("a private repository's read puts nothing on record", async () => {
	stubRubyGems(rubyGemsOptions)
	await readShopReport(undefined, false)

	// let the private repository read a later list of a gem that is on record at the old version
	const kettleReleases = [
		{ version: "1.0.0", publishedAt: "2026-01-01T00:00:00Z" },
		{ version: "1.1.0", publishedAt: "2026-02-01T00:00:00Z" },
	]
	const laterRubyGemsOptions = {
		...rubyGemsOptions,
		releasesByGemName: { ...rubyGemsOptions.releasesByGemName, "acme-kettle": kettleReleases },
	}
	const privateStub = stubRubyGems(laterRubyGemsOptions)
	await readShopReport()
	expect(toRequestedGems(privateStub.requestedUrls)).toEqual(["faraday", "acme-kettle", "acme-lid"])

	// expect no request about a version that only the private read got
	const laterStub = stubRubyGems(laterRubyGemsOptions)
	await readShopReport(toGemfileLock({ "faraday 2.9.0": [], "acme-kettle 1.1.0": [], "acme-lid 2.0.0": [] }))
	expect(toRequestedGems(laterStub.requestedUrls)).toEqual(["faraday", "acme-lid"])
})

test("no request and no text of a report holds an address or a credential that the project declares", async () => {
	// a company server with a credential in its address, a git server, and a folder of another repository
	const gemfileText = [
		'source "https://rubygems.org"',
		"",
		'gem "faraday"',
		'gem "acme-fork", git: "git@git.corp.example:team/fork.git"',
		'gem "acme-shared", path: "../shared"',
		'source "https://deploy:hunter2@gems.corp.example" do',
		'  gem "acme-pricing"',
		"end",
	].join("\n")
	const lockSections = [
		"GIT",
		"  remote: git@git.corp.example:team/fork.git",
		`  revision: ${"f".repeat(40)}`,
		"  specs:",
		"    acme-fork (0.1.0)",
		"",
		"PATH",
		"  remote: ../shared",
		"  specs:",
		"    acme-shared (1.0.0)",
		"",
		"GEM",
		"  remote: https://gems.corp.example/",
		"  specs:",
		"    acme-pricing (1.4.0)",
		"",
	].join("\n")
	const readServerReport = (isPrivate: boolean): ReturnType<typeof readRubyPackageReport> =>
		readRubyPackageReport({
			snapshotFiles: new Map([
				["Gemfile", gemfileText],
				[EXPORT_PATH, EXPORT_FILE_TEXT],
			]),
			packageMetadata: [["Gemfile.lock", toGemfileLock({ "faraday 2.9.0": [] }, lockSections)]],
			isPrivate,
		})

	// expect both reads to ask about the public gem alone, and a reason for each other gem
	const publicStub = stubRubyGems(rubyGemsOptions)
	const publicReport = await readServerReport(false)
	const privateStub = stubRubyGems(rubyGemsOptions)
	const privateReport = await readServerReport(true)
	for (const { packageChanges, packageCoverageGaps } of [publicReport, privateReport]) {
		expect(packageChanges).toMatchObject([{ packageName: "faraday" }])
		expect(packageCoverageGaps.map(({ packageName }) => packageName)).toEqual([
			"acme-fork",
			"acme-shared",
			"acme-pricing",
		])
	}

	// expect no request to another server, and no header with a credential for RubyGems.org
	const requestedUrls = [...publicStub.requestedUrls, ...privateStub.requestedUrls]
	const requestedHosts = new Set(requestedUrls.map((requestedUrl) => new URL(requestedUrl).host))
	expect([...requestedHosts].toSorted()).toEqual(["api.github.com", "index.rubygems.org", "rubygems.org"])
	const rubyGemsHeaders = privateStub.requestHeaders.filter(
		(_, requestIndex) => toRubyGemsRequests([privateStub.requestedUrls[requestIndex] ?? "https://none"]).length,
	)
	expect(rubyGemsHeaders.map((requestHeaders) => [...requestHeaders.keys()])).toEqual([["user-agent"], ["user-agent"]])

	// expect no server and no credential in anything that a person or a coding agent gets
	expect(JSON.stringify([requestedUrls, publicReport, privateReport])).not.toMatch(
		/corp\.example|hunter2|deploy|\.\.\/shared/,
	)
	expect(JSON.stringify(requestedUrls)).not.toContain("acme")
})

test("a Gemfile with two servers at its top sends no name, because each gem can come from either", async () => {
	const { requestedUrls } = stubRubyGems(rubyGemsOptions)
	const lockText = toGemfileLock({ "faraday 2.9.0": [], "acme-kettle 1.0.0": [] }).replace(
		"  remote: https://rubygems.org/",
		"  remote: https://rubygems.org/\n  remote: https://gems.corp.example/",
	)
	const { packageChanges, packageCoverageGaps } = await readRubyPackageReport({
		snapshotFiles: new Map([
			[
				"Gemfile",
				'source "https://rubygems.org"\nsource "https://gems.corp.example"\n\ngem "faraday"\ngem "acme-kettle"\n',
			],
			[EXPORT_PATH, EXPORT_FILE_TEXT],
		]),
		packageMetadata: [["Gemfile.lock", lockText]],
		isPrivate: false,
	})
	expect(requestedUrls).toEqual([])
	expect(packageChanges).toEqual([])
	expect(packageCoverageGaps).toEqual(
		["faraday", "acme-kettle"].map((packageName) => ({
			packageName,
			filePath: "Gemfile",
			packageCoverageReason: "Gemfile.lock names several servers that this package can come from.",
		})),
	)
})
