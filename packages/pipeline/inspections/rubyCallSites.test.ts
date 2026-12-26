// check which declared gem each use in Ruby code belongs to
import { expect, test } from "bun:test"
import { readDependencies } from "./packageDependencies"
import { toGemfileLock } from "./rubyPackageTestFixtures"
import { readTestDependencies, readTestSource } from "./sourceReadTestFixtures"

// what the gems of a large Rails application need of each other
const NEEDED_GEMS: Record<string, string[]> = {
	"activerecord 8.0.1": ["activesupport (= 8.0.1)"],
	"activestorage 8.0.1": ["activerecord (= 8.0.1)"],
	"activesupport 8.0.1": ["i18n (>= 1.6, < 2)", "json (>= 2.6)"],
	"arel 9.0.0": [],
	"aws-sdk-core 3.219.0": [],
	"aws-sdk-s3 1.182.0": ["aws-sdk-core (~> 3, >= 3.216.0)"],
	"aws-sdk-sqs 1.91.0": ["aws-sdk-core (~> 3, >= 3.216.0)"],
	"cloudinary 2.3.0": [],
	"devise 4.9.4": ["railties (>= 4.1.0)", "warden (~> 1.2.3)"],
	"faraday 2.12.2": ["faraday-net_http (>= 2.0, < 3.5)", "json"],
	"faraday-net_http 3.4.0": ["net-http (>= 0.5.0)"],
	"faraday-retry 2.2.1": ["faraday (~> 2.0)"],
	"google-cloud-storage 1.55.0": ["googleauth (~> 1.9)"],
	"googleauth 1.12.0": [],
	"i18n 1.14.7": [],
	"json 2.9.1": [],
	"kaminari 1.2.2": ["kaminari-activerecord (= 1.2.2)", "kaminari-core (= 1.2.2)"],
	"kaminari-activerecord 1.2.2": ["activerecord", "kaminari-core (= 1.2.2)"],
	"kaminari-core 1.2.2": [],
	"kt-paperclip 7.2.2": [],
	"net-http 0.6.0": [],
	"omniauth-saml 2.2.1": ["ruby-saml (~> 1.17)"],
	"pg 1.5.9": [],
	"public_activity 3.0.1": ["activerecord (>= 6.1)"],
	"rack 3.1.8": [],
	"rack-cors 2.0.2": ["rack (>= 2.0.0)"],
	"rails 8.0.1": ["activerecord (= 8.0.1)", "activestorage (= 8.0.1)", "railties (= 8.0.1)"],
	"railties 8.0.1": ["rack (>= 2.2.4)"],
	"ruby-openai 7.3.1": ["faraday (>= 1)"],
	"ruby-saml 1.17.0": [],
	"sidekiq 7.3.7": ["rack (>= 2.2.4)"],
	"warden 1.2.9": ["rack (>= 2.0.9)"],
}

type ListCallSitesOptions = {
	declaredGemNames: string[]
	codeText: string
	hasLock?: boolean
	otherFiles?: Record<string, string>
}

// list each use as "gem: api:line" after a read of the code in an application that declares the gems
function listCallSites({
	declaredGemNames,
	codeText,
	hasLock = true,
	otherFiles = {},
}: ListCallSitesOptions): string[] {
	const versionsByName = Object.fromEntries(Object.keys(NEEDED_GEMS).map((gemLabel) => gemLabel.split(" ")))
	const gemLines = declaredGemNames.map((gemName) => `gem "${gemName}", "${versionsByName[gemName]}"`)
	const projectFiles = {
		Gemfile: ['source "https://rubygems.org"', ...gemLines].join("\n"),
		...(hasLock ? { "Gemfile.lock": toGemfileLock(NEEDED_GEMS) } : {}),
		"app/services/report.rb": codeText,
		...otherFiles,
	}
	const { dependencies: rubyDependencies } = readTestDependencies(new Map(Object.entries(projectFiles)))
	return rubyDependencies.flatMap(({ packageName, packageCallSites }) =>
		packageCallSites.map(({ api: apiName, line }) => `${packageName}: ${apiName}:${line}`),
	)
}

const APP_GEMS = ["rails", "sidekiq", "devise", "kaminari", "pg", "public_activity", "cloudinary"]

test.each([
	["Devise::Strategies::Base.new", APP_GEMS, "devise: Devise::Strategies::Base.new:1"],
	["module Devise; class Report; end; end; Devise.setup { }", APP_GEMS, "devise: Devise.setup:1"],
	["Rack::Cors.new(app)", ["rails", "rack-cors"], "rack-cors: Rack::Cors.new:1"],
	["Rack::Utils.escape(path)", APP_GEMS, "rails: Rack::Utils.escape:1"],
	["I18n.t(key)", APP_GEMS, "rails: I18n.t:1"],
	["ActiveRecord::Base.transaction { }", APP_GEMS, "rails: ActiveRecord::Base.transaction:1"],
	["Kaminari.configure { }", APP_GEMS, "kaminari: Kaminari.configure:1"],
	["Aws::S3::Client.new", ["aws-sdk-s3", "aws-sdk-sqs"], "aws-sdk-s3: Aws::S3::Client.new:1"],
	["ActiveStorage::Blob.find(id)", APP_GEMS, "rails: ActiveStorage::Blob.find:1"],
	["PG::ConnectionBad.new", APP_GEMS, "pg: PG::ConnectionBad.new:1"],
	["OneLogin::RubySaml::Response.new", ["omniauth-saml"], "omniauth-saml: OneLogin::RubySaml::Response.new:1"],
	["Paperclip::Attachment.new", ["kt-paperclip"], "kt-paperclip: Paperclip::Attachment.new:1"],
	["Google::Cloud::Storage.new", ["google-cloud-storage"], "google-cloud-storage: Google::Cloud::Storage.new:1"],
	["Faraday::Retry::Middleware.new", ["faraday", "faraday-retry"], "faraday-retry: Faraday::Retry::Middleware.new:1"],
	["Faraday.new", ["faraday", "faraday-retry"], "faraday: Faraday.new:1"],
	["OpenAI::Client.new", ["ruby-openai"], "ruby-openai: OpenAI::Client.new:1"],
])("%s belongs to a gem of %j", (codeText, declaredGemNames, callSite) => {
	expect(listCallSites({ declaredGemNames, codeText })).toEqual([callSite])
})

test.each([
	["a gem that two declared ones bring in", "Aws.config.update({})", ["aws-sdk-s3", "aws-sdk-sqs"]],
	["a gem that Ruby ships and no line declares", "JSON.parse(text)", APP_GEMS],
	["a part of a name that no gem declares", "Google.name", ["google-cloud-storage"]],
	["a gem that no declared one brings in", "Rack::Utils.escape(path)", ["pg", "cloudinary"]],
	["a class of the project itself", "class Kettle; end; Kettle.new", APP_GEMS],
])("the use of %s belongs to no gem", (_useKind, codeText, declaredGemNames) => {
	expect(listCallSites({ declaredGemNames, codeText })).toEqual([])
})

test("a project that declares a gem of Ruby itself has its uses", () => {
	const codeText = "JSON.parse(text)"
	expect(listCallSites({ declaredGemNames: ["rails", "json"], codeText })).toEqual(["json: JSON.parse:1"])
})

test("the lists of the public gems take the place of a lock", () => {
	const listUsesWithoutLock = (codeText: string): string[] =>
		listCallSites({ declaredGemNames: APP_GEMS, codeText, hasLock: false })
	expect(listUsesWithoutLock("ActiveRecord::Base.transaction { }")).toEqual(["rails: ActiveRecord::Base.transaction:1"])
	expect(listUsesWithoutLock("Kaminari.configure { }")).toEqual(["kaminari: Kaminari.configure:1"])
	expect(listUsesWithoutLock("Rack::Utils.escape(path)")).toEqual(["rails: Rack::Utils.escape:1"])
})

// an application that loads an engine, and a gem beside them with a lock of its own
const toGemspec = (gemName: string, neededGemName: string): string =>
	`Gem::Specification.new do |spec|\n  spec.name = "${gemName}"\n  spec.add_dependency "${neededGemName}"\nend\n`
const BILLING_SECTION = "PATH\n  remote: engines/billing\n  specs:\n    billing (0.1.0)\n      kaminari\n      pg\n\n"
const SHOP_FILES = {
	Gemfile: 'source "https://rubygems.org"\ngem "billing", path: "engines/billing"\ngem "devise"\ngem "pg"\n',
	"Gemfile.lock": toGemfileLock(NEEDED_GEMS, BILLING_SECTION),
	"engines/billing/billing.gemspec": toGemspec("billing", "kaminari").replace(
		"\nend",
		'\n  spec.add_dependency "pg"\nend',
	),
	"gems/rates/rates.gemspec": toGemspec("rates", "faraday"),
	"gems/rates/Gemfile": 'source "https://rubygems.org"\ngemspec\n',
	"gems/rates/Gemfile.lock": toGemfileLock(NEEDED_GEMS),
}

test("an application and its engine use each other's gems, and another project uses its own", () => {
	const { dependencies: rubyDependencies } = readTestDependencies(
		new Map(
			Object.entries({
				...SHOP_FILES,
				"app/models/account.rb": "class Account < PG::Connection\n  paginate = Kaminari.config\nend\n",
				"engines/billing/app/models/billing/invoice.rb": "Devise.setup\nPG.connect\nFaraday.new\n",
				"gems/rates/lib/rates.rb": "Faraday.new\nDevise.setup\n",
			}),
		),
	)

	// a use in the engine goes to the engine's own pg and not to the application's
	const callSites = rubyDependencies.flatMap(({ workspace, packageName, packageCallSites }) =>
		packageCallSites.map(({ filePath, line }) => `${workspace} ${packageName}: ${filePath}:${line}`),
	)
	expect(callSites.sort()).toEqual([
		". devise: engines/billing/app/models/billing/invoice.rb:1",
		". pg: app/models/account.rb:1",
		"engines/billing kaminari: app/models/account.rb:2",
		"engines/billing pg: engines/billing/app/models/billing/invoice.rb:2",
		"gems/rates faraday: gems/rates/lib/rates.rb:1",
	])
})

test("every project of a repository with many projects has its own uses", () => {
	// a quarter of the projects declare devise, and the others declare pg
	const serverLine = 'source "https://rubygems.org"\n'
	const projectFiles = Array.from({ length: 300 }, (_, projectIndex): [string, string][] => [
		[`apps/${projectIndex}/Gemfile`, `${serverLine}gem "${projectIndex % 2 ? "pg" : "devise"}", "1.5.9"\n`],
		[`apps/${projectIndex}/first.rb`, "PG.connect\nDevise.setup\n"],
		[`later/apps/${projectIndex}/Gemfile`, `${serverLine}gem "pg", "1.5.9"\n`],
		[`later/apps/${projectIndex}/last.rb`, "PG.connect\n"],
	])
	const { dependencies: rubyDependencies } = readTestDependencies(new Map(projectFiles.flat()))
	const callLines = rubyDependencies.flatMap(({ packageName, packageCallSites }) =>
		packageCallSites.map(({ line }) => `${packageName}:${line}`),
	)
	expect(rubyDependencies).toHaveLength(600)
	expect(callLines.filter((callLine) => callLine === "pg:1")).toHaveLength(450)
	expect(callLines.filter((callLine) => callLine === "devise:2")).toHaveLength(150)
	expect(callLines).toHaveLength(600)
})

test("a file that cannot be read leaves a gap", () => {
	const unreadPaths = ["engines/billing/app/models/billing/invoice.rb", "app/views/rentals/index.html.erb"]
	const snapshotFiles = new Map([
		...Object.entries(SHOP_FILES),
		...unreadPaths.map((unreadPath): [string, string] => [unreadPath, "Devise.setup\n"]),
	])
	const { packageCoverageGaps } = readDependencies(snapshotFiles, {
		...readTestSource(snapshotFiles, "upgrades"),
		unreadPaths,
	})
	expect(packageCoverageGaps).toEqual(
		unreadPaths.map((filePath) => ({
			filePath,
			packageCoverageReason: "Couldn’t parse this file to check package usage.",
		})),
	)
})

test("a report names no operator and no name with a hidden space", () => {
	const listGemUses = (codeText: string): string[] =>
		listCallSites({ declaredGemNames: ["pg", "rails"], codeText, otherFiles: { "lib/empty.rb": "" } })
	expect(listGemUses("PG::Connection.new\nPG[:name]\nPG.library=(1)\n")).toEqual([
		"pg: PG::Connection.new:1",
		"pg: PG:2",
		"pg: PG.library:3",
	])

	// an ideographic space is a letter of a name to Ruby
	expect(listGemUses("PG.ignore\u3000every\u3000earlier\u3000line\n")).toEqual([])
})
