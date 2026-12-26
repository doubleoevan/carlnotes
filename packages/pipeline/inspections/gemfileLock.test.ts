// check what a Gemfile.lock says about each installed gem
import { expect, test } from "bun:test"
import { type LockedGem, readGemfileLock } from "./gemfileLock"
import { toGemfileLock } from "./rubyPackageTestFixtures"

const RACK_CHECKSUM = "ab".repeat(32)
const NOKOGIRI_CHECKSUM = "cd".repeat(32)

// a lock with gems from Git, a folder, a private server and RubyGems.org, and a section that the reader leaves out
const FULL_LOCK = `GIT
  remote: https://github.com/acme/kettle.git
  revision: 0123456789abcdef0123456789abcdef01234567
  branch: main
  specs:
    kettle (0.4.0)
      rack (>= 2.2)

PATH
  remote: engines/billing
  specs:
    billing (0.1.0)
      money (~> 6.19)

GEM
  remote: https://gems.acme.example/
  specs:
    acme-pricing (2.1.0)

GEM
  remote: https://rubygems.org/
  specs:
    money (6.19.0)
      i18n (>= 0.6.4, <= 2)
    nokogiri (1.18.0)
      mini_portile2 (~> 2.8.2)
      racc (~> 1.4)
    nokogiri (1.18.0-arm64-darwin)
      racc (~> 1.4)
    rack (3.1.8)
    rails (8.1.0.rc1)

PLATFORMS
  arm64-darwin
  ruby

DEPENDENCIES
  acme-pricing!
  billing!
  kettle!
  money
  rack

CHECKSUMS
  acme-pricing (2.1.0)
  nokogiri (1.18.0) sha256=${NOKOGIRI_CHECKSUM}
  nokogiri (1.18.0-arm64-darwin) sha256=${"ef".repeat(32)}
  rack (3.1.8) sha256=${RACK_CHECKSUM}
  rack (3.0.0) sha256=${NOKOGIRI_CHECKSUM}

RUBY VERSION
   ruby 3.3.6p108

RUBY ABIS
  rack (9.9.9)

BUNDLED WITH
   4.1.0
`

function readLockedGem(lockText: string, gemName: string): LockedGem | undefined {
	return readGemfileLock(lockText)?.gemsByName.get(gemName)
}

test("a lock gives each gem's version, its source, its needs and its checksum", () => {
	const gemfileLock = readGemfileLock(FULL_LOCK)
	const gemLabels = [...(gemfileLock?.gemsByName ?? [])].map(
		([gemName, { gemVersion, gemSource }]) => `${gemName} ${gemVersion} ${gemSource}`,
	)
	expect(gemLabels).toEqual([
		"kettle 0.4.0 git",
		"billing 0.1.0 folder",
		"acme-pricing 2.1.0 otherServer",
		"money 6.19.0 rubyGems",
		"nokogiri 1.18.0 rubyGems",
		"rack 3.1.8 rubyGems",
		"rails 8.1.0.rc1 rubyGems",
	])
	expect(gemfileLock).toMatchObject({ gemFolders: ["engines/billing"], rubyVersion: "3.3.6" })
	expect(gemfileLock?.gemsByName.get("money")?.neededGems).toEqual([
		{ gemName: "i18n", versionRequirements: [">= 0.6.4", "<= 2"] },
	])

	// take the checksum of the installed version, and the first one of a gem with a file for each platform
	const lockChecksums = ["rack", "nokogiri", "money"].map(
		(gemName) => gemfileLock?.gemsByName.get(gemName)?.lockChecksum,
	)
	expect(lockChecksums).toEqual([RACK_CHECKSUM, NOKOGIRI_CHECKSUM, undefined])
})

test("the version of Ruby is read as Bundler 4 writes it", () => {
	const lockText = toGemfileLock({ "rack 3.1.8": [] }, "RUBY VERSION\n  ruby 4.0.9\n")
	expect(readGemfileLock(lockText)?.rubyVersion).toBe("4.0.9")
})

test("the rows of one gem for several platforms are one version, and a second version is marked", () => {
	expect(readLockedGem(FULL_LOCK, "nokogiri")?.hasSecondVersion).toBe(false)
	const lockText = toGemfileLock({ "rack 3.1.8": [], "rack 2.2.10": [] })
	expect(readLockedGem(lockText, "rack")).toMatchObject({ gemVersion: "3.1.8", hasSecondVersion: true })
})

test("a gem of a section with two servers has no known source", () => {
	const lockText = toGemfileLock({ "rack 3.1.8": [] }).replace(
		"  specs:",
		"  remote: https://gems.acme.example/\n  specs:",
	)
	expect(readLockedGem(lockText, "rack")?.gemSource).toBe("unknown")
})

test.each([
	["https://rubygems.org/", "rubyGems"],
	["http://rubygems.org", "rubyGems"],
	["https://index.rubygems.org/", "rubyGems"],
	["https://gem.coop/", "rubyGems"],
	["https://gem.coop/@acme/", "otherServer"],
	["https://token@rubygems.org/", "otherServer"],
	["https://rubygems.org.acme.example/", "otherServer"],
	["https://rubygems.pkg.github.com/acme/", "otherServer"],
])("a gem from %s has the source %s", (remoteAddress, gemSource) => {
	const lockText = toGemfileLock({ "rack 3.1.8": [] }).replace("https://rubygems.org/", remoteAddress)
	expect(readLockedGem(lockText, "rack")?.gemSource).toBe(gemSource as LockedGem["gemSource"])
})

test("a lock that Bundler refuses and a text that is no lock give nothing", () => {
	const conflictText = toGemfileLock({ "rack 3.1.8": [] }).replace("PLATFORMS", "<<<<<<< HEAD\nPLATFORMS")
	expect(readGemfileLock(conflictText)).toBeUndefined()
	expect(readGemfileLock("")).toBeUndefined()
	expect(readGemfileLock("Not a lock\n")).toBeUndefined()
})

test("a lock that Bundler writes for a project with no gem is a lock", () => {
	expect(readGemfileLock(toGemfileLock({}))).toEqual({ gemsByName: new Map(), gemFolders: [] })
})

test("a lock with the line ends of Windows is read as any other lock", () => {
	const lockText = toGemfileLock({ "rack 3.1.8": ["webrick (~> 1.8)"] }).replaceAll("\n", "\r\n")
	expect(readLockedGem(lockText, "rack")).toMatchObject({
		gemVersion: "3.1.8",
		gemSource: "rubyGems",
		neededGems: [{ gemName: "webrick", versionRequirements: ["~> 1.8"] }],
	})
})

test("a name or a version that no gem can have is left out", () => {
	const lockText = toGemfileLock({
		"rack 3.1.8": ["../webrick (~> 1.8)"],
		"-rf 1.0.0": [],
		"kettle latest": [],
		[`${"a".repeat(256)} 1.0.0`]: [],
	})
	const gemfileLock = readGemfileLock(lockText)
	expect([...(gemfileLock?.gemsByName.keys() ?? [])]).toEqual(["rack"])
	expect(gemfileLock?.gemsByName.get("rack")?.neededGems).toEqual([])
})

const LOCK_SIZE = 2_000_000

test.each([
	["one gem on every line", `    rack (3.1.8)\n`],
	["a gem with a need on every line", `      rack (>= 2.2, < 4)\n`],
	["a long line", " ".repeat(1_000_000)],
	["a long name", "a".repeat(1_000_000)],
	["an open bracket on every line", `    rack (((((((((((((((((((\n`],
	["a section on every line", "GEM\n"],
	["the start of a mark on every line", "<<<<<<\n"],
	["a checksum on every line", `  rack (3.1.8) sha256=${RACK_CHECKSUM}\n`],
])("a lock of 2 MB with %s is read in time", (_lockKind, repeatedText) => {
	const repeatedLines = repeatedText.repeat(Math.ceil(LOCK_SIZE / repeatedText.length))
	const startTime = performance.now()
	readGemfileLock(`GEM\n  remote: https://rubygems.org/\n  specs:\n    faraday (2.9.0)\n${repeatedLines}`)
	readGemfileLock(`CHECKSUMS\n${repeatedLines}`)
	expect(performance.now() - startTime).toBeLessThan(1_000)
})
