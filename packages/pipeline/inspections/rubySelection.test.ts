// the Ruby selection tests: what Bundler and Rails write, the schema, the endings and names of Ruby code, namespace
// folders, the test rule of each kind, and the files that say which gems a project uses
import { describe, expect, test } from "bun:test"
import { inspectionKinds } from "@carlnotes/contracts/enums"
import { inspectionPathExclusion } from "@carlnotes/contracts/inspectionPackageChanges"
import { toInspectableFiles } from "./inspectableFiles"
import { isInspectionSupportPath, selectInspectionFiles } from "./inspectionFilePriority"
import { findRootManifestPaths } from "./packageManifestPaths"
import { hasSupportedWorkspace, readPackageMetadata, selectPackageMetadata } from "./pinnedPackageChangeRead"
import {
	expectSelectedPaths,
	measureTestTree,
	SOURCE_KINDS,
	toSelectedPaths,
	toTestTreeEntries,
} from "./repositoryTreeTestFixtures"
import { isGemManifest, isRailsSchema, isRubyPath, isRubySourcePath, isRubyTest } from "./rubyFilePaths"
import { isResolverManifestPath } from "./sourceReader"

// Ruby files in namespaces that are named like a folder rule
const NAMESPACE_PATHS = [
	"app/models/ci/build/finish.rb",
	"app/models/vendor/payout.rb",
	"app/services/examples/copy.rb",
	"app/views/docs/show.html.erb",
	"lib/fleet/target/plan.rb",
]

// tests by their folder and by their name
const TEST_PATHS = [
	"spec/models/rental_spec.rb",
	"spec/factories/rentals.rb",
	"test/system/rentals_test.rb",
	"features/step_definitions/rental_steps.rb",
	"features/support/env.rb",
	"lib/fleet/price_test.rb",
	"packs/fleet/price_spec.rb",
]

// names that only look like tests, and the code that fills a database
const PRODUCTION_PATHS = [
	"app/models/contest.rb",
	"app/models/test.rb",
	"app/services/latest.rb",
	"lib/specification.rb",
	"app/features/support/ticket.rb",
	"db/seeds.rb",
	"db/seeds/bikes.rb",
]

// a Rails app with an engine that has a gemspec and no lock, and a gem with a lock of its own
const PROJECT_PATHS = [
	"shop/Gemfile",
	"shop/Gemfile.lock",
	"shop/app/models/rental.rb",
	"shop/engines/fleet/fleet.gemspec",
	"shop/engines/fleet/app/models/bike.rb",
	"shop/gems/price/Gemfile",
	"shop/gems/price/Gemfile.lock",
	"shop/gems/price/price.gemspec",
	"shop/gems/price/lib/price.rb",
]

describe("what Bundler and Rails write", () => {
	test("leaves out installed gems, built assets, caches and logs", () => {
		const outputPaths = [
			"vendor/bundle/ruby/3.4.0/gems/rack-3.1.0/lib/rack.rb",
			"public/assets/application-3f2a.js",
			"public/packs/js/app.js",
			"public/packs-test/js/app.js",
			"tmp/cache/bootsnap/load.rb",
			"log/tasks.rb",
			"coverage/index.html",
		]
		for (const manifestPath of ["Gemfile", "gems.rb", "rentals.gemspec"]) {
			const projectPaths = [manifestPath, "lib/rentals.rb"]
			expectSelectedPaths([...projectPaths, ...outputPaths], projectPaths)
		}
	})

	test("reads the same folders in another project", () => {
		const filePaths = ["log/writer.go", "tmp/plan.py", "public/assets/app.js"]
		for (const inspectionKind of SOURCE_KINDS) {
			expect(toSelectedPaths(inspectionKind, toTestTreeEntries(filePaths))).toEqual(filePaths)
			// expect the rule beside the project's Gemfile alone
			const nestedPaths = ["shop/Gemfile", "shop/app/models/rental.rb", ...filePaths]
			expect(toSelectedPaths(inspectionKind, toTestTreeEntries(nestedPaths))).toEqual(nestedPaths)
		}
	})

	test("counts what Rails wrote with the generated files, and measures a module without it", async () => {
		const filePaths = ["Gemfile", "app/models/rental.rb", "log/tasks.rb", "tmp/plan.rb"]
		const repositoryMeasure = await measureTestTree("performance", filePaths)
		expect(repositoryMeasure.skipCounts).toEqual({ generated: 2 })
		expect(repositoryMeasure.modules.map((repositoryModule) => repositoryModule.path)).toEqual(["app", "."])
	})

	test("never reads a key, encrypted credentials or Bundler's settings", () => {
		const secretPaths = [
			"config/master.key",
			"config/credentials/production.key",
			"config/credentials.yml.enc",
			".bundle/config",
		]
		expectSelectedPaths([...secretPaths, "Gemfile", "config/puma.rb"], ["Gemfile", "config/puma.rb"])
	})

	test("gives the schema to Performance alone", async () => {
		const schemaPaths = ["db/schema.rb", "db/animals_schema.rb", "db/structure.sql"]
		const filePaths = [...schemaPaths, "db/migrate/20260301090000_add_bikes.rb", "app/models/schema.rb"]
		expect(toSelectedPaths("performance", toTestTreeEntries(filePaths))).toEqual(filePaths)

		// the other kinds count it as generated
		for (const inspectionKind of ["security", "quality", "upgrades"] as const) {
			expect(toSelectedPaths(inspectionKind, toTestTreeEntries(filePaths))).toEqual(filePaths.slice(3))
		}
		expect((await measureTestTree("quality", filePaths)).skipCounts).toEqual({ generated: 3 })
	})
})

describe("the endings and names of Ruby code", () => {
	test("reads each file that the source reader parses, and the templates", () => {
		const rubyPaths = [
			"Capfile",
			"Gemfile",
			"Rakefile",
			"app/views/admin/rentals/_row.arb",
			"app/views/rentals/feed.atom.builder",
			"app/views/rentals/index.json.jbuilder",
			"app/views/rentals/invoice.pdf.prawn",
			"app/views/rentals/show.rabl",
			"config.ru",
			"lib/tasks/rentals.rake",
			"rentals.gemspec",
		]
		const templatePaths = ["app/views/a.html.erb", "app/views/b.html.haml", "app/views/c.html.slim"]
		expectSelectedPaths([...rubyPaths, ...templatePaths], [...rubyPaths, ...templatePaths])
		expect(rubyPaths.filter((filePath) => !isRubyPath(filePath))).toEqual([])
		expect(templatePaths.filter(isRubyPath)).toEqual([])
	})

	test("tells Ruby code from a page in Russian, a translation of a Flutter app and a Dockerfile", () => {
		const otherPaths = ["lib/l10n/app_en.arb", "public/index.html.ru", "Podfile", "fastlane/Fastfile"]
		expectSelectedPaths(otherPaths, ["Podfile"])
		expect([...otherPaths, "Dockerfile.builder"].filter(isRubyPath)).toEqual([])
	})

	test("reads a gems.rb as a manifest outside the folders with classes alone", () => {
		expect(["gems.rb", "app/gems.rb", "engines/fleet/gems.rb"].every(isGemManifest)).toBe(true)
		expect(["lib/gems.rb", "app/models/shop/gems.rb", "gemfiles/rails_8.gemfile"].some(isGemManifest)).toBe(false)
	})

	test("sends the source reader the files that describe a project first", () => {
		const projectPaths = [
			"Gemfile",
			"engines/fleet/fleet.gemspec",
			"config/application.rb",
			"config/initializers/01_zeitwerk.rb",
		]
		expect(projectPaths.every(isResolverManifestPath)).toBe(true)
		expect(["config/puma.rb", "config/initializers/mail.rb", "Rakefile"].some(isResolverManifestPath)).toBe(false)
	})
})

describe("namespace folders", () => {
	test("reads a namespace that is named like a category in the ordinary order", () => {
		expectSelectedPaths(NAMESPACE_PATHS, NAMESPACE_PATHS)
		expect(NAMESPACE_PATHS.filter(isInspectionSupportPath)).toEqual([])
		expect(NAMESPACE_PATHS.map(inspectionPathExclusion)).toEqual(NAMESPACE_PATHS.map(() => undefined))

		// rank a manifest first, and a namespace with production code ahead of a test
		const orderedPaths = ["Gemfile", "rentals.gemspec", ...NAMESPACE_PATHS, "spec/models/rental_spec.rb"]
		const { files: selectedFiles } = selectInspectionFiles(toTestTreeEntries(orderedPaths.toReversed()), 1_000)
		expect(selectedFiles.map((selectedFile) => selectedFile.path)).toEqual(orderedPaths)
	})

	test("applies the folder rules outside the app's code, to vendored and generated code and to other languages", () => {
		const excludedPaths = [
			"build/tools.rb",
			"examples/basic.rb",
			"samples/config.rb",
			"lib/vendor/tar.rb",
			"lib/generated/rental_pb.rb",
			"app/graphql/__generated__/schema.rb",
			"app/javascript/build/plan.ts",
			"examples/shop/app/models/rental.rb",
		]
		expectSelectedPaths([...excludedPaths, "app/models/rental.rb"], ["app/models/rental.rb"])
	})
})

describe("Ruby tests", () => {
	test("leaves tests out for Performance and Tech Stack and keeps them for Quality and Security", () => {
		const filePaths = [...PRODUCTION_PATHS, ...TEST_PATHS]
		for (const inspectionKind of inspectionKinds) {
			const shouldReadTests = inspectionKind === "quality" || inspectionKind === "security"
			expect(toSelectedPaths(inspectionKind, toTestTreeEntries(filePaths))).toEqual(
				shouldReadTests ? filePaths : PRODUCTION_PATHS,
			)
		}
		// expect the same rule for a recorded response
		expect(toSelectedPaths("performance", toTestTreeEntries(["spec/cassettes/rates.yml"]))).toEqual([])
	})

	test("tells a test from a file of another language and a name that only looks like a test", () => {
		expect(TEST_PATHS.filter((testPath) => !isRubyTest(testPath))).toEqual([])
		expect(TEST_PATHS.filter((testPath) => !isInspectionSupportPath(testPath))).toEqual([])
		expect(PRODUCTION_PATHS.filter(isInspectionSupportPath)).toEqual([])
		expect([...PRODUCTION_PATHS, "spec/rates.py", "spec/views/rental.html.erb"].filter(isRubyTest)).toEqual([])
	})

	test("keeps the Gemfile of an app that only tests use", () => {
		const filePaths = ["Gemfile", "lib/rentals.rb", "spec/dummy/Gemfile", "spec/dummy/app/models/rental.rb"]
		expect(toSelectedPaths("upgrades", toTestTreeEntries(filePaths))).toEqual(filePaths.slice(0, 3))
	})
})

describe("Bundler projects in Tech Stack", () => {
	test("offers a Bundler project at the estimate and at the pin", async () => {
		for (const manifestPath of ["shop/Gemfile", "shop/gems.rb", "shop/rentals.gemspec"]) {
			const filePaths = [manifestPath, "shop/lib/rentals.rb"]
			expect(await measureTestTree("upgrades", filePaths)).toMatchObject({
				supportsPackageChanges: true,
				unsupportedWorkspaces: [],
			})
			const treeEntries = toTestTreeEntries(filePaths)
			const rootManifestPaths = findRootManifestPaths(filePaths, treeEntries)
			expect(rootManifestPaths).toEqual([manifestPath])
			expect(hasSupportedWorkspace(filePaths, rootManifestPaths, treeEntries)).toBe(true)
		}
	})

	test("keeps the Gemfiles and gemspecs above a picked folder up to the first with a lock", async () => {
		const treeEntries = toTestTreeEntries(PROJECT_PATHS)
		const listManifests = (rubyPath: string): string[] => findRootManifestPaths([rubyPath], treeEntries)
		expect(listManifests("shop/engines/fleet/app/models/bike.rb")).toEqual([
			"shop/engines/fleet/fleet.gemspec",
			"shop/Gemfile",
		])
		expect(listManifests("shop/gems/price/lib/price.rb")).toEqual([
			"shop/gems/price/Gemfile",
			"shop/gems/price/price.gemspec",
		])

		// pick a folder beside the root Gemfile
		const appPaths = ["Gemfile", "app/models/rental.rb", "lib/rates.rb"]
		const moduleSelection = toInspectableFiles({
			treeEntries: toTestTreeEntries(appPaths),
			inspectionKind: "upgrades",
			modulePaths: ["app"],
			memberPaths: [],
		})
		expect(moduleSelection.files.map((selectedFile) => selectedFile.path)).toEqual(appPaths.slice(0, 2))
		expect(await measureTestTree("upgrades", appPaths, ["app"])).toMatchObject({ supportsPackageChanges: true })
	})

	test("refuses Ruby source that no Gemfile and no gemspec governs", async () => {
		// expect no workspace from a lock, from a template or from the Gemfile of a sibling
		for (const filePaths of [
			["scripts/report.rb"],
			["scripts/Gemfile.lock", "scripts/report.rb"],
			["billing/Gemfile", "scripts/report.rb"],
		]) {
			expect(await measureTestTree("upgrades", filePaths)).toMatchObject({
				supportsPackageChanges: false,
				unsupportedWorkspaces: ["scripts"],
			})
		}
		const templatePaths = ["Gemfile", "app/views/rentals/index.html.erb", "app/views/rentals/index.json.jbuilder"]
		expect(await measureTestTree("upgrades", templatePaths)).toMatchObject({ supportsPackageChanges: false })
	})

	test("reads iPhone pods without treating a tool Gemfile as a Ruby project", async () => {
		const filePaths = [
			"Gemfile",
			"Podfile",
			"Rakefile",
			"Rides/Ride.swift",
			"fastlane/Fastfile",
			"fastlane/actions/upload_symbols.rb",
			"log/Writer.swift",
			"vendor/bundle/ruby/3.4.0/gems/fastlane-2.230.0/lib/fastlane.rb",
		]
		expect(await measureTestTree("upgrades", filePaths)).toMatchObject({ supportsPackageChanges: true })
		// Removing the pod manifest leaves only mobile build tools.
		const withoutPods = filePaths.filter((path) => path !== "Podfile")
		expect(await measureTestTree("upgrades", withoutPods)).toMatchObject({ supportsPackageChanges: false })
		expect(toSelectedPaths("quality", toTestTreeEntries(filePaths))).toEqual([
			"Gemfile",
			"Podfile",
			"Rakefile",
			"Rides/Ride.swift",
			"fastlane/actions/upload_symbols.rb",
			"log/Writer.swift",
		])
	})

	test("reads the lock and the version files as metadata beside a selected manifest alone", () => {
		for (const inspectionKind of inspectionKinds) {
			const selectedPaths = toSelectedPaths(
				inspectionKind,
				toTestTreeEntries(["Gemfile", "Gemfile.lock", "gems.locked"]),
			)
			expect(selectedPaths).toEqual(["Gemfile"])
		}

		// leave out a lock beside no selected Gemfile and the lock of the other manifest
		const metadataPaths = ["shop/Gemfile.lock", "shop/.ruby-version", ".ruby-version", ".tool-versions"]
		const otherPaths = ["Gemfile.lock", "shop/gems.locked", "tools/Gemfile.lock", "tools/.ruby-version"]
		const snapshotFiles = new Map([
			["shop/Gemfile", ""],
			["shop/lib/rentals.rb", ""],
		])
		expect(selectPackageMetadata(toTestTreeEntries([...metadataPaths, ...otherPaths]), snapshotFiles, [])).toEqual({
			paths: metadataPaths,
			packageMetadataGaps: [],
		})
		expect(
			selectPackageMetadata([{ path: "shop/Gemfile.lock", size: 2_000_000 }], snapshotFiles, []).packageMetadataGaps,
		).toEqual([{ filePath: "shop/Gemfile.lock", packageCoverageReason: "The file exceeds the metadata size limit." }])
	})

	test("keeps an unread lock as an empty text", async () => {
		const treeReader = { readFiles: async () => new Map<string, string>() }
		const testRepository = { githubOwner: "acme", githubName: "rentals" }
		const packageMetadata = await readPackageMetadata(treeReader, testRepository, "abc", ["shop/Gemfile.lock"], [])
		expect([...packageMetadata]).toEqual([["shop/Gemfile.lock", ""]])
	})
})

test("reads the longest path that Git allows in no time", () => {
	const startedAt = performance.now()
	for (const repeatedText of [
		"lib/",
		"app/",
		"views/",
		"db/",
		"features/",
		"a_",
		"a.",
		"autoload",
		"config/initializers/",
	]) {
		const longPath = repeatedText.repeat(4_096 / repeatedText.length)
		for (const fileName of ["gems.rb", "a.arb", "a.ru", "schema.sql", "a"]) {
			const pathChecks = [
				isRubyPath,
				isRubyTest,
				isRailsSchema,
				isGemManifest,
				isRubySourcePath,
				isResolverManifestPath,
			]
			for (const isMatchingPath of [...pathChecks, inspectionPathExclusion]) {
				isMatchingPath(`${longPath}${fileName}`)
			}
		}
	}
	expect(performance.now() - startedAt).toBeLessThan(500)
})
