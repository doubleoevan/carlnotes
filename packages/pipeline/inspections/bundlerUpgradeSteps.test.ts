// check the steps that a Fix Prompt gives for a project with Bundler
import { expect, test } from "bun:test"
import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import { toBundlerUpgradeSteps } from "./bundlerUpgradeSteps"
import { listBlockingGems } from "./gemReleaseBlockers"
import type { ReleaseEnginesReader } from "./packageReleaseEvidence"
import { toGemfileLock } from "./rubyPackageTestFixtures"
import { readTestDependencies } from "./sourceReadTestFixtures"

type UpgradeStepsOptions = {
	projectFiles: Record<string, string>
	// the gem and its new release, as in `faraday 2.14.0`
	gemRelease?: string
	workspace?: string
	releaseEngines?: NonNullable<ReturnType<ReleaseEnginesReader>>["ruby"]
}

// read the project's files and return the steps of one gem
function toTestUpgradeSteps({
	projectFiles,
	gemRelease = "faraday 2.14.0",
	workspace = ".",
	releaseEngines = { versionRequirements: [">= 3.0"], neededGems: [] },
}: UpgradeStepsOptions): string {
	const [packageName = "", targetPackageVersion] = gemRelease.split(" ")
	const { dependencies: rubyDependencies } = readTestDependencies(new Map(Object.entries(projectFiles)))
	const rubyDependency = rubyDependencies.find(
		(packageDependency) => packageDependency.packageName === packageName && packageDependency.workspace === workspace,
	)
	if (!rubyDependency) {
		throw new Error(`no row for ${packageName}`)
	}
	return toBundlerUpgradeSteps({ packageName, targetPackageVersion } as InspectionPackageChange, {
		...rubyDependency,
		readReleaseEngines: () => ({ ruby: releaseEngines }),
	})
}

// a Gemfile whose first gem stands on line 4
function toGemfile(...gemLines: string[]): string {
	return ['source "https://rubygems.org"', 'ruby "3.3.6"', "", ...gemLines, ""].join("\n")
}

const FARADAY_AND_RSPEC_LOCK = toGemfileLock({ "faraday 2.9.0": [], "rspec-rails 7.1.0": [] })
const LOCK_NOTE =
	"Check that Gemfile.lock shows faraday 2.14.0, because Bundler also succeeds with an older version. Read its other changes too, because a gem can go down to an older release."
const MOVED_ALONG_NOTE =
	"Bundler moves such a gem along if a newer release of it allows 2.14.0. If the lock still shows the old version, upgrade or remove that gem first."

test("a requirement that allows the release moves the lock alone", () => {
	const gemfileText = toGemfile('gem "faraday", "~> 2.9"', 'gem "rspec-rails", group: :test')
	expect(toTestUpgradeSteps({ projectFiles: { Gemfile: gemfileText, "Gemfile.lock": FARADAY_AND_RSPEC_LOCK } })).toBe(
		`The requirement at \`Gemfile:4\` allows 2.14.0. In the repository root, run \`bundle update faraday --conservative\`, \`bundle check\` and \`bundle exec rspec\`. ${LOCK_NOTE}`,
	)
})

test.each([
	["a range", '"~> 2.9.0"', "faraday 2.14.0", "~> 2.14"],
	["a range below the next major version", '"~> 2.9"', "faraday 3.0.0", "~> 3.0"],
	["an upper limit", '">= 2.0", "< 2.10"', "faraday 2.14.0", "~> 2.14"],
	["one exact version", '"2.9.0"', "faraday 2.14.0", "2.14.0"],
	["one exact version with a sign", '"= 2.9.0"', "faraday 2.14.0", "2.14.0"],
])("a requirement of %s changes before the lock", (_requirementKind, requirementText, gemRelease, newRequirement) => {
	const projectFiles = {
		Gemfile: toGemfile(`gem "faraday", ${requirementText}`),
		"Gemfile.lock": FARADAY_AND_RSPEC_LOCK,
	}
	expect(toTestUpgradeSteps({ projectFiles, gemRelease })).toStartWith(
		`Set the requirement at \`Gemfile:4\` to \`${newRequirement}\`. In the repository root, run \`bundle update faraday --conservative\``,
	)
})

test("an application and the engine that it loads get the same steps, which change the engine's line", () => {
	const engineText =
		'Gem::Specification.new do |spec|\n  spec.name = "billing"\n  spec.add_dependency "faraday", "< 2.12"\nend\n'
	const engineSection = "PATH\n  remote: engines/billing\n  specs:\n    billing (0.1.0)\n      faraday (< 2.12)\n\n"
	const projectFiles = {
		Gemfile: toGemfile('gem "faraday", "~> 2.9"', 'gem "billing", path: "engines/billing"'),
		"Gemfile.lock": toGemfileLock({ "faraday 2.9.0": [] }, engineSection),
		"engines/billing/billing.gemspec": engineText,
	}

	// name the line of the gemspec once and not the lock's copy of it
	const upgradeSteps = `Set the requirement at \`engines/billing/billing.gemspec:3\` to \`~> 2.14\`. In the repository root, run \`bundle update faraday --conservative\` and \`bundle check\`. ${LOCK_NOTE}`
	expect(toTestUpgradeSteps({ projectFiles })).toBe(upgradeSteps)
	expect(toTestUpgradeSteps({ projectFiles, workspace: "engines/billing" })).toBe(upgradeSteps)
})

test("a gem of the lock that needs an older version is named with its need", () => {
	const projectFiles = {
		Gemfile: toGemfile('gem "faraday"', 'gem "faraday_middleware"'),
		"Gemfile.lock": toGemfileLock({
			"faraday 1.10.4": [],
			"faraday-retry 2.2.1": ["faraday (>= 1.0)"],
			"faraday_middleware 1.2.1": ["faraday (~> 1.0)"],
		}),
	}
	expect(toTestUpgradeSteps({ projectFiles })).toEndWith(
		`${LOCK_NOTE} \`faraday_middleware\` needs \`faraday ~> 1.0\`. ${MOVED_ALONG_NOTE}`,
	)
})

test("a gem that rules out what the release needs is named too", () => {
	const projectFiles = {
		Gemfile: toGemfile('gem "sidekiq"', 'gem "sinatra"', 'gem "rack", "~> 2.2"'),
		"Gemfile.lock": toGemfileLock({
			"rack 2.2.10": [],
			"sidekiq 7.3.7": ["rack (>= 2.2.4)"],
			"sinatra 3.2.0": ["rack (~> 2.2, >= 2.2.4)"],
		}),
	}
	const releaseEngines = {
		versionRequirements: [">= 3.2"],
		neededGems: [{ gemName: "rack", versionRequirements: [">= 3.1.0"] }],
	}
	const upgradeSteps = toTestUpgradeSteps({ projectFiles, gemRelease: "sidekiq 8.0.0", releaseEngines })
	expect(upgradeSteps).toContain("The release needs other gems too, so set `rack` to `>= 3.1.0` at `Gemfile:6`.")
	expect(upgradeSteps).toContain("`sinatra` needs `rack ~> 2.2`, which 8.0.0 rules out.")
})

test("the gems that come with a release of rails don't hold the release back", () => {
	const projectFiles = {
		Gemfile: toGemfile('gem "rails"', 'gem "acts_as_commentable"'),
		"Gemfile.lock": toGemfileLock({
			"actionpack 8.0.5": ["activesupport (= 8.0.5)"],
			"activerecord 8.0.5": ["activesupport (= 8.0.5)"],
			"activesupport 8.0.5": [],
			"acts_as_commentable 6.0.0": ["activerecord (>= 6.0, < 8.1)"],
			"rails 8.0.5": ["actionpack (= 8.0.5)", "activerecord (= 8.0.5)", "activesupport (= 8.0.5)"],
		}),
	}
	const railsParts = ["actionpack", "activerecord", "activesupport"]
	const releaseEngines = {
		versionRequirements: [">= 3.2"],
		neededGems: railsParts.map((gemName) => ({ gemName, versionRequirements: ["= 8.1.4"] })),
	}

	// Bundler moves actionpack with rails, so only the other gem is named
	expect(toTestUpgradeSteps({ projectFiles, gemRelease: "rails 8.1.4", releaseEngines })).toContain(
		"older release. `acts_as_commentable` needs `activerecord < 8.1`, which 8.1.4 rules out. Bundler moves",
	)
})

test("a project with no lock installs its gems, and one with no Gemfile runs its own tests", () => {
	const gemfileText = toGemfile('gem "faraday", "2.9.0"')
	expect(toTestUpgradeSteps({ projectFiles: { Gemfile: gemfileText } })).toBe(
		"Set the requirement at `Gemfile:4` to `2.14.0`. In the repository root, run `bundle install` and `bundle check`.",
	)

	// a gem's own project can have no Gemfile
	const gemspecText =
		'Gem::Specification.new do |spec|\n  spec.name = "rates"\n  spec.add_dependency "faraday", "2.9.0"\nend\n'
	expect(
		toTestUpgradeSteps({ projectFiles: { "gems/rates/rates.gemspec": gemspecText }, workspace: "gems/rates" }),
	).toBe(
		"Set the requirement at `gems/rates/rates.gemspec:3` to `2.14.0`. In `gems/rates`, install the gems and run the tests. It has no Gemfile, so Bundler can’t do either. 2.14.0 needs Ruby `>= 3.0`, and this project names no Ruby version.",
	)
})

test("the steps say who uses the gem and what is not known about Ruby", () => {
	const developmentText = toGemfile("group :development, :test do", '  gem "faraday"', "end")
	const projectFiles = { Gemfile: developmentText, "Gemfile.lock": FARADAY_AND_RSPEC_LOCK }
	expect(toTestUpgradeSteps({ projectFiles })).toEndWith("Only development and tests use this gem.")

	// a release can name no version of Ruby
	const releaseEngines = { versionRequirements: [], neededGems: [] }
	expect(toTestUpgradeSteps({ projectFiles, releaseEngines })).toEndWith(
		"2.14.0 names no Ruby version. Confirm that it runs on Ruby 3.3.6.",
	)
})

test("a hostile lock leaves the steps short", () => {
	const needingGems = Object.fromEntries(
		Array.from({ length: 2_000 }, (_, gemIndex) => [`gem-${gemIndex} 1.0.0`, ["faraday (~> 1.0)"]]),
	)
	const projectFiles = {
		Gemfile: toGemfile('gem "faraday"'),
		"Gemfile.lock": toGemfileLock({ "faraday 1.10.4": [], ...needingGems }),
	}
	const upgradeSteps = toTestUpgradeSteps({ projectFiles })
	expect(upgradeSteps).toContain("`gem-0` needs `faraday ~> 1.0`")
	expect(upgradeSteps.length).toBeLessThan(900)
})

test("the releases of one lock are compared with a limited number of requirements", () => {
	// 1,000 gems that need faraday with 100 requirements each
	const neededGem = `faraday (${Array.from({ length: 100 }, () => "~> 1.0").join(", ")})`
	const needingGems = Array.from({ length: 1_000 }, (_, gemIndex) => [`gem-${gemIndex} 1.0.0`, [neededGem]])
	const snapshotFiles = new Map([
		["Gemfile", toGemfile('gem "faraday"')],
		["Gemfile.lock", toGemfileLock({ "faraday 1.10.4": [], ...Object.fromEntries(needingGems) })],
	])
	const [faradayDependency] = readTestDependencies(snapshotFiles).dependencies
	const projectGroup = faradayDependency?.rubyProjectGroup
	const countBlockingGems = (): number | undefined =>
		projectGroup &&
		listBlockingGems(projectGroup, { gemName: "faraday", releaseVersion: "2.14.0", neededGems: [] }).length

	// the first two lists use up the limit, so the third list names no gem
	expect(Array.from({ length: 3 }, countBlockingGems)).toEqual([1_000, 999, 0])
})
