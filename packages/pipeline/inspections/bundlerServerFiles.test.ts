// the tests of the Bundler files that name a private gem server or hold its credentials
import { describe, expect, test } from "bun:test"
import { inspectionKinds } from "@carlnotes/contracts/enums"
import { PUBLIC_REPOSITORY, readTestModelFiles } from "./packageRepositoryTestFixtures"

// return a Gemfile with one line as a model of a private repository reads it
const toModelLine = (gemfileLine: string): string =>
	readTestModelFiles("quality", new Map([["Gemfile", gemfileLine]])).get("Gemfile") ?? ""

describe("a Bundler file of a private repository", () => {
	const packageCommit = "888b8809e1a74a0e4f1d5c7a7c4f0a3a1b2c3d4e"
	const snapshotFiles = new Map([
		[
			"Gemfile",
			[
				'source "https://rubygems.org"',
				'source "https://deploy:kettle@gems.acme.example/ruby"',
				'git_source(:acme) { |repository| "git@git.acme.example:#{repository}.git" }',
				'gem "rack", "~> 3.1"',
				'gem "acme-pricing", source: "https://gems.acme.example/ruby"',
				'gem "acme-billing", git: "https://#{ENV["GIT_TOKEN"]}@git.acme.example/team/billing.git", tag: "v1.2.0"',
				'gem "acme-orders", git: "https://github.com/acme-team/orders.git"',
			].join("\n"),
		],
		[
			"Gemfile.lock",
			[
				"GIT",
				"  remote: git@git.acme.example:team/billing.git",
				`  revision: ${packageCommit}`,
				"  tag: v1.2.0",
				"  specs:",
				"    acme-billing (1.2.0)",
				"",
				"GEM",
				"  remote: https://rubygems.org/",
				"  remote: https://gems.acme.example/ruby/",
				"  specs:",
				"    acme-pricing (2.1.0)",
				"    rack (3.1.8)",
			].join("\n"),
		],
		[
			"pricing/acme-pricing.gemspec",
			'Gem::Specification.new do |spec|\n  spec.metadata["allowed_push_host"] = "https://gems.acme.example"\nend',
		],
		["gemfiles/rails_8.gemfile", 'source "https://gems.acme.example/ruby"\ngem "rails", "~> 8.0"'],
		["tools/gems.rb", 'source "https://gems.acme.example/ruby"\ngem "rubocop"'],
		["tools/gems.locked", "GEM\n  remote: https://gems.acme.example/ruby/\n  specs:\n    rubocop (1.80.0)"],
		// a list that a Gemfile evaluates, the tasks of a gem, and a script that installs one
		["gemfiles/shared.rb", 'source "https://deploy:kettle@gems.acme.example/ruby" do\n  gem "acme-tea"\nend'],
		["Rakefile", 'task :publish do\n  sh "curl -F file=@acme.gem https://deploy:kettle@gems.acme.example/ruby"\nend'],
		["bin/setup.rb", 'system "gem install acme-tea --source https://gems.acme.example/ruby"'],
	])

	test.each(inspectionKinds)("reaches a %s model with its servers and credentials hidden", (inspectionKind) => {
		const modelFiles = readTestModelFiles(inspectionKind, snapshotFiles)
		const modelText = [...modelFiles.values()].join("\n")
		expect(modelText).not.toMatch(/acme\.example|deploy|kettle|\/ruby(?!gems)|team/)

		// expect the gems, the versions, the revision and the public server to stay, and every file to keep its lines
		for (const expectedText of [
			'source "https://rubygems.org"',
			'gem "acme-pricing"',
			"    acme-pricing (2.1.0)",
			`  revision: ${packageCommit}`,
			"  remote: https://rubygems.org/",
			'tag: "v1.2.0"',
		]) {
			expect(modelText).toContain(expectedText)
		}
		for (const [filePath, fileText] of snapshotFiles) {
			expect(modelFiles.get(filePath)?.split("\n")).toHaveLength(fileText.split("\n").length)
		}

		// expect one name for the gem server and one for the Git server in all files
		expect(new Set(modelText.match(/private-server-[\da-f]{8}/g)).size).toBe(2)
	})

	test.each([
		// a value that the code reads from a setting or a variable stays visible as its name
		[`source "https://#{ENV["GEM_TOKEN"]}@gems.acme.example/ruby"`, "https://#{GEM_TOKEN}@private-server-"],
		[`source "https://#{ENV['GEM_TOKEN']}@gems.acme.example/ruby"`, "https://#{GEM_TOKEN}@private-server-"],
		[
			`source "https://#{ENV.fetch("GEM_USER")}:#{ENV.fetch("GEM_PASSWORD") { nil }}@gems.acme.example"`,
			"https://#{GEM_USER}:#{GEM_PASSWORD}@private-server-",
		],
		[`source "https://#{gem_token}@gems.acme.example/ruby"`, "https://#{gem_token}@private-server-"],
		// a value in the path is hidden with the whole path
		[`source "https://gems.acme.example/#{ENV["GEM_TOKEN"]}/ruby"`, "https://private-server-"],
		// other code can hold the credential itself
		[`source "https://#{token || "kettle99"}@gems.acme.example/ruby"`, "https://#{value}@private-server-"],
		[`source "https://#{ENV["GEM_TOKEN"] || "kettle99"}@gems.acme.example"`, "https://#{GEM_TOKEN}@private-server-"],
		// an address that the code joins, and a text with a place for the credential
		[`source "https://" + "kettle99" + "@gems.acme.example/ruby"`, 'source "[redacted URL]"'],
		[`source "https://" << token << "@gems.acme.example/ruby"`, 'source "[redacted URL]"'],
		[`source "https://%s@gems.acme.example/ruby" % token`, "https://[hidden]@private-server-"],
		// a credential beside its address
		[`source "https://%s@gems.acme.example/ruby" % "kettle99"`, "https://[hidden]@private-server-"],
		[`URI::HTTPS.build(host: "gems.acme.example", userinfo: "deploy:kettle99")`, 'userinfo: "'],
		[`ENV["BUNDLE_GEMS__ACME__EXAMPLE"] = "deploy:kettle99"; source "https://gems.acme.example"`, '"] = "'],
		// a host that also serves public projects keeps its name
		[`source "https://rubygems.pkg.github.com/acme-team"`, 'source "https://rubygems.pkg.github.com/path-'],
		[`source "https://gem.coop/@acme"`, 'source "https://gem.coop/path-'],
	])("hides the private names and the credentials of the line %s", (gemfileLine, expectedText) => {
		const modelLine = toModelLine(gemfileLine)
		expect(modelLine).toContain(expectedText)
		expect(modelLine).not.toMatch(/acme|kettle/)
	})

	test("keeps its servers in a public repository, and hides the credentials alone", () => {
		const publicFiles = readTestModelFiles("quality", snapshotFiles, PUBLIC_REPOSITORY)
		expect(publicFiles.get("Gemfile.lock")).toBe(snapshotFiles.get("Gemfile.lock") ?? "")
		expect(publicFiles.get("Gemfile")).toContain('source "https://[hidden]@gems.acme.example/ruby"')
		expect(publicFiles.get("Gemfile")).toContain('"https://#{GIT_TOKEN}@git.acme.example/team/billing.git"')
	})

	test("leaves code that only builds an address with a value of its own readable", () => {
		const gemfileLine = 'git_source(:github) { |repository| "https://github.com/#{repository}.git" }'
		const publicFiles = readTestModelFiles("quality", new Map([["Gemfile", gemfileLine]]), PUBLIC_REPOSITORY)
		expect(publicFiles.get("Gemfile")).toBe(gemfileLine)
		expect(toModelLine('gem "rack", github: "rack/rack", branch: "main"')).toContain('github: "rack/rack"')
		expect(toModelLine('source "https://gem.coop"')).toBe('source "https://gem.coop"')
	})
})
