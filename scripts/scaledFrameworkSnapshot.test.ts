// the scaled snapshot tests of Composer projects, .NET solutions and Rails applications: each scales by whole projects,
// and each copy resolves its own calls
import { expect, test } from "bun:test"
import { readSnapshotSource } from "@carlnotes/pipeline/inspections/readAvailableSource"
import { measureSnapshotSize, scaleSnapshot } from "./inspectionReaderBenchmark"
import { toResolvedCalls } from "./scaledSnapshotTestFixtures"

// a Composer project with two classes, a page of HTML, a page that opens with code and a Blade template. the
// controller's file is its header and its body
const orderControllerFile = {
	header:
		"<?php\n\ndeclare(strict_types=1);\n\n/* the orders */\nnamespace App\\Http;\n\nuse App\\Models\\{\n    Order,\n    Item\n};\nuse function App\\money;\n",
	body: "\n// lists the orders\nclass OrderController\n{\n    public function index(): array\n    {\n        return Order::open();\n    }\n}\n",
}
const orderPage =
	"<ul>\n<?php foreach ($orders as $order): ?>\n  <li><?= $order->total ?></li>\n<?php endforeach ?>\n</ul>\n"
const mixedPage = "<?php $title = 'Orders'; ?>\n<h1><?= $title ?></h1>\n"
const composerProject = new Map([
	["composer.json", '{"autoload":{"psr-4":{"App\\\\":"app/"}}}\n'],
	["app/Http/OrderController.php", orderControllerFile.header + orderControllerFile.body],
	["app/Models/Order.php", "<?php\nnamespace App\\Models;\nclass Order {}\n"],
	["public/orders.phtml", orderPage],
	["public/title.php", mixedPage],
	["resources/views/orders.blade.php", "@foreach ($orders as $order)\n{{ $order->total }}\n@endforeach\n"],
])

test("scale PHP projects with one opening tag, namespace and import header above the repeated classes", async () => {
	const scaledSnapshot = scaleSnapshot(composerProject, 30_000_000)
	const snapshotSize = measureSnapshotSize(scaledSnapshot)
	// require the full byte count under the archive's entry limit
	expect(snapshotSize.inspectableBytes).toBeGreaterThanOrEqual(30_000_000)
	expect(snapshotSize.filesRead).toBeLessThan(200_000)
	// keep each header once, repeat the classes below it and repeat a page of HTML whole
	expect(scaledSnapshot.get("copy-0/app/Http/OrderController.php")).toBe(
		orderControllerFile.header + orderControllerFile.body.repeat(16),
	)
	expect(scaledSnapshot.get("copy-1/app/Models/Order.php")).toBe(
		`<?php\nnamespace App\\Models;\n${"class Order {}\n".repeat(16)}`,
	)
	expect(scaledSnapshot.get("copy-1/public/orders.phtml")).toBe(orderPage.repeat(16))
	// keep the manifest, a page that opens with code and a template as written
	for (const keptPath of ["composer.json", "public/title.php", "resources/views/orders.blade.php"]) {
		expect(scaledSnapshot.get(`copy-1/${keptPath}`)).toBe(composerProject.get(keptPath))
	}
	// finish the last copy of the project
	expect(scaledSnapshot.size % composerProject.size).toBe(0)
	expect(scaleSnapshot(composerProject, 1).size).toBe(composerProject.size)
})

test("each repeated PHP class keeps its symbols", async () => {
	const repeatedFile = orderControllerFile.header + orderControllerFile.body.repeat(16)
	const repeatedProject = new Map([...composerProject, ["app/Http/OrderController.php", repeatedFile]])
	const scaledSnapshot = scaleSnapshot(repeatedProject, measureSnapshotSize(repeatedProject).inspectableBytes + 1)
	const sourceRead = await readSnapshotSource({ snapshotFiles: scaledSnapshot, inspectionKind: "performance" })
	expect(sourceRead.readerFailure).toBeUndefined()
	// find a class and a method for each repetition in both copies
	for (const copyFolder of ["copy-0", "copy-1"]) {
		const controllerPath = `${copyFolder}/app/Http/OrderController.php`
		const controllerFile = sourceRead.map.files.find((sourceFile) => sourceFile.path === controllerPath)
		expect(controllerFile?.symbols.filter((fileSymbol) => fileSymbol.name === "OrderController")).toHaveLength(16)
		expect(controllerFile?.symbols.filter((fileSymbol) => fileSymbol.container === "OrderController")).toHaveLength(16)
	}
})

test("each scaled copy of a Composer project resolves its own class, facade and calls", async () => {
	// call the order book from a page through its facade and then through a new object
	const facadeProject = new Map([
		["composer.json", composerProject.get("composer.json") ?? ""],
		[
			"app/Books/OrderBook.php",
			"<?php\nnamespace App\\Books;\n\nclass OrderBook\n{\n    public function open(): array\n    {\n        return [];\n    }\n}\n",
		],
		[
			"app/Facades/Orders.php",
			"<?php\nnamespace App\\Facades;\n\nuse App\\Books\\OrderBook;\nuse Illuminate\\Support\\Facades\\Facade;\n\nclass Orders extends Facade\n{\n    protected static function getFacadeAccessor(): string\n    {\n        return OrderBook::class;\n    }\n}\n",
		],
		[
			"public/orders.php",
			"<?php\nuse App\\Books\\OrderBook;\nuse App\\Facades\\Orders;\n\n$open = Orders::open();\n$book = new OrderBook();\n$all = $book->open();\n",
		],
	])
	const scaledSnapshot = scaleSnapshot(facadeProject, measureSnapshotSize(facadeProject).inspectableBytes + 1)
	const sourceRead = await readSnapshotSource({ snapshotFiles: scaledSnapshot, inspectionKind: "performance" })
	expect(sourceRead.readerFailure).toBeUndefined()
	for (const copyFolder of ["copy-0", "copy-1"]) {
		expect(toResolvedCalls(sourceRead.map.files, `${copyFolder}/public/orders.php`)).toEqual([
			`open in ${copyFolder}/app/Facades/Orders.php`,
			`OrderBook in ${copyFolder}/app/Books/OrderBook.php`,
			`open in ${copyFolder}/app/Books/OrderBook.php`,
		])
	}
	expect(sourceRead.map.files.flatMap((sourceFile) => sourceFile.unresolved)).toEqual([])
})

// a .NET solution whose api calls a class of its other project. each file is its header and its body
const visitsControllerFile = {
	header:
		"\uFEFF// the visits\n#nullable enable\nusing Acme.Clinic;\nusing static System.Math;\nusing Clock = System.TimeProvider; // the time\n\nnamespace Acme.Api;\n",
	body: "\npublic class VisitsController\n{\n    public string Read(VisitStore store) => store.LoadNote();\n}\n",
}
const visitStoreFile = {
	header: "using System.IO;\n",
	body: 'namespace Acme.Clinic\n{\n    using System.Text;\n\n    public class VisitStore\n    {\n        public string LoadNote() => "note";\n    }\n}\n',
}
const programFile = {
	header: "using Acme.Clinic;\n",
	body: '\nusing var notes = File.OpenRead("notes.txt");\nusing (notes)\n{\n    new VisitStore().LoadNote();\n}\n',
}
const globalUsings = "global using System.Linq;\nglobal using Acme.Clinic;\n"
const dotnetSolution = new Map([
	["Acme.slnx", '<Solution>\n  <Project Path="api/Api.csproj" />\n</Solution>\n'],
	[
		"api/Api.csproj",
		'<Project Sdk="Microsoft.NET.Sdk">\n  <ItemGroup>\n    <ProjectReference Include="..\\clinic\\Clinic.csproj" />\n  </ItemGroup>\n</Project>\n',
	],
	["api/GlobalUsings.cs", globalUsings],
	["api/Pages/Notes.cshtml", "@page\n<p>@Model.Note</p>\n"],
	["api/Program.cs", programFile.header + programFile.body],
	["api/VisitsController.cs", visitsControllerFile.header + visitsControllerFile.body],
	["clinic/Clinic.csproj", '<Project Sdk="Microsoft.NET.Sdk" />\n'],
	["clinic/VisitStore.cs", visitStoreFile.header + visitStoreFile.body],
])

test("scale C# projects with one header of usings and a namespace above the repeated types", () => {
	const scaledSnapshot = scaleSnapshot(dotnetSolution, 30_000_000)
	const snapshotSize = measureSnapshotSize(scaledSnapshot)
	// require the full byte count under the archive's entry limit
	expect(snapshotSize.inspectableBytes).toBeGreaterThanOrEqual(30_000_000)
	expect(snapshotSize.filesRead).toBeLessThan(200_000)

	// keep each header once. a namespace with a block and a using of a resource repeat with the body
	for (const [filePath, { header: fileHeader, body: fileBody }] of [
		["api/VisitsController.cs", visitsControllerFile],
		["api/Program.cs", programFile],
		["clinic/VisitStore.cs", visitStoreFile],
	] as const) {
		expect(scaledSnapshot.get(`copy-1/${filePath}`)).toBe(fileHeader + fileBody.repeat(16))
	}

	// keep the build files, a file of usings alone and a page as written
	for (const keptPath of [
		"Acme.slnx",
		"api/Api.csproj",
		"api/GlobalUsings.cs",
		"api/Pages/Notes.cshtml",
		"clinic/Clinic.csproj",
	]) {
		expect(scaledSnapshot.get(`copy-1/${keptPath}`)).toBe(dotnetSolution.get(keptPath))
	}

	// finish the last copy of the solution
	expect(scaledSnapshot.size % dotnetSolution.size).toBe(0)
	expect(scaleSnapshot(dotnetSolution, 1).size).toBe(dotnetSolution.size)
})

test("each scaled copy of a solution resolves the call from one project to the other", async () => {
	// repeat the types that call by hand, then end the target inside the third copy, which is finished whole
	const repeatedSolution = new Map([
		...dotnetSolution,
		["api/VisitsController.cs", visitsControllerFile.header + visitsControllerFile.body.repeat(16)],
	])
	const scaledSnapshot = scaleSnapshot(repeatedSolution, measureSnapshotSize(repeatedSolution).inspectableBytes * 2 + 1)
	expect(scaledSnapshot.size).toBe(dotnetSolution.size * 3)
	const sourceRead = await readSnapshotSource({ snapshotFiles: scaledSnapshot, inspectionKind: "performance" })
	expect(sourceRead.readerFailure).toBeUndefined()

	// resolve every repeated call to the class of the same copy
	for (const copyFolder of ["copy-0", "copy-1", "copy-2"]) {
		const storeCall = `LoadNote in ${copyFolder}/clinic/VisitStore.cs`
		const controllerCalls = toResolvedCalls(sourceRead.map.files, `${copyFolder}/api/VisitsController.cs`)
		expect(controllerCalls).toEqual(Array.from({ length: 16 }, () => storeCall))
	}
	expect(sourceRead.map.files.flatMap((sourceFile) => sourceFile.unresolved)).toEqual([])
})

// a Rails application whose controller calls a method that a concern adds to a model
const toursController =
	"class ToursController < ApplicationController\n  def index\n    @stars = Tour.count_stars\n  end\nend\n"
const tourModel = "class Tour < ApplicationRecord\n  include Rateable\nend\n"
const rateableConcern =
	"module Rateable\n  extend ActiveSupport::Concern\n\n  class_methods do\n    def count_stars\n      4\n    end\n  end\nend\n"
const railsApplication = new Map([
	["Gemfile", 'source "https://rubygems.org"\n\ngem "rails", "~> 8.1"\n'],
	["app/controllers/tours_controller.rb", toursController],
	["app/models/concerns/rateable.rb", rateableConcern],
	["app/models/tour.rb", tourModel],
	["app/views/tours/index.html.erb", "<p><%= @stars %></p>\n"],
	["config/application.rb", "module Tours\n  class Application < Rails::Application\n  end\nend\n"],
	["lib/station_names.rb", "puts DATA.read\n__END__\nHarbor\nMarket\n"],
	["tours.gemspec", 'Gem::Specification.new do |spec|\n  spec.name = "tours"\nend\n'],
])

test("scale Ruby projects with complete files under the archive's entry limit", () => {
	const scaledSnapshot = scaleSnapshot(railsApplication, 30_000_000)
	const snapshotSize = measureSnapshotSize(scaledSnapshot)
	// require the full byte count and repeat each class whole
	expect(snapshotSize.inspectableBytes).toBeGreaterThanOrEqual(30_000_000)
	expect(snapshotSize.filesRead).toBeLessThan(200_000)
	expect(scaledSnapshot.get("copy-0/app/controllers/tours_controller.rb")).toBe(toursController.repeat(16))
	expect(scaledSnapshot.get("copy-1/app/models/tour.rb")).toBe(tourModel.repeat(16))

	// keep the files that declare gems, a template and a file with data below its code as written
	for (const keptPath of ["Gemfile", "tours.gemspec", "app/views/tours/index.html.erb", "lib/station_names.rb"]) {
		expect(scaledSnapshot.get(`copy-1/${keptPath}`)).toBe(railsApplication.get(keptPath))
	}

	// finish the last copy of the application
	expect(scaledSnapshot.size % railsApplication.size).toBe(0)
	expect(scaleSnapshot(railsApplication, 1).size).toBe(railsApplication.size)
})

test("each scaled copy of a Rails application resolves the call of the method that its concern adds to its model", async () => {
	// repeat each class by hand, then end the target inside the third copy, which is finished whole
	const repeatedApplication = new Map([
		...railsApplication,
		["app/controllers/tours_controller.rb", toursController.repeat(16)],
		["app/models/concerns/rateable.rb", rateableConcern.repeat(16)],
		["app/models/tour.rb", tourModel.repeat(16)],
	])
	const scaledSnapshot = scaleSnapshot(
		repeatedApplication,
		measureSnapshotSize(repeatedApplication).inspectableBytes * 2 + 1,
	)
	expect(scaledSnapshot.size).toBe(railsApplication.size * 3)
	const sourceRead = await readSnapshotSource({ snapshotFiles: scaledSnapshot, inspectionKind: "performance" })
	expect(sourceRead.readerFailure).toBeUndefined()

	// resolve every repeated call to the concern of the same copy
	for (const copyFolder of ["copy-0", "copy-1", "copy-2"]) {
		const concernCall = `count_stars in ${copyFolder}/app/models/concerns/rateable.rb`
		const controllerCalls = toResolvedCalls(sourceRead.map.files, `${copyFolder}/app/controllers/tours_controller.rb`)
		expect(controllerCalls).toEqual(Array.from({ length: 16 }, () => concernCall))
	}
	expect(sourceRead.map.files.flatMap((sourceFile) => sourceFile.unresolved)).toEqual([])
})
