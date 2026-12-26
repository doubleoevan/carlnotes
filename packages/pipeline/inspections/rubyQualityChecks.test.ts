// check the Quality leads of Ruby files: length, nesting, many types in one file, module boundaries and copies, and no
// claim that a Ruby file, class, method or gem is unused
import { expect, test } from "bun:test"
import { toComparedText } from "./inspectionClonePairs"
import { findTestClones, listCopiesOf, listSubjectPaths, listTestQualityLeads } from "./sourceReadTestFixtures"

// blocks inside each other that no method holds
const NESTED_BLOCKS = `${"scope :shop do\n".repeat(6)}get "/songs"\n${"end\n".repeat(6)}`

test("a long method and a deeply nested method are Structure leads, with the do blocks in them", async () => {
	const snapshotFiles = new Map([
		[
			"app/services/rental_export.rb",
			[
				"class RentalExport",
				"  def write(rentals)",
				...Array.from({ length: 80 }, (_, rowIndex) => `    write_row(rentals[${rowIndex}])`),
				"  end",
				"end",
			].join("\n"),
		],
		[
			"app/services/rental_totals.rb",
			`class RentalTotals
  def total(rentals)
    rentals.each do |rental|
      if rental.paid?
        rental.lines.each do |line|
          while line.next?
            add(line)
          end
        end
      end
    end
  end

  def names(rentals)
    rentals.map { |rental| rental.lines.map { |line| line.parts.map { |part| part.names.map { |name| name.to_s } } } }
  end
end
`,
		],
	])
	const qualityLeads = await listTestQualityLeads(snapshotFiles)
	expect(qualityLeads.filter((qualityLeadText) => qualityLeadText.startsWith("functionStructure"))).toEqual([
		"functionStructure app/services/rental_export.rb:2 MethodDefinition",
		"functionStructure app/services/rental_totals.rb:6 WhileStatement",
	])
})

test("the blocks of routes, a rake file and a spec are no Structure leads", async () => {
	const snapshotFiles = new Map([
		["config/routes.rb", `Rails.application.routes.draw do\n${NESTED_BLOCKS}end\n`],
		["lib/tasks/rentals.rake", `namespace :rentals do\n${NESTED_BLOCKS}end\n`],
		["spec/models/rental_spec.rb", `RSpec.describe Rental do\n${NESTED_BLOCKS}end\n`],
	])
	expect(await listTestQualityLeads(snapshotFiles)).toEqual([])
})

test("a long file and a file with three types are Structure leads, and one class with many methods is none", async () => {
	const methodLines = Array.from({ length: 9 }, (_, methodIndex) => `  def step_${methodIndex}\n    1\n  end`).join(
		"\n",
	)
	const snapshotFiles = new Map([
		[
			"app/models/billing.rb",
			`module Acme
  module Billing
    class Invoice
      def total
      end
    end
    class Refund
      def total
      end
    end
    module Rounding
      def round_up
      end
    end
  end
end
`,
		],
		["app/models/rental.rb", `class Rental\n${methodLines}\nend\n`],
		// errors with no body, a class inside a class and a class with one line
		[
			"app/models/rates.rb",
			`class Rates
  class RateError < StandardError; end
  class MissingRate < RateError
  end
  class Row
    def total
    end
  end
end
class OldRate < StandardError; end
class NewRate < StandardError
end
`,
		],
		["lib/rows.rb", `def rows\nend\n${"\n".repeat(400)}`],
		// a Gemfile with one line for each gem
		["Gemfile", Array.from({ length: 500 }, (_, gemIndex) => `gem "gem_${gemIndex}"`).join("\n")],
	])
	expect(await listTestQualityLeads(snapshotFiles)).toEqual([
		"fileStructure app/models/billing.rb:1 17 lines, 3 public declarations",
		"fileStructure lib/rows.rb:1 403 lines, 0 public declarations",
	])
})

test("two models that name each other are no import cycle", async () => {
	const snapshotFiles = new Map([
		["Gemfile", 'gem "rails"\n'],
		["app/models/rental.rb", "class Rental < ApplicationRecord\n  belongs_to :customer\nend\n"],
		["app/models/customer.rb", "class Customer < ApplicationRecord\n  has_many :rentals\nend\n"],
		// a cycle between two scripts stays a lead
		["web/a.ts", 'import { b } from "./b"\nexport const a = () => b()\n'],
		["web/b.ts", 'import { a } from "./a"\nexport const b = () => a()\n'],
	])
	expect(await listTestQualityLeads(snapshotFiles)).toEqual([expect.stringContaining("possibleImportCycle web/b.ts:1")])
})

test("no Ruby file, class, method or gem is called unused, and scripts keep their leads", async () => {
	const snapshotFiles = new Map([
		["Gemfile", 'gem "rails"\ngem "unused_gem"\n'],
		// an action, a policy, a helper, a concern, a task and a migration that no file names
		["config/routes.rb", "Rails.application.routes.draw do\n  resources :rentals\nend\n"],
		[
			"app/controllers/rentals_controller.rb",
			"class RentalsController < ApplicationController\n  def index\n  end\nend\n",
		],
		["app/policies/rental_policy.rb", "class RentalPolicy\n  def index?\n    true\n  end\nend\n"],
		["app/helpers/rentals_helper.rb", "module RentalsHelper\n  def rental_price\n  end\nend\n"],
		["app/models/concerns/archivable.rb", "module Archivable\n  def archive\n  end\nend\n"],
		["lib/tasks/rentals.rake", "task :archive do\nend\n"],
		[
			"db/migrate/20260301090000_add_bikes.rb",
			"class AddBikes < ActiveRecord::Migration[8.0]\n  def change\n  end\nend\n",
		],
		// a require of a changing path loads Ruby, so the scripts beside it stay traceable
		["lib/loader.rb", "def load_all(paths)\n  paths.each { |path| require(path) }\nend\n"],
		["src/main.ts", 'import { toCents } from "./rates"\nconsole.log(toCents(1))\n'],
		[
			"src/rates.ts",
			"export const toCents = (euros: number) => euros * 100\nexport const toEuros = (cents: number) => cents / 100\n",
		],
		["src/legacy.ts", "export const legacyRate = 1\n"],
	])
	expect(await listTestQualityLeads(snapshotFiles)).toEqual([
		"noStaticCallers src/legacy.ts:1 No static path from a known entry. Verify dynamic consumers.",
		"unusedExport src/rates.ts:2 toEuros",
	])

	// without main.ts the scripts have no known entry, so no script is called unused. a file of the Rails app does not
	// count as an entry
	snapshotFiles.delete("src/main.ts")
	expect(await listTestQualityLeads(snapshotFiles)).toEqual([])
})

test("a class of another engine breaks a module rule", async () => {
	const snapshotFiles = new Map([
		["AGENTS.md", "- `engines/fleet` must not import `engines/billing`\n"],
		["Gemfile", 'gem "rails"\n'],
		["engines/fleet/fleet.gemspec", 'Gem::Specification.new do |spec|\n  spec.name = "fleet"\nend\n'],
		["engines/billing/billing.gemspec", 'Gem::Specification.new do |spec|\n  spec.name = "billing"\nend\n'],
		[
			"engines/fleet/app/models/fleet/bike.rb",
			"module Fleet\n  class Bike\n    def invoice\n      Billing::Invoice.new\n    end\n  end\nend\n",
		],
		["engines/billing/app/models/billing/invoice.rb", "module Billing\n  class Invoice\n  end\nend\n"],
	])
	expect(await listTestQualityLeads(snapshotFiles)).toEqual([
		"moduleBoundary engines/fleet/app/models/fleet/bike.rb:1 AGENTS.md:1",
	])
})

test("equal require lines are no copy, and an equal block below them is one", async () => {
	// 18 lines with more than 50 words and signs
	const fileNames = ["address", "bike", "contract", "customer", "invoice", "price", "rental", "repair", "store"]
	const requireLines = fileNames
		.map((fileName) => `require "json/${fileName}"\nrequire_relative '${fileName}'`)
		.join("\n")
	const toClassText = (className: string, methodText = ""): string =>
		`# frozen_string_literal: true\n\n${requireLines}\n\nclass ${className}\n${methodText}end\n`
	const snapshotFiles = new Map([
		["app/services/payouts.rb", toClassText("Payouts")],
		["app/services/refunds.rb", toClassText("Refunds")],
	])
	expect(findTestClones(snapshotFiles)).toEqual({ pairs: [], complete: true })
	expect(await listCopiesOf("app/services/payouts.rb", snapshotFiles)).toEqual(["app/services/payouts.rb"])

	// expect the lines of the block in the pair, in the whole search and in the search of an incremental read
	const methodText = `  def total(rentals)
    total = 0
    rentals.each do |rental|
      total += rental.price * rental.days
      total -= rental.discount
      total += rental.deposit
      total += rental.insurance * rental.days
      total -= rental.credit
    end
    total
  end
`
	snapshotFiles.set("app/services/payouts.rb", toClassText("Payouts", methodText))
	snapshotFiles.set("app/services/refunds.rb", toClassText("Refunds", methodText))
	const { pairs: clonePairs } = findTestClones(snapshotFiles)
	expect(clonePairs).toEqual([
		{
			left: { path: "app/services/payouts.rb", line: 23, endLine: 34 },
			right: { path: "app/services/refunds.rb", line: 23, endLine: 34 },
		},
	])
	expect(await listCopiesOf("app/services/payouts.rb", snapshotFiles)).toEqual([
		"app/services/payouts.rb",
		"app/services/refunds.rb",
	])
})

test.each([
	`require ${" ".repeat(200_000)}`,
	`${" ".repeat(200_000)}require`,
	`require ("${"a".repeat(200_000)}`,
	`${"require 'a' ".repeat(15_000)}(`,
	`require "a"${" ;".repeat(100_000)}x`,
])("a crafted run of require lines is read in linear time", (craftedText) => {
	// 200 KB of each crafted run, which a nested search would read in quadratic time
	const startedAt = performance.now()
	toComparedText(`x\n${craftedText}`)
	expect(performance.now() - startedAt).toBeLessThan(500)
})

test("Agent readiness reads the guides of a Rails application with its Gemfile and its Rakefile", () => {
	const guidePaths = ["AGENTS.md", "Gemfile", "README.md", "Rakefile", "engines/fleet/fleet.gemspec"]
	const snapshotFiles = new Map([
		...guidePaths.map((guidePath): [string, string] => [guidePath, "# Set up with bin/setup\n"]),
		["app/models/rental.rb", "class Rental < ApplicationRecord\nend\n"],
		["config/puma.rb", "threads 3, 3\n"],
	])
	expect(listSubjectPaths("agentReadiness", snapshotFiles)).toEqual(guidePaths)
})
