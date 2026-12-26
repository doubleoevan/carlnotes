// check the changes and the Fix Prompts of gems in a whole Tech Stack report
import { afterEach, expect, test } from "bun:test"
import { files as npmFiles, npmLockRow } from "./packageChangeTestFixtures"
import {
	EXPORT_FILE_TEXT,
	EXPORT_PATH,
	FARADAY_LOCK,
	FARADAY_REPOSITORY,
	GEMFILE_TEXT,
	readRubyPackageReport,
	restoreRubyGems,
	type StubGemRelease,
	stubRubyGems,
	toGemfileLock,
	toRubyGemsRequests,
} from "./rubyPackageTestFixtures"

afterEach(restoreRubyGems)

const RELEASE_URL = "https://github.com/lostisland/faraday/releases/tag/v2.17.0"
const LOCK_NOTE =
	"Check that Gemfile.lock shows faraday 2.17.0, because Bundler also succeeds with an older version. Read its other changes too, because a gem can go down to an older release."

// start RubyGems.org with the recorded releases of faraday
const startRubyGems = (): { requestedUrls: string[] } =>
	stubRubyGems({ repositories: { "lostisland/faraday": FARADAY_REPOSITORY } })

// start RubyGems.org with releases of faraday that have the given notes. each tag names the gem, because the repository
// holds other gems too
function startSharedRepository(faradayReleases: StubGemRelease[], releaseBody: string): void {
	const repositoryReleases = faradayReleases.map(({ version: gemVersion, publishedAt }) => ({
		tagName: `faraday-v${gemVersion}`,
		publishedAt,
		body: releaseBody,
	}))
	stubRubyGems({
		releasesByGemName: { faraday: faradayReleases },
		repositories: { "acme/kettle": { releases: repositoryReleases } },
	})
}

test("a release that adds to a called method is an adoption at the call with every step of the move", async () => {
	const { requestedUrls } = startRubyGems()
	const {
		packageChanges,
		packageCoverageGaps,
		fixes: packageFixes,
		findings: packageFindings,
		unfinishedSubjects,
	} = await readRubyPackageReport()
	expect(packageCoverageGaps).toEqual([])
	expect(unfinishedSubjects).toEqual([])
	expect(packageChanges).toMatchObject([
		{
			ecosystem: "rubygems",
			packageName: "faraday",
			installedPackageVersion: "2.9.0",
			targetPackageVersion: "2.17.0",
			packageChangeKinds: ["New features"],
			packageChangeSummary: "- Add a retry limit to `Faraday.new`",
			packageEvidenceUrl: RELEASE_URL,
			packageRepositoryUrl: "https://github.com/lostisland/faraday",
			declaringWorkspacePaths: ["."],
			declarationPath: "Gemfile",
			declarationLine: 3,
			packageCallSites: [{ filePath: EXPORT_PATH, line: 3, api: "Faraday.new" }],
			isPackageMigrationPlanRequired: false,
		},
	])
	expect(packageFindings).toMatchObject([
		{ filePath: EXPORT_PATH, focusLine: 3, findingType: "adoptPackageFeature", fixEffort: "small" },
	])

	// expect the requirement's line, Bundler's commands, what to check in the lock and the cited call in the fix
	expect(packageFixes[packageChanges[0]?.packageChangeActionId ?? ""]).toBe(
		[
			"Move faraday to 2.17.0",
			"- Add a retry limit to `Faraday.new`",
			RELEASE_URL,
			`The requirement at \`Gemfile:3\` allows 2.17.0. In the repository root, run \`bundle update faraday --conservative\` and \`bundle check\`. ${LOCK_NOTE} 2.17.0 needs Ruby \`>= 3.0\`, and this project names no Ruby version.`,
			"app/services/rental_export.rb:3",
		].join("\n"),
	)

	// expect one request for the list and one for what the latest release links
	expect(toRubyGemsRequests(requestedUrls)).toEqual([
		"https://index.rubygems.org/info/faraday",
		"https://rubygems.org/api/v2/rubygems/faraday/versions/2.17.0.json",
	])
})

test("a breaking release that the requirement rules out is a review that names the gem in its way", async () => {
	const faradayReleases = [
		{ version: "2.9.0", publishedAt: "2024-01-09T00:00:00Z" },
		{ version: "3.0.0", publishedAt: "2026-11-01T00:00:00Z", rubyRequirement: ">= 3.2" },
	]
	startSharedRepository(faradayReleases, "## Breaking changes\n\n- `Faraday.new()` raises for an empty address")
	const {
		packageChanges,
		fixes: packageFixes,
		findings: packageFindings,
	} = await readRubyPackageReport({
		packageMetadata: [
			["Gemfile.lock", toGemfileLock({ "faraday 2.9.0": [], "faraday-retry 2.2.0": ["faraday (~> 2.0)"] })],
			[".ruby-version", "3.3.4\n"],
		],
	})
	expect(packageChanges).toMatchObject([
		{
			targetPackageVersion: "3.0.0",
			packageChangeKinds: ["Breaking changes"],
			packageEvidenceUrl: "https://github.com/acme/kettle/releases/tag/faraday-v3.0.0",
			isPackageMigrationPlanRequired: true,
		},
	])
	expect(packageFindings).toMatchObject([{ findingType: "reviewPackageChange", fixEffort: "large" }])

	// the project names a Ruby that the release allows, so the fix says nothing about it
	const packageFix = packageFixes[packageChanges[0]?.packageChangeActionId ?? ""]
	expect(packageFix).toContain("Set the requirement at `Gemfile:3` to `~> 3.0`. In the repository root, run")
	expect(packageFix).toContain("`faraday-retry` needs `faraday ~> 2.0`. Bundler moves such a gem along if")
	expect(packageFix).not.toContain("Ruby")
})

test("a change at the end of notes with a section for each gem of a framework counts", async () => {
	const faradayReleases = [
		{ version: "2.9.0", publishedAt: "2024-01-09T00:00:00Z" },
		{ version: "2.10.0", publishedAt: "2026-11-01T00:00:00Z" },
	]
	const gemSection = `## Kettle\n\n${"- Fix the order of the lines in a printed page\n".repeat(200)}\n`
	const releaseNotes = `${gemSection.repeat(9)}## Faraday\n\n- Add a retry limit to \`Faraday.new\`\n`
	expect(releaseNotes.length).toBeGreaterThan(82_000)
	startSharedRepository(faradayReleases, releaseNotes)

	// expect the last line of the notes in the report
	const { packageChanges } = await readRubyPackageReport()
	expect(packageChanges).toMatchObject([
		{ targetPackageVersion: "2.10.0", packageChangeSummary: "- Add a retry limit to `Faraday.new`" },
	])
})

test("a release that needs a newer Ruby is no target, and an older release that fits can be", async () => {
	const faradayReleases = [
		{ version: "2.9.0", publishedAt: "2024-01-09T00:00:00Z" },
		{ version: "2.10.0", publishedAt: "2026-10-01T00:00:00Z" },
		{ version: "2.11.0", publishedAt: "2026-11-01T00:00:00Z", rubyRequirement: ">= 3.4" },
	]
	startSharedRepository(faradayReleases, "- Add retries to `Faraday.new`")
	const readTargetVersions = async (rubyVersion: string): Promise<(string | undefined)[]> => {
		const { packageChanges } = await readRubyPackageReport({
			packageMetadata: [
				["Gemfile.lock", FARADAY_LOCK],
				[".ruby-version", `${rubyVersion}\n`],
			],
		})
		return packageChanges.map(({ targetPackageVersion }) => targetPackageVersion).toSorted()
	}
	expect(await readTargetVersions("3.2.2")).toEqual(["2.10.0"])
	expect(await readTargetVersions("3.4.1")).toEqual(["2.10.0", "2.11.0"])
})

test("a changelog at the newest commit reports a method in the body of a class", async () => {
	// the gem's gemspec at the root proves the changelog, and the note goes on in its second line
	const changelogText = [
		"# Changelog",
		"",
		"=== 15.2.0 / 2026-11-01",
		"",
		"* Add a limit for the number of versions to",
		"  `has_paper_trail`.",
		"",
		"=== 15.1.0 / 2024-01-09",
		"",
		"* Fix a header",
	].join("\n")
	stubRubyGems({
		releasesByGemName: {
			paper_trail: [
				{ version: "15.1.0", publishedAt: "2024-01-09T00:00:00Z" },
				{ version: "15.2.0", publishedAt: "2026-11-01T00:00:00Z" },
			],
		},
		repositories: {
			"acme/kettle": { filesByTag: { HEAD: { "paper_trail.gemspec": "", "CHANGELOG.md": changelogText } } },
		},
	})
	const {
		packageChanges,
		packageCoverageGaps,
		fixes: packageFixes,
	} = await readRubyPackageReport({
		snapshotFiles: new Map([
			["Gemfile", 'source "https://rubygems.org"\n\ngem "paper_trail", "15.1.0"\n'],
			["app/models/rental.rb", "class Rental < ApplicationRecord\n  has_paper_trail\nend\n"],
		]),
		packageMetadata: [["Gemfile.lock", toGemfileLock({ "paper_trail 15.1.0": [] })]],
	})
	expect(packageCoverageGaps).toEqual([])
	expect(packageChanges).toMatchObject([
		{
			targetPackageVersion: "15.2.0",
			packageChangeSummary: "* Add a limit for the number of versions to `has_paper_trail`.",
			packageEvidenceUrl: "https://github.com/acme/kettle/blob/HEAD/CHANGELOG.md",
			packageCallSites: [{ filePath: "app/models/rental.rb", line: 2, api: "has_paper_trail" }],
		},
	])

	// an exact requirement stays exact
	expect(packageFixes[packageChanges[0]?.packageChangeActionId ?? ""]).toContain(
		"Set the requirement at `Gemfile:3` to `15.2.0`. In the repository root, run",
	)
})

test("a gem that only development and tests use says so", async () => {
	startRubyGems()
	const { packageChanges, fixes: packageFixes } = await readRubyPackageReport({
		snapshotFiles: new Map([
			["Gemfile", 'source "https://rubygems.org"\n\ngroup :development, :test do\n  gem "faraday"\nend\n'],
			["lib/tasks/export.rake", EXPORT_FILE_TEXT],
		]),
	})
	expect(packageChanges).toMatchObject([
		{ declarationLine: 4, packageCallSites: [{ filePath: "lib/tasks/export.rake", line: 3 }] },
	])
	expect(Object.values(packageFixes)[0]).toContain(`${LOCK_NOTE} Only development and tests use this gem.`)
})

test("the fix of a repository's own gem changes the requirement in its gemspec", async () => {
	startRubyGems()
	const gemspecText = [
		"Gem::Specification.new do |spec|",
		'  spec.name = "acme-export"',
		'  spec.required_ruby_version = ">= 3.1"',
		'  spec.add_dependency "faraday", "~> 2.9.0"',
		"end",
	].join("\n")
	const {
		packageChanges,
		packageCoverageGaps,
		fixes: packageFixes,
	} = await readRubyPackageReport({
		snapshotFiles: new Map([
			["Gemfile", 'source "https://rubygems.org"\n\ngemspec\n'],
			["acme-export.gemspec", gemspecText],
			["lib/acme/export.rb", EXPORT_FILE_TEXT],
		]),
	})
	expect(packageCoverageGaps).toEqual([])
	expect(packageChanges).toMatchObject([
		{
			declarationPath: "acme-export.gemspec",
			declarationLine: 4,
			packageCallSites: [{ filePath: "lib/acme/export.rb", line: 3 }],
		},
	])
	expect(Object.values(packageFixes)[0]).toContain(
		"Set the requirement at `acme-export.gemspec:4` to `~> 2.17`. In the repository root, run `bundle update faraday --conservative`",
	)
})

test("a gem that the lock lists for each platform has the version of its release", async () => {
	stubRubyGems({
		repositories: {
			"sparklemotion/nokogiri": {
				releases: [
					{
						tagName: "v1.19.8",
						publishedAt: "2026-12-24T03:12:50Z",
						body: "- Add a size limit to `Nokogiri::HTML5.parse`",
					},
				],
				filesByTag: { "v1.19.8": {} },
			},
		},
	})
	const gemfileLock = toGemfileLock({
		"nokogiri 1.18.10-arm64-darwin": ["racc (~> 1.4)"],
		"nokogiri 1.18.10-x86_64-linux-gnu": ["racc (~> 1.4)"],
		"racc 1.8.1": [],
	})
	const { packageChanges } = await readRubyPackageReport({
		snapshotFiles: new Map([
			["Gemfile", 'source "https://rubygems.org"\n\ngem "nokogiri"\n'],
			["app/models/page.rb", "class Page\n  def tree(html) = Nokogiri::HTML5.parse(html)\nend\n"],
		]),
		packageMetadata: [["Gemfile.lock", gemfileLock]],
	})
	expect(packageChanges).toMatchObject([
		{
			packageName: "nokogiri",
			installedPackageVersion: "1.18.10",
			targetPackageVersion: "1.19.8",
			packageCallSites: [{ filePath: "app/models/page.rb", line: 2, api: "Nokogiri::HTML5.parse" }],
		},
	])
})

test("a picked folder takes its gems from the Gemfile and the lock above it", async () => {
	startRubyGems()
	// select the folder alone. the files above it are metadata
	const {
		packageChanges,
		packageCoverageGaps,
		fixes: packageFixes,
	} = await readRubyPackageReport({
		snapshotFiles: new Map([[`shop/${EXPORT_PATH}`, EXPORT_FILE_TEXT]]),
		packageMetadata: [
			["shop/Gemfile", GEMFILE_TEXT],
			["shop/Gemfile.lock", FARADAY_LOCK],
		],
	})
	expect(packageCoverageGaps).toEqual([])
	expect(packageChanges).toMatchObject([
		{
			declarationPath: "shop/Gemfile",
			declarationLine: 3,
			packageCallSites: [{ filePath: `shop/${EXPORT_PATH}`, line: 3 }],
		},
	])
	expect(Object.values(packageFixes)[0]).toContain("In `shop`, run `bundle update faraday --conservative`")
})

test.each([
	["one gem 20,000 times", "    rack (3.1.8)\n".repeat(20_000)],
	["a gem with 50,000 needs", `    rack (3.1.8)\n${"      rake (>= 12)\n".repeat(50_000)}`],
	["a line of 1,000,000 characters", `    rack (3.1.8)${" ".repeat(1_000_000)}\n`],
])("a lock with %s takes no change of another project away", async (_lockKind, lockRows) => {
	startRubyGems()
	const { packageChanges } = await readRubyPackageReport({
		snapshotFiles: new Map([
			["Gemfile", GEMFILE_TEXT],
			[EXPORT_PATH, EXPORT_FILE_TEXT],
			["apps/desk/Gemfile", 'source "https://rubygems.org"\n\ngem "rack"\n'],
		]),
		packageMetadata: [
			["Gemfile.lock", FARADAY_LOCK],
			["apps/desk/Gemfile.lock", `GEM\n  remote: https://rubygems.org/\n  specs:\n${lockRows}\nDEPENDENCIES\n  rack\n`],
		],
	})
	expect(packageChanges).toMatchObject([{ packageName: "faraday", targetPackageVersion: "2.17.0" }])
})

test("a gem that nothing calls and a gem with no listed names report no change", async () => {
	stubRubyGems({
		releasesByGemName: {
			"acme-kettle": [
				{ version: "1.0.0", publishedAt: "2024-01-09T00:00:00Z" },
				{ version: "2.0.0", publishedAt: "2026-11-01T00:00:00Z" },
			],
		},
		repositories: {
			"lostisland/faraday": FARADAY_REPOSITORY,
			"acme/kettle": {
				releases: [{ tagName: "v2.0.0", publishedAt: "2026-11-01T00:00:00Z", body: "- Deprecate `Acme::Kettle.boil`" }],
				filesByTag: { HEAD: {} },
			},
		},
	})
	const { packageChanges, packageCoverageGaps } = await readRubyPackageReport({
		snapshotFiles: new Map([
			["Gemfile", 'source "https://rubygems.org"\n\ngem "faraday"\ngem "acme-kettle"\n'],
			["app/models/tea.rb", "class Tea\n  def brew = Acme::Kettle.boil\nend\n"],
		]),
		packageMetadata: [["Gemfile.lock", toGemfileLock({ "faraday 2.9.0": [], "acme-kettle 1.0.0": [] })]],
	})
	expect(packageChanges).toEqual([])
	expect(packageCoverageGaps).toEqual([
		{
			packageName: "acme-kettle",
			filePath: "Gemfile",
			packageCoverageReason:
				"Couldn’t tell which code uses this package, because Carl doesn’t know the names that it defines.",
		},
	])
})

test("a gem with no release for years reports nothing", async () => {
	const publishedAt = "2018-07-27T00:00:00Z"
	stubRubyGems({
		releasesByGemName: {
			paperclip: [{ version: "6.1.0", publishedAt, releaseLinks: { info: "Deprecated. Use ActiveStorage." } }],
		},
	})
	const { packageChanges, packageCoverageGaps } = await readRubyPackageReport({
		snapshotFiles: new Map([
			["Gemfile", 'source "https://rubygems.org"\n\ngem "paperclip"\n'],
			["scripts/release.rb", "Paperclip::Attachment.new(:photo, nil)\n"],
		]),
		packageMetadata: [["Gemfile.lock", toGemfileLock({ "paperclip 6.1.0": [] })]],
	})
	expect(packageChanges).toEqual([])
	expect(packageCoverageGaps).toEqual([])
})

test("a gem and an npm package keep their own rows in one report", async () => {
	startRubyGems()
	const { packageChanges, fixes: packageFixes } = await readRubyPackageReport({
		snapshotFiles: new Map([
			...npmFiles,
			["backend/Gemfile", GEMFILE_TEXT],
			[`backend/${EXPORT_PATH}`, EXPORT_FILE_TEXT],
		]),
		packageMetadata: [["backend/Gemfile.lock", FARADAY_LOCK], npmLockRow],
	})
	const packageChangeLabels = packageChanges.map(
		({ ecosystem: packageEcosystem = "npm", packageName }) => `${packageEcosystem} ${packageName}`,
	)
	expect(packageChangeLabels.toSorted()).toEqual(["npm pages", "rubygems faraday"])
	expect(Object.values(packageFixes)).toHaveLength(2)
})
