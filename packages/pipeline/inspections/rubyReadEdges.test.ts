// what an incremental read follows between Ruby files: the constants that Rails loads by their paths, mixins,
// delegations, routes, templates and calls. the source reader maps every file of these tests
import { expect, test } from "bun:test"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import {
	findStoredFile,
	listPathsSelectedForChange,
	listPerformancePathsOfChange,
	listSelectedPaths,
	selectFilesOfKind,
} from "./sourceReadTestFixtures"

// a Rails application with the Ruby files of a test. a large file keeps a change small beside the snapshot
function toApplicationFiles(rubyTextsByPath: Record<string, string>): Map<string, string> {
	return new Map([
		["Gemfile", 'source "https://rubygems.org"\n\ngem "rails", "~> 8.1"\n'],
		["config/application.rb", "module Shop\n  class Application < Rails::Application\n  end\nend\n"],
		["scripts/catalog.ts", `export const catalog = "${"x".repeat(100_000)}"\n`],
		...Object.entries(rubyTextsByPath).map(([filePath, rubyText]) => [filePath, `${rubyText}\n`] as const),
	])
}

// a service, the controller that uses it with no require, the controller's route, and a class that no file uses
const TOTALS_PATH = "app/services/rental_totals.rb"
const CONTROLLER_PATH = "app/controllers/rentals_controller.rb"
const ROUTES_PATH = "config/routes.rb"
const RENTAL_FILES = {
	[TOTALS_PATH]:
		"class RentalTotals\n  def initialize(rental) = @rental = rental\n\n  def total\n    @rental.cents\n  end\nend",
	[CONTROLLER_PATH]:
		"class RentalsController < ApplicationController\n  def show\n    render json: RentalTotals.new(Rental.new).total\n  end\nend",
	[ROUTES_PATH]: "Rails.application.routes.draw do\n  resources :rentals, only: :show\nend",
	"app/services/price_list.rb": "class PriceList\nend",
}

test("a changed class brings in its caller and the route of its caller", () => {
	const snapshotFiles = toApplicationFiles(RENTAL_FILES)
	expect(listPathsSelectedForChange(snapshotFiles, TOTALS_PATH)).toEqual([CONTROLLER_PATH, TOTALS_PATH, ROUTES_PATH])
})

test("a changed class brings in each file that names its constant with no require", () => {
	const snapshotFiles = toApplicationFiles({
		"app/services/billing/invoice_totals.rb":
			"module Billing\n  class InvoiceTotals\n    LIMIT = 50\n\n    def self.for(rental) = rental.cents\n  end\nend",
		"app/jobs/invoice_job.rb":
			"class InvoiceJob < ApplicationJob\n  def perform(rental)\n    Billing::InvoiceTotals.for(rental)\n  end\nend",
		"app/services/billing/report.rb":
			"module Billing\n  class Report\n    def limit = InvoiceTotals::LIMIT\n  end\nend",
		"app/models/invoice.rb":
			'class Invoice < ApplicationRecord\n  has_one :totals, class_name: "Billing::InvoiceTotals"\nend',
		"app/services/billing/tax.rb": "module Billing\n  class Tax\n  end\nend",
	})
	expect(listPathsSelectedForChange(snapshotFiles, "app/services/billing/invoice_totals.rb")).toEqual([
		"app/jobs/invoice_job.rb",
		"app/models/invoice.rb",
		"app/services/billing/invoice_totals.rb",
		"app/services/billing/report.rb",
	])
})

// a concern, the model that includes it and a job that calls its method on the model
const CONCERN_FILES = {
	"app/models/concerns/payable.rb":
		"module Payable\n  extend ActiveSupport::Concern\n\n  def mark_paid\n    update!(paid: true)\n  end\nend",
	"app/models/rental.rb": "class Rental < ApplicationRecord\n  include Payable\nend",
	"app/jobs/invoice_job.rb":
		"class InvoiceJob < ApplicationJob\n  def perform(rental_id)\n    Rental.find(rental_id).mark_paid\n  end\nend",
}

test("a changed concern brings in its model and a file that calls the concern's method on the model", () => {
	expect(listPathsSelectedForChange(toApplicationFiles(CONCERN_FILES), "app/models/concerns/payable.rb")).toEqual([
		"app/jobs/invoice_job.rb",
		"app/models/concerns/payable.rb",
		"app/models/rental.rb",
	])
})

// a customer, a rental that passes a call on to its customer, and a mailer that calls it on the rental
const MAILER_PATH = "app/mailers/receipt_mailer.rb"
const toDelegationFiles = (rentalLines: string): Map<string, string> =>
	toApplicationFiles({
		"app/models/customer.rb": 'class Customer < ApplicationRecord\n  def email = "#{name}@acme.example"\nend',
		"app/models/rental.rb": `class Rental < ApplicationRecord\n${rentalLines}\nend`,
		[MAILER_PATH]:
			"class ReceiptMailer < ApplicationMailer\n  def receipt\n    rental = Rental.find(params[:id])\n    mail(to: rental.email, from: rental.email)\n  end\nend",
	})

test.each([
	["delegate", "  belongs_to :customer\n  delegate :email, to: :customer"],
	[
		"Forwardable",
		"  extend Forwardable\n  belongs_to :customer\n  def_delegator :customer, :email\n  def_delegators :customer, :name",
	],
])("a changed class behind %s brings in the file that passes the call on and its caller", (_name, rentalLines) => {
	const snapshotFiles = toDelegationFiles(rentalLines)
	expect(listPathsSelectedForChange(snapshotFiles, "app/models/customer.rb")).toEqual([
		MAILER_PATH,
		"app/models/customer.rb",
		"app/models/rental.rb",
	])

	// expect the baseline to store the two calls through the delegation once, as a name and a path
	expect(findStoredFile(snapshotFiles, MAILER_PATH)?.calls).toEqual([{ name: "email", path: "app/models/rental.rb" }])
})

test("a changed class behind another name for it brings in the file with that name and the caller", () => {
	const snapshotFiles = toApplicationFiles({
		[TOTALS_PATH]: "class RentalTotals\n  def self.for(rental) = rental.cents\nend",
		"app/services/legacy_totals.rb": "LegacyTotals = RentalTotals",
		"lib/tasks/totals.rake": "task(totals: :environment) { puts LegacyTotals.for(Rental.first) }",
	})
	expect(listPathsSelectedForChange(snapshotFiles, TOTALS_PATH)).toEqual([
		"app/services/legacy_totals.rb",
		TOTALS_PATH,
		"lib/tasks/totals.rake",
	])
})

test("a deleted or renamed class brings in the unchanged files that used it at the last read", () => {
	const previousFiles = toApplicationFiles(RENTAL_FILES)

	// give the class another name in its file
	const renamedClassText = previousFiles.get(TOTALS_PATH)?.replace("class RentalTotals", "class RentalSums") ?? ""
	const filesAfterClassRename = new Map(previousFiles).set(TOTALS_PATH, renamedClassText)
	expect(listSelectedPaths({ previousFiles, currentFiles: filesAfterClassRename })).toEqual([
		CONTROLLER_PATH,
		TOTALS_PATH,
		ROUTES_PATH,
	])

	// delete the file, or move it with the class
	const filesAfterDeletion = new Map(previousFiles)
	filesAfterDeletion.delete(TOTALS_PATH)
	expect(listSelectedPaths({ previousFiles, currentFiles: filesAfterDeletion })).toEqual([CONTROLLER_PATH, ROUTES_PATH])
	const filesAfterMove = new Map(filesAfterDeletion).set("app/services/rental_sums.rb", renamedClassText)
	expect(listSelectedPaths({ previousFiles, currentFiles: filesAfterMove })).toEqual([
		CONTROLLER_PATH,
		"app/services/rental_sums.rb",
		ROUTES_PATH,
	])
})

test("a changed controller brings in the template that its action renders by its name", () => {
	const templatePath = "app/views/rentals/index.html.erb"
	const snapshotFiles = toApplicationFiles({
		[CONTROLLER_PATH]:
			"class RentalsController < ApplicationController\n  def index\n    @rentals = Rental.limit(50)\n  end\nend",
		[templatePath]: "<% @rentals.each do |rental| %>\n  <li><%= rental.cents %></li>\n<% end %>",
		"app/views/customers/index.html.erb": "<h1>Customers</h1>",
	})
	expect(listPathsSelectedForChange(snapshotFiles, CONTROLLER_PATH)).toEqual([CONTROLLER_PATH, templatePath])
})

test("a changed class with method_missing brings in no file that calls a method it answers", () => {
	const settingsPath = "app/services/shop_settings.rb"
	const snapshotFiles = toApplicationFiles({
		[settingsPath]:
			"class ShopSettings\n  def method_missing(name) = store[name]\n  def respond_to_missing?(*) = true\nend",
		"app/services/checkout.rb": "class Checkout\n  def call(settings) = settings.opening_hours\nend",
	})
	expect(listPathsSelectedForChange(snapshotFiles, settingsPath)).toEqual([settingsPath])
})

test("a Performance read leaves out a spec that calls a changed class, and a Quality read selects the spec", () => {
	const specPath = "spec/services/rental_totals_spec.rb"
	const snapshotFiles = toApplicationFiles({
		...RENTAL_FILES,
		[specPath]:
			"RSpec.describe RentalTotals do\n  it { expect(RentalTotals.new(Rental.new(cents: 5)).total).to eq(5) }\nend",
	})

	// read the files that each kind selects from the tree
	const listPathsOfKind = (inspectionKind: InspectionKind): string[] =>
		listPathsSelectedForChange(selectFilesOfKind(snapshotFiles, inspectionKind), TOTALS_PATH)
	expect(listPathsOfKind("performance")).toEqual([CONTROLLER_PATH, TOTALS_PATH, ROUTES_PATH])
	expect(listPathsOfKind("quality")).toEqual([CONTROLLER_PATH, TOTALS_PATH, ROUTES_PATH, specPath])
})

test("the baseline keeps the references of direct calls and of a concern's method and stores no call of them", () => {
	const storedController = findStoredFile(toApplicationFiles(RENTAL_FILES), CONTROLLER_PATH)
	expect(storedController?.references).toEqual([TOTALS_PATH])
	expect(storedController?.calls).toEqual([])

	// expect the references to the concern and to the model that includes it
	const storedJob = findStoredFile(toApplicationFiles(CONCERN_FILES), "app/jobs/invoice_job.rb")
	expect(storedJob?.references).toEqual(["app/models/concerns/payable.rb", "app/models/rental.rb"])
	expect(storedJob?.calls).toEqual([])
})

// a routes file with a constraint and two controllers that each put a job of their own on a queue. the route of a third
// controller is in another file
const MAILS_PATH = "app/controllers/mails_controller.rb"
const MAIL_JOB_PATH = "app/jobs/send_mails_job.rb"
const STOCKS_PATH = "app/controllers/stocks_controller.rb"
const STOCK_JOB_PATH = "app/jobs/count_stock_job.rb"
const AUDITS_PATH = "app/controllers/audits_controller.rb"
const AUDIT_JOB_PATH = "app/jobs/audit_job.rb"

// the files of the routes and what they ask before a route
const CONSTRAINT_PATH = "app/constraints/owner_constraint.rb"
const ADMIN_ROUTES_PATH = "config/routes/admin.rb"
const ROUTE_LIST_FILES = toApplicationFiles({
	[ROUTES_PATH]:
		"Rails.application.routes.draw do\n  draw :admin\n  constraints(OwnerConstraint) do\n    resources :mails, :stocks, only: :create\n  end\nend",
	[ADMIN_ROUTES_PATH]: "resources :audits, only: :create",
	[CONSTRAINT_PATH]: "class OwnerConstraint\n  def self.matches?(request) = request.session[:owner]\nend",
	[MAILS_PATH]: toControllerText("MailsController", "SendMailsJob"),
	[MAIL_JOB_PATH]: toJobText("SendMailsJob"),
	[STOCKS_PATH]: toControllerText("StocksController", "CountStockJob"),
	[STOCK_JOB_PATH]: toJobText("CountStockJob"),
	[AUDITS_PATH]: toControllerText("AuditsController", "AuditJob"),
	[AUDIT_JOB_PATH]: toJobText("AuditJob"),
})

function toControllerText(className: string, jobName: string): string {
	return `class ${className} < ApplicationController\n  def create = ${jobName}.perform_later\nend`
}

function toJobText(className: string): string {
	return `class ${className} < ApplicationJob\n  def perform = Rental.count\nend`
}

test("a Performance read of a changed controller adds no job of another controller in the routes", () => {
	const listPathsOfChange = (changedPath: string): string[] =>
		listPerformancePathsOfChange(ROUTE_LIST_FILES, changedPath)
	expect(listPathsOfChange(MAILS_PATH)).toEqual([CONSTRAINT_PATH, MAILS_PATH, MAIL_JOB_PATH, ROUTES_PATH])
	expect(listPathsOfChange(AUDITS_PATH)).toEqual(
		[AUDITS_PATH, AUDIT_JOB_PATH, CONSTRAINT_PATH, ROUTES_PATH, ADMIN_ROUTES_PATH].sort(),
	)

	// expect both jobs behind the routes that ask the constraint
	const constrainedPaths = [CONSTRAINT_PATH, MAILS_PATH, STOCKS_PATH, STOCK_JOB_PATH, MAIL_JOB_PATH, ROUTES_PATH]
	expect(listPathsOfChange(CONSTRAINT_PATH)).toEqual(constrainedPaths)
	expect(listPathsOfChange(ROUTES_PATH)).toEqual(constrainedPaths)
})
