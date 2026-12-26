// check which Ruby files and templates a subject reads: the files that hold its operations, the files that limit them
// and the files that draw a page or a screen
import { expect, test } from "bun:test"
import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import { hasSubjectOperation } from "./inspectionSubjectPatterns"
import { listSubjectPaths, readTestSource } from "./sourceReadTestFixtures"

test("Ruby operations keep their files in scope under the names that only Ruby gives them", () => {
	const operationsBySubject: [InspectionSubject, string][] = [
		["databaseQueries", "PG.connect(url)"],
		["databaseQueries", "class AddBikes < ActiveRecord::Migration[8.0]; end"],
		["aiCalls", "RubyLLM.configure { |settings| settings.request_timeout = 30 }"],
		["aiCalls", "OpenAI::Client.new"],
		["aiCalls", "Coach.new(client).client.messages.create(model: name, max_tokens: 100)"],
		["aiCalls", "client.messages.create(system: rules, messages: list_turns(chat), model: name)"],
		["capacityAndDeploys", "sidekiq_options retry: 3"],
		["capacityAndDeploys", 'trap("TERM") { stop }'],
		["concurrencyAndJobs", "ImportJob.perform_later(rental)"],
		["concurrencyAndJobs", "ReceiptMailer.receipt(rental).deliver_later"],
		["injection", "Object.const_get(name)"],
		["injection", "`git log #{branch}`"],
		["cryptography", "OpenSSL::Cipher.new(name)"],
		["cryptography", "has_secure_password"],
		["configuration", "client.verify_mode = OpenSSL::SSL::VERIFY_NONE"],
		["configuration", "skip_forgery_protection"],
		["inputHandling", "params.permit!"],
		["accessControl", "skip_forgery_protection"],
	]
	for (const [inspectionSubject, operationText] of operationsBySubject) {
		// add a file with no operation
		const snapshotFiles = new Map([
			["run.rb", `${operationText}\n`],
			["lib/total.rb", "def total(amounts)\n  amounts.sum\nend\n"],
		])
		const isServerSubject = inspectionSubject === "inputHandling" || inspectionSubject === "accessControl"
		expect({ operation: operationText, paths: listSubjectPaths(inspectionSubject, snapshotFiles) }).toEqual({
			operation: operationText,
			paths: isServerSubject ? ["lib/total.rb", "run.rb"] : ["run.rb"],
		})
	}
})

test("the names of Ruby widen no subject for another language, and count in a template", () => {
	for (const operationText of ["perform_async(rental)", "html_safe", "has_secure_password", "deliver_later"]) {
		for (const inspectionSubject of ["concurrencyAndJobs", "injection", "cryptography"] as const) {
			expect(hasSubjectOperation(inspectionSubject, "src/run.ts", operationText)).toBe(false)
		}
	}

	// a template that marks a text as safe, and one that only prints it
	expect(hasSubjectOperation("injection", "app/views/rentals/show.html.erb", "<%= note.body.html_safe %>")).toBe(true)
	expect(hasSubjectOperation("injection", "app/views/rentals/show.html.erb", "<%= note.body %>")).toBe(false)
})

test("the schema shows the database reader the indexes and gives no candidate", () => {
	const schemaText = `ActiveRecord::Schema[8.1].define(version: 2026_01_10_000000) do
  create_table "rentals" do |t|
    t.string "number", null: false
    t.index ["created_at"], name: "index_rentals_on_created_at"
  end
end
`
	const snapshotFiles = new Map([
		["app/models/rental.rb", "class Rental < ApplicationRecord\nend\n"],
		["app/services/rental_search.rb", 'Rental.find_by(number: "R-12")\n'],
		["db/schema.rb", schemaText],
	])
	expect(listSubjectPaths("databaseQueries", snapshotFiles)).toEqual([...snapshotFiles.keys()])
	expect(readTestSource(snapshotFiles).candidates).toEqual([])
})

test("ordinary Ruby code gives AI guardrails, Cryptography and Concurrency no file", () => {
	const snapshotFiles = new Map([
		[
			"app/models/chat.rb",
			`# asks Anthropic::Client nothing
class Chat < ApplicationRecord
  has_many :messages

  def add(note, image_params)
    messages.create(body: note, author: customer)
    note.images.create(image_params)
    total
  end
end
`,
		],
	])
	for (const inspectionSubject of ["aiCalls", "cryptography", "concurrencyAndJobs"] as const) {
		expect(listSubjectPaths(inspectionSubject, snapshotFiles)).toEqual([])
	}
})

test("a Ruby file that sets a limit joins the files of the operation that it limits", () => {
	const snapshotFiles = new Map([
		["app/services/coach.rb", "class Coach\n  def ask(text)\n    RubyLLM.chat.ask(text)\n  end\nend\n"],
		["app/support/retry_config.rb", "RETRIES = 3\n"],
		["app/workers/import_worker.rb", "class ImportWorker\n  include Sidekiq::Job\nend\n"],
		["config/puma.rb", "threads 3, 3\n"],
		["config/schedule.rb", 'every 1.day do\n  rake "rentals:close"\nend\n'],
		["config/sidekiq.yml", ":concurrency: 10\n"],
		["app/models/rental.rb", "class Rental\nend\n"],
	])
	expect(listSubjectPaths("aiCalls", snapshotFiles)).toEqual(["app/services/coach.rb", "app/support/retry_config.rb"])
	expect(listSubjectPaths("capacityAndDeploys", snapshotFiles)).toEqual([
		"app/workers/import_worker.rb",
		"config/puma.rb",
		"config/schedule.rb",
		"config/sidekiq.yml",
	])
})

test("a Rails application's templates are frontend code, with the controller that renders one", () => {
	const snapshotFiles = new Map([
		["Gemfile", 'gem "rails"\n'],
		[
			"app/controllers/rentals_controller.rb",
			"class RentalsController < ApplicationController\n  def index\n  end\nend\n",
		],
		[
			"app/controllers/exports_controller.rb",
			"class ExportsController < ApplicationController\n  def index\n    render json: []\n  end\nend\n",
		],
		["app/models/rental.rb", "class Rental < ApplicationRecord\nend\n"],
		["app/views/rentals/index.html.erb", "<h1>Rentals</h1>\n"],
		["app/views/rentals/index.json.jbuilder", "json.array! @rentals\n"],
	])
	expect(listSubjectPaths("frontendRenderingAndBundle", snapshotFiles)).toEqual([
		"app/controllers/rentals_controller.rb",
		"app/views/rentals/index.html.erb",
	])
})

test.each<[string, string]>([
	["app/views/rentals/index.html.haml", "%h1 Rentals\n"],
	["app/views/rentals/index.html+phone.erb", "<h1>Rentals</h1>\n"],
	["app/views/rentals/update.turbo_stream.erb", '<%= turbo_stream.replace "rental" %>\n'],
	["app/views/admin/rentals/_form.html.arb", "h1 'Rental'\n"],
	["views/index.slim", "h1 Rentals\n"],
	["app/javascript/controllers/price_controller.js", "export default class extends Controller {}\n"],
	["app/components/price_component.rb", "class PriceComponent < ViewComponent::Base\nend\n"],
	["app/components/price.rb", "class Components::Price < Components::Base\nend\n"],
	["app/views/pages/price.rb", "class Views::Pages::Price < Phlex::HTML\nend\n"],
	["app/admin/rentals.rb", "ActiveAdmin.register Bike do\nend\n"],
	["bin/kiosk.rb", '__END__\n<!doctype html>\n<html><script src="/app.js"></script></html>\n'],
])("a Ruby file that draws a page or a screen is frontend code: %s", (filePath, fileText) => {
	// add a class in a folder of a frontend and a model, which draw nothing
	const snapshotFiles = new Map([
		[filePath, fileText],
		["app/components/price_list.rb", "class PriceList\nend\n"],
		["app/models/rental.rb", "class Rental < ApplicationRecord\nend\n"],
	])
	expect(listSubjectPaths("frontendRenderingAndBundle", snapshotFiles)).toEqual([filePath])
})

const NEW_RAILS_FILES: [string, string][] = [
	["app/assets/stylesheets/application.css", "/* the styles of the whole app */\n"],
	["app/assets/config/manifest.js", "//= link_tree ../images\n"],
	["app/javascript/application.js", 'import "@hotwired/turbo-rails"\nimport "controllers"\n'],
	["app/javascript/controllers/application.js", "window.Stimulus = application\n"],
	["app/javascript/controllers/hello_controller.js", 'this.element.textContent = "Hello World!"\n'],
	["app/javascript/controllers/index.js", 'import { application } from "controllers/application"\n'],
	["app/views/layouts/application.html.erb", "<!DOCTYPE html>\n<html>\n<body><%= yield %></body>\n</html>\n"],
	["app/views/pwa/manifest.json.erb", '{ "name": "Rentals" }\n'],
	["app/views/pwa/service-worker.js", 'self.addEventListener("push", () => {})\n'],
	["public/404.html", "<!doctype html>\n<html><p>Not found</p></html>\n"],
	["public/406-unsupported-browser.html", "<!doctype html>\n<html><p>Too old</p></html>\n"],
]
const MAIL_AND_TEXT_FILES: [string, string][] = [
	["app/views/layouts/mailer.html.erb", "<html><body><%= yield %></body></html>\n"],
	["app/views/layouts/mailer.text.erb", "<%= yield %>\n"],
	["app/views/rental_mailer/receipt.html.erb", "<p>Thank you</p>\n"],
	["app/views/rental_mailer/receipt.text.erb", "Thank you\n"],
	["app/views/errors/not_found.html.erb", "<h1>Not found</h1>\n"],
	["app/views/rentals/index.json.jbuilder", "json.array! @rentals\n"],
	["app/views/rentals/index.csv.erb", "number,price\n"],
	["templates/default/nginx.conf.erb", "listen <%= @port %>;\n"],
]

test.each<[string, [string, string][]]>([
	["the frontend files of a new Rails project", NEW_RAILS_FILES],
	["mail templates, texts and error pages alone", MAIL_AND_TEXT_FILES],
	["a component's folder with plain classes", [["app/components/price.rb", "class Price\nend\n"]]],
])("a Ruby project with no screen has no frontend file: %s", (_name, fileEntries) => {
	expect(listSubjectPaths("frontendRenderingAndBundle", new Map(fileEntries))).toEqual([])
})

test("one screen brings in the frontend files that prove none on their own", () => {
	const snapshotFiles = new Map([...NEW_RAILS_FILES, ["app/views/rentals/index.html.erb", "<h1>Rentals</h1>\n"]])
	expect(listSubjectPaths("frontendRenderingAndBundle", snapshotFiles)).toEqual([...snapshotFiles.keys()].sort())
})

test("a Stimulus controller is no server code, and a Rails controller is", () => {
	const snapshotFiles = new Map([
		["app/controllers/rentals_controller.rb", "class RentalsController\nend\n"],
		["app/javascript/controllers/price_controller.js", "export default class extends Controller {}\n"],
	])
	expect(listSubjectPaths("accessControl", snapshotFiles)).toEqual(["app/controllers/rentals_controller.rb"])
})
