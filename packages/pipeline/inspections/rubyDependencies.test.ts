// check which gems a Gemfile, a gemspec and a lock give Tech Stack, at which version and with which gaps
import { expect, test } from "bun:test"
import { MANIFEST_PARSE_FAILURE_REASON, type PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import { ROW_LIMIT_REASON } from "./packageCoverage"
import type { PackageDependency } from "./packageDependencies"
import { readRubyDependencies, UNLISTED_GEM_REASON, UNREAD_GEMS_REASON } from "./rubyDependencies"
import { toGemfileLock } from "./rubyPackageTestFixtures"
import { toRowLabels } from "./rustPackageTestFixtures"
import { readTestDependencies } from "./sourceReadTestFixtures"

const SERVER_LINE = 'source "https://rubygems.org"'
const RACK_CHECKSUM = "ab".repeat(32)

function readRubyProject(projectFiles: Record<string, string>): {
	dependencies: PackageDependency[]
	packageCoverageGaps: PackageCoverageGap[]
} {
	return readTestDependencies(new Map(Object.entries(projectFiles)))
}

// list each gap as "file package: reason"
function toGapLabels(packageCoverageGaps: PackageCoverageGap[]): string[] {
	return packageCoverageGaps.map(
		({ filePath, packageName, packageCoverageReason }) =>
			`${filePath}${packageName ? ` ${packageName}` : ""}: ${packageCoverageReason}`,
	)
}

test("a project's direct gems have the versions of its lock, their lines and the project's own facts", () => {
	const gemfileText = [
		SERVER_LINE,
		'ruby "~> 3.3.0"',
		'gem "bundler", ">= 2.4"',
		'gem "rack", "~> 3.1"',
		"group :test do",
		'  gem "rspec-rails", require: false',
		"end",
		"",
	].join("\n")
	const lockText = toGemfileLock({ "rack 3.1.8": [], "rspec-core 3.13.2": [], "rspec-rails 7.1.0": [] })
	const { dependencies: rubyDependencies, packageCoverageGaps } = readRubyProject({
		Gemfile: gemfileText,
		"Gemfile.lock": `${lockText}\nCHECKSUMS\n  rack (3.1.8) sha256=${RACK_CHECKSUM}\n`,
	})

	// expect no row and no gap for Ruby, Bundler and a gem that only the lock names
	expect(packageCoverageGaps).toEqual([])
	expect(toRowLabels(rubyDependencies)).toEqual([".: rack@3.1.8", ".: rspec-rails@7.1.0"])
	expect(rubyDependencies[0]).toMatchObject({
		ecosystem: "rubygems",
		lockChecksum: RACK_CHECKSUM,
		declarationPath: "Gemfile",
		declarationLine: 4,
		rubyVersion: "3.3.0",
		buildRootFolder: ".",
		packageManager: "bundler",
		workspaceCheckCommands: ["bundle check", "bundle exec rspec"],
	})
	expect(rubyDependencies[1]?.rubyProjectGroup?.rubyProjects[0]?.declarationsByGem.get("rspec-rails")).toMatchObject([
		{ groups: ["test"], line: 6 },
	])
})

test("a gem from another place than RubyGems.org leaves a gap, and the repository's own gem none", () => {
	const gemfileText = [
		SERVER_LINE,
		'gem "kettle", git: "https://github.com/acme/kettle.git"',
		'gem "billing", path: "engines/billing"',
		'gem "teapot", path: "../teapot"',
		'gem "acme-pricing", source: "https://gems.acme.example"',
		'gem "rack"',
		"",
	].join("\n")
	const lockSections = `GIT
  remote: https://github.com/acme/kettle.git
  revision: 0123456789abcdef0123456789abcdef01234567
  specs:
    kettle (0.4.0)

PATH
  remote: ../teapot
  specs:
    teapot (0.2.0)

PATH
  remote: engines/billing
  specs:
    billing (0.1.0)

GEM
  remote: https://gems.acme.example/
  specs:
    acme-pricing (2.1.0)

`
	const { dependencies: rubyDependencies, packageCoverageGaps } = readRubyProject({
		Gemfile: gemfileText,
		"Gemfile.lock": toGemfileLock({ "rack 3.1.8": [] }, lockSections),
		"engines/billing/billing.gemspec": 'Gem::Specification.new { |spec| spec.name = "billing" }\n',
	})
	expect(toRowLabels(rubyDependencies)).toEqual([".: rack@3.1.8"])
	expect(toGapLabels(packageCoverageGaps)).toEqual([
		"Gemfile kettle: Gemfile.lock installs this package from a Git repository, so its releases don’t apply.",
		"Gemfile teapot: Gemfile.lock installs this package from a folder, so its releases don’t apply.",
		"Gemfile acme-pricing: Gemfile.lock installs this package from another server than RubyGems.org.",
	])
})

test("an engine takes the versions of the application that loads it, and an engine with its own lock keeps its own", () => {
	const toGemspec = (gemName: string): string =>
		`Gem::Specification.new do |spec|\n  spec.name = "${gemName}"\n  spec.add_dependency "money", "~> 6.0"\nend\n`
	const toPathSection = (gemName: string): string =>
		`PATH\n  remote: engines/${gemName}\n  specs:\n    ${gemName} (0.1.0)\n      money (~> 6.0)\n\n`
	const { dependencies: rubyDependencies, packageCoverageGaps } = readRubyProject({
		Gemfile: `${SERVER_LINE}\ngem "billing", path: "engines/billing"\ngem "fleet", path: "engines/fleet"\n`,
		"Gemfile.lock": toGemfileLock({ "money 6.19.0": [] }, toPathSection("billing") + toPathSection("fleet")),
		"engines/billing/billing.gemspec": toGemspec("billing"),
		"engines/fleet/fleet.gemspec": toGemspec("fleet"),
		"engines/fleet/Gemfile": `${SERVER_LINE}\ngemspec\n`,
		"engines/fleet/Gemfile.lock": toGemfileLock({ "money 6.16.0": [] }),
	})
	expect(packageCoverageGaps).toEqual([])
	expect(toRowLabels(rubyDependencies)).toEqual(["engines/billing: money@6.19.0", "engines/fleet: money@6.16.0"])
	expect(rubyDependencies.map(({ buildRootFolder }) => buildRootFolder)).toEqual([".", "engines/fleet"])
	expect(rubyDependencies[0]).toMatchObject({ declarationPath: "engines/billing/billing.gemspec", declarationLine: 3 })
})

test("a condition can choose between two lines, and the one that allows the installed version counts", () => {
	const gemfileText = [
		SERVER_LINE,
		'if ENV["RAILS_EDGE"]',
		'  gem "rails", "~> 8.1.0"',
		"else",
		'  gem "rails", "~> 8.0.1"',
		"end",
		"",
	].join("\n")
	const { dependencies: rubyDependencies } = readRubyProject({
		Gemfile: gemfileText,
		"Gemfile.lock": toGemfileLock({ "rails 8.0.4": [] }),
	})
	expect(rubyDependencies).toHaveLength(1)
	expect(rubyDependencies[0]).toMatchObject({ installedPackageVersion: "8.0.4", declarationLine: 5 })
})

test("a project with no lock has a row only for one exact version", () => {
	const gemfileText = [
		SERVER_LINE,
		'gem "rack", "3.1.8"',
		'gem "puma", "~> 6.5"',
		'gem "money", "6.19.0" if ENV["MONEY"]',
		"",
	].join("\n")
	const { dependencies: rubyDependencies, packageCoverageGaps } = readRubyProject({
		Gemfile: gemfileText,
		"gems/rates/rates.gemspec":
			'Gem::Specification.new do |spec|\n  spec.name = "rates"\n  spec.add_dependency "faraday", "= 2.12.2"\nend\n',
	})
	const noLockReason =
		"Couldn’t read a Gemfile.lock for this project, so the installed version or its source is unknown."
	expect(toRowLabels(rubyDependencies)).toEqual([".: rack@3.1.8", "gems/rates: faraday@2.12.2"])
	expect(toGapLabels(packageCoverageGaps)).toEqual([`Gemfile puma: ${noLockReason}`, `Gemfile money: ${noLockReason}`])

	// Bundler needs a Gemfile, so a gemspec alone has no check command
	expect(rubyDependencies.map(({ workspaceCheckCommands }) => workspaceCheckCommands)).toEqual([["bundle check"], []])
})

test("a gem that the list of public gems lacks keeps its row and leaves a gap about its uses", () => {
	const { dependencies: rubyDependencies, packageCoverageGaps } = readRubyProject({
		Gemfile: `${SERVER_LINE}\ngem "acme-kettle"\ngem "acme-teapot", group: [:development, :test]\ngem "rails"\n`,
		"Gemfile.lock": toGemfileLock({ "acme-kettle 1.0.0": [], "acme-teapot 1.0.0": [], "rails 8.0.1": [] }),
	})
	expect(toRowLabels(rubyDependencies)).toEqual([".: acme-kettle@1.0.0", ".: acme-teapot@1.0.0", ".: rails@8.0.1"])
	expect(toGapLabels(packageCoverageGaps)).toEqual([`Gemfile acme-kettle: ${UNLISTED_GEM_REASON}`])
})

test("the lock of a large application gives its gems their versions, their checksums and their uses", () => {
	const otherGems = Array.from({ length: 598 }, (_, gemIndex) => `acme-kettle-${gemIndex} 1.0.${gemIndex}`)
	const gemLabels = [...otherGems, "money 6.19.0", "rack 3.1.8"]
	const checksumLines = gemLabels.map((gemLabel) => `  ${gemLabel.replace(" ", " (")}) sha256=${RACK_CHECKSUM}`)
	const { dependencies: rubyDependencies, packageCoverageGaps } = readRubyProject({
		Gemfile: `${SERVER_LINE}\ngem "money"\ngem "rack"\n`,
		"Gemfile.lock": `${toGemfileLock(Object.fromEntries(gemLabels.map((gemLabel) => [gemLabel, ["json (>= 2)"]])))}
CHECKSUMS
${checksumLines.join("\n")}
`,
		"app/models/price.rb": "class Price\n  def total = Money.new(cents)\nend\n",
	})
	expect(packageCoverageGaps).toEqual([])
	expect(toRowLabels(rubyDependencies)).toEqual([".: money@6.19.0", ".: rack@3.1.8"])
	expect(rubyDependencies.map(({ lockChecksum }) => lockChecksum)).toEqual([RACK_CHECKSUM, RACK_CHECKSUM])
	expect(rubyDependencies.map(({ packageCallSites }) => packageCallSites.length)).toEqual([1, 0])
})

test("a lock that does not match the Gemfile leaves a gap for each gem", () => {
	const gemfileText = [SERVER_LINE, 'gem "rack", "~> 3.1"', 'gem "puma"', 'gem "money"', 'gem "faraday", "~> new"', ""]
	const { dependencies: rubyDependencies, packageCoverageGaps } = readRubyProject({
		Gemfile: gemfileText.join("\n"),
		"Gemfile.lock": toGemfileLock({ "rack 2.2.10": [], "money 6.19.0": [], "money 6.16.0": [], "faraday 2.12.2": [] }),
	})
	const noSingleVersionReason = "Couldn’t match this requirement to one version in Gemfile.lock."
	expect(rubyDependencies).toEqual([])
	expect(toGapLabels(packageCoverageGaps)).toEqual([
		`Gemfile rack: ${noSingleVersionReason}`,
		`Gemfile puma: ${noSingleVersionReason}`,
		`Gemfile money: ${noSingleVersionReason}`,
		"Gemfile faraday: Couldn’t read the versions that this requirement allows.",
	])
})

test("a lock that does not parse leaves a gap and the same rows as no lock", () => {
	const { dependencies: rubyDependencies, packageCoverageGaps } = readRubyProject({
		Gemfile: `${SERVER_LINE}\ngem "rack", "3.1.8"\n`,
		"Gemfile.lock": `<<<<<<< HEAD\n${toGemfileLock({ "rack 3.1.8": [] })}`,
	})
	expect(toRowLabels(rubyDependencies)).toEqual([".: rack@3.1.8"])
	expect(toGapLabels(packageCoverageGaps)).toEqual(["Gemfile.lock: Couldn’t parse Gemfile.lock."])
})

test("a project with no gem and its lock leave no gap", () => {
	const { dependencies: rubyDependencies, packageCoverageGaps } = readRubyProject({
		Gemfile: `${SERVER_LINE}\nruby "3.3.0"\n`,
		"Gemfile.lock": toGemfileLock({}),
	})
	expect(rubyDependencies).toEqual([])
	expect(packageCoverageGaps).toEqual([])
})

test("a Gemfile has the gems of a file that it evaluates, and a missing file or a name that code builds leaves a gap", () => {
	const gemfileText = [SERVER_LINE, 'eval_gemfile "gemfiles/tools.rb"', 'gem "rack"', ""].join("\n")
	const lockText = toGemfileLock({ "rack 3.1.8": [], "rubocop 1.70.0": [] })
	const { dependencies: rubyDependencies, packageCoverageGaps } = readRubyProject({
		Gemfile: gemfileText,
		"Gemfile.lock": lockText,
		"gemfiles/tools.rb": '# tools for the build\ngem "rubocop", "~> 1.70"\n',
	})
	expect(packageCoverageGaps).toEqual([])
	expect(toRowLabels(rubyDependencies)).toEqual([".: rack@3.1.8", ".: rubocop@1.70.0"])
	expect(rubyDependencies[1]).toMatchObject({ declarationPath: "gemfiles/tools.rb", declarationLine: 2 })

	// say that gems are missing if the file is not there or if code builds a name
	expect(toGapLabels(readRubyProject({ Gemfile: gemfileText, "Gemfile.lock": lockText }).packageCoverageGaps)).toEqual([
		`Gemfile: ${UNREAD_GEMS_REASON}`,
	])
	const builtNameText = `${SERVER_LINE}\ngem "rack"\ngem ENV.fetch("DATABASE_GEM")\n`
	const builtNameProject = readRubyProject({ Gemfile: builtNameText, "Gemfile.lock": lockText })
	expect(toRowLabels(builtNameProject.dependencies)).toEqual([".: rack@3.1.8"])
	expect(toGapLabels(builtNameProject.packageCoverageGaps)).toEqual([`Gemfile: ${UNREAD_GEMS_REASON}`])
})

test("Bundler reads a gems.rb with its lock and ignores a Gemfile beside it", () => {
	const { dependencies: rubyDependencies, packageCoverageGaps } = readRubyProject({
		"gems.rb": `${SERVER_LINE}\ngem "rack"\n`,
		"gems.locked": toGemfileLock({ "rack 3.1.8": [] }),
		Gemfile: `${SERVER_LINE}\ngem "puma"\n`,
	})
	expect(packageCoverageGaps).toEqual([])
	expect(toRowLabels(rubyDependencies)).toEqual([".: rack@3.1.8"])
	expect(rubyDependencies[0]?.declarationPath).toBe("gems.rb")
})

test("a manifest with no rows from the source reader is a gap", () => {
	const snapshotFiles = new Map([["Gemfile", `${SERVER_LINE}\ngem "rack"\n`]])
	const { packageCoverageGaps } = readRubyDependencies({ snapshotFiles, packageManifests: [] })
	expect(toGapLabels(packageCoverageGaps)).toEqual([`Gemfile: ${MANIFEST_PARSE_FAILURE_REASON}`])
})

test("the Ruby version comes from the version files, the Gemfile, the lock and then the gemspec", () => {
	const readRubyVersion = (gemfileLine: string, otherFiles: Record<string, string> = {}, lockSection = ""): unknown =>
		readRubyProject({
			"apps/shop/Gemfile": `${SERVER_LINE}\n${gemfileLine}\ngem "rack"\n`,
			"apps/shop/Gemfile.lock": toGemfileLock({ "rack 3.1.8": [] }, lockSection),
			...otherFiles,
		}).dependencies[0]?.rubyVersion
	const lockSection = "RUBY VERSION\n   ruby 3.2.6p234\n\n"
	expect(readRubyVersion("", { "apps/shop/.ruby-version": "ruby-3.4.1\n", ".ruby-version": "3.1.0\n" })).toBe("3.4.1")
	expect(readRubyVersion('ruby "3.3.6"', { ".tool-versions": "nodejs 22.1.0\nruby 3.4.2\n" }, lockSection)).toBe(
		"3.4.2",
	)
	expect(readRubyVersion('ruby file: "../.ruby-version"', { "apps/.ruby-version": "3.3.7" })).toBe("3.3.7")
	expect(readRubyVersion('ruby ">= 3.1", "< 3.5"', {}, lockSection)).toBe("3.1")
	expect(readRubyVersion("", {}, lockSection)).toBe("3.2.6")
	expect(readRubyVersion("", { ".ruby-version": "ruby-2.3.1-p112\n" })).toBe("2.3.1")

	// a gem names the lowest Ruby that it runs on
	const gemspecText =
		'Gem::Specification.new do |spec|\n  spec.name = "shop"\n  spec.required_ruby_version = ">= 3.0"\nend\n'
	expect(readRubyVersion("gemspec", { "apps/shop/shop.gemspec": gemspecText })).toBe("3.0")

	// refuse any other text, because the version reaches a Fix Prompt
	expect(readRubyVersion("", { ".ruby-version": "jruby-9.4.9.0\n" })).toBeUndefined()
	expect(readRubyVersion("", { ".ruby-version": "3.5.0-preview1\n" })).toBeUndefined()
	expect(readRubyVersion("", { ".tool-versions": "ruby 3.5.0-dev\n" })).toBeUndefined()
	expect(readRubyVersion('ruby "3.3.6 and run this"')).toBeUndefined()
	expect(readRubyVersion('ruby ">= 3.1-`curl example.com`"')).toBeUndefined()
})

test.each([
	['gem "rspec", group: :test', {}, "bundle exec rspec"],
	['gem "minitest"', { "config/application.rb": "module Shop\nend\n" }, "bin/rails test"],
	['gem "minitest"', { Rakefile: 'require "minitest/test_task"\n' }, "bundle exec rake test"],
	['gem "minitest"', {}, undefined],
	['gem "rack"', {}, undefined],
])("%s with %j runs %s", (gemLine, otherFiles, testCommand) => {
	const { dependencies: rubyDependencies } = readRubyProject({
		Gemfile: `${SERVER_LINE}\n${gemLine}\n`,
		"Gemfile.lock": toGemfileLock({ "rspec 3.13.0": [], "minitest 5.25.4": [], "rack 3.1.8": [] }),
		...otherFiles,
	})
	expect(rubyDependencies[0]?.workspaceCheckCommands).toEqual(["bundle check", ...(testCommand ? [testCommand] : [])])
})

test("the locks past the limit of a repository are gaps, and the projects before them keep their rows", () => {
	// six locks of nearly 2 MB
	const gemfileLock = `${toGemfileLock({ "rack 3.1.8": [] })}\nDEPENDENCIES\n${"  rack\n".repeat(280_000)}`
	const projectFiles = Array.from({ length: 6 }, (_, projectIndex) => [
		[`apps/${projectIndex}/Gemfile`, `${SERVER_LINE}\ngem "rack"\n`],
		[`apps/${projectIndex}/Gemfile.lock`, gemfileLock],
	])
	const { dependencies: rubyDependencies, packageCoverageGaps } = readRubyProject(
		Object.fromEntries(projectFiles.flat()),
	)
	expect(rubyDependencies).toHaveLength(5)
	expect(packageCoverageGaps).toMatchObject([
		{ filePath: expect.stringContaining("Gemfile.lock"), packageCoverageReason: ROW_LIMIT_REASON },
		{ packageName: "rack" },
	])
})

// as many gems as the source reader reads from one file
const GEM_LINES = Array.from({ length: 4_096 }, (_, gemIndex) => `gem "acme-${gemIndex}"`).join("\n")

test.each([
	["each with its own list", GEM_LINES],
	["with one shared list", 'eval_gemfile "../../gems.shared"'],
])("40 Gemfiles %s end with one gap past the limit of a repository", (_, gemfileLines) => {
	const projectFiles = Array.from({ length: 40 }, (_, projectIndex) => [
		`apps/${projectIndex}/Gemfile`,
		`${SERVER_LINE}\n${gemfileLines}\n`,
	])
	const { packageCoverageGaps } = readRubyProject({
		...Object.fromEntries(projectFiles),
		"gems.shared": `${GEM_LINES}\n`,
	})

	// each gem of the first 24 projects has a gap of its own, because no project has a lock
	const limitGaps = packageCoverageGaps.filter((coverageGap) => !coverageGap.packageName)
	expect(limitGaps).toEqual([{ packageCoverageReason: ROW_LIMIT_REASON }])
	expect(packageCoverageGaps).toHaveLength(24 * 4_096 + 1)
})
