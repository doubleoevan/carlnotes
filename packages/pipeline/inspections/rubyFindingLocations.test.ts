// check where a finding in Ruby can point: at a call, a worker, a release instruction or a template's code, and never at
// a declaration, a comment or a word of Ruby's syntax alone
import { describe, expect, test } from "bun:test"
import { MODULE_SYMBOL_NAME } from "@carlnotes/contracts/inspectionFindings"
import { readTestSource } from "./sourceReadTestFixtures"
import { type InspectionFindingVerification, verifyInspectionFinding } from "./verifyInspectionFinding"
import { REPORT } from "./verifyInspectionFindingTestFixtures"

// a report whose finding needs control evidence, so its focus has to be a call, a registration or a release instruction
const ROLLOUT_REPORT = {
	...REPORT,
	subject: "capacityAndDeploys",
	findingType: "deployInterruptsLongWork",
	controlCheckExplanation: "Every release cuts the active job short.",
}

describe("a finding about a Ruby worker", () => {
	const releasePath = "ci/publish.yml"
	const snapshotFiles = new Map([
		["Gemfile", 'source "https://rubygems.org"\n\ngem "rails"\ngem "sidekiq"\n'],
		["app/jobs/application_job.rb", "class ApplicationJob < ActiveJob::Base\nend\n"],
		[
			"app/jobs/receipt_job.rb",
			"class ReceiptJob < ApplicationJob\n  def perform(rental)\n    ReceiptMailer.with(rental:).deliver_now\n  end\nend\n",
		],
		[
			"app/workers/refund_worker.rb",
			"class RefundWorker\n  include Sidekiq::Job\n\n  def perform(rental_id)\n    Refund.create!(rental_id:)\n  end\nend\n",
		],
		[releasePath, "steps:\n  - run: kubectl rollout restart deployment/jobs\n"],
	])
	const sourceRead = readTestSource(snapshotFiles)

	test.each([
		{ workerPath: "app/jobs/receipt_job.rb", symbolName: "ReceiptJob", focusLine: 1, endLine: 5 },
		{ workerPath: "app/workers/refund_worker.rb", symbolName: "RefundWorker", focusLine: 2, endLine: 7 },
	])(
		"moves the history of $symbolName to the release that restarts it",
		({ workerPath, symbolName, focusLine, endLine }) => {
			// keep the worker in a pass that did not read the file too, because the line itself says that it registers one
			for (const sourceCandidates of [sourceRead.candidates, []]) {
				const findingVerification = verifyInspectionFinding({
					inspectionKind: "performance",
					report: {
						...ROLLOUT_REPORT,
						filePath: releasePath,
						symbolName: MODULE_SYMBOL_NAME,
						startLine: 1,
						endLine: 2,
						focusLine: 2,
						supportingSites: [{ filePath: workerPath, symbolName, startLine: 1, endLine, focusLine }],
					},
					snapshotFiles,
					mapFilesByPath: new Map(sourceRead.map.files.map((mapFile) => [mapFile.path, mapFile])),
					sourceCandidates,
				})
				expect(findingVerification).toMatchObject({
					status: "verified",
					inspectionFinding: { rolloutWorkerSites: [{ path: workerPath, line: focusLine, symbolName }] },
				})
			}
		},
	)
})

// verify a report at the top level of a file whose second line is the given one
function verifyFocusLine(filePath: string, lineText: string): InspectionFindingVerification["status"] {
	return verifyInspectionFinding({
		inspectionKind: "performance",
		report: { ...ROLLOUT_REPORT, filePath, symbolName: MODULE_SYMBOL_NAME, startLine: 1, endLine: 2, focusLine: 2 },
		snapshotFiles: new Map([[filePath, `\n${lineText}\n`]]),
	}).status
}

test.each([
	// calls, with their comments and beside words of a block
	"@rentals = Rental.where(paid: true)",
	"rentals.each do |rental| # every rental of the day",
	"end.map(&:total)",
	"rescue Timeout::Error => error",
	"private_class_method :build",
	'puts "#{rental.total} # paid"',
	// declarations with code of their body, classes with a parent class and calls in the body of a class
	"def total = lines.sum(&:cents)",
	"def total(lines) = lines.sum(&:cents)",
	"def total; lines.sum(&:cents); end",
	"class ReceiptJob < ApplicationJob",
	"class RefundError < StandardError; end",
	"include Sidekiq::Job",
	"queue_as :default",
	"has_many :rentals",
])("a finding can point at the Ruby line %s", (lineText) => {
	expect(verifyFocusLine("app/models/shop.rb", lineText)).toBe("verified")
})

test.each([
	// declarations with no code of their body
	"def index",
	"def index; end",
	"def rent(bike, at: Time.now(), options: {}) # books the bike",
	"def self.for(shop:, &block)",
	"def initialize(",
	"def paid?",
	"def total=(cents)",
	"def [](index)",
	"def <=>(other)",
	"def rent bike, hours",
	"private def total(lines)",
	"module Billing",
	"class Admin::ReportsController",
	"class Money; end",
	"class << self",
	"attr_reader :total, :shop",
	'require "json"',
	'require_relative("../boot")',
	// words, delimiters and comments
	"private",
	"else",
	"begin",
	"end",
	"end)",
	"})",
	"},",
	"# Rental.all",
	"=begin",
	"__END__",
	"",
])("no finding can point at the Ruby line %s", (lineText) => {
	expect(verifyFocusLine("app/models/shop.rb", lineText)).toBe("refused")
})

test.each([
	["show.html.erb", "<%= rental.customer.name %>", "verified"],
	["show.html.erb", "<li><%- rentals.each do |rental| -%></li>", "verified"],
	["show.html.erb", "<h1>Rentals</h1>", "verified"],
	["show.html.erb", "<% end %>", "refused"],
	["show.html.erb", "</li><% else %>", "refused"],
	["show.html.erb", '<img src="/bikes/large.jpg"><% end %>', "verified"],
	["show.html.erb", "<%# rental.customer.name %>", "refused"],
	["show.html.erb", "-%>", "refused"],
	["show.html.haml", "= rental.customer.name", "verified"],
	["show.html.haml", "%p= rental.customer.name", "verified"],
	["show.html.haml", "-# rental.customer.name", "refused"],
	["show.html.haml", "- else", "refused"],
	["show.html.slim", "== render rentals", "verified"],
	["show.html.slim", "/ rental.customer.name", "refused"],
])("a finding in the template %s at the line %s is %s", (fileName, lineText, expectedStatus) => {
	expect(verifyFocusLine(`app/views/rentals/${fileName}`, lineText)).toBe(expectedStatus as "verified" | "refused")
})

test("a line made to be slow is checked in a moment", () => {
	const slowLines = ["def ", "def a(", "private def a(b, ", '"', "end ; ", "<% ", "<%= ", "- "].map((lineStart) =>
		lineStart.repeat(200_000),
	)
	const startedAt = performance.now()
	for (const slowLine of [...slowLines, `def a${" ".repeat(200_000)}=`]) {
		verifyFocusLine("app/models/shop.rb", slowLine)
		verifyFocusLine("app/views/rentals/show.html.erb", slowLine)
	}
	expect(performance.now() - startedAt).toBeLessThan(2_000)
})

test("a citation past the end of a Ruby file needs a word of its line that is no syntax", () => {
	const rubyLines = ["module Billing", "  rentals.each do |rental|", "    @total += rental.cents", "  end", "end"]
	const verifyModuleReport = (focusLine: number, mechanismText: string): InspectionFindingVerification["status"] =>
		verifyInspectionFinding({
			inspectionKind: "performance",
			report: {
				...REPORT,
				filePath: "lib/billing.rb",
				symbolName: MODULE_SYMBOL_NAME,
				startLine: 1,
				endLine: 40,
				focusLine,
				mechanism: mechanismText,
			},
			snapshotFiles: new Map([["lib/billing.rb", `${rubyLines.join("\n")}\n`]]),
		}).status

	// refuse an explanation that shares only a word of Ruby's syntax with the line
	expect(verifyModuleReport(1, "This module runs a slow query.")).toBe("refused")
	expect(verifyModuleReport(2, "The pages do a slow query.")).toBe("refused")
	expect(verifyModuleReport(4, "The query runs at the end.")).toBe("refused")
	expect(verifyModuleReport(3, "Each rental runs a query.")).toBe("verified")
})
