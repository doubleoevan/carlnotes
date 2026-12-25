// the scaled snapshot tests: Python projects, Cargo workspaces, Gradle builds, Composer projects and .NET solutions scale
// by whole modules, each copy of a workspace or a build resolves its own calls, and a tree of none of them scales file by
// file
import { expect, test } from "bun:test"
import { readSnapshotSource } from "@carlnotes/pipeline/inspections/readAvailableSource"
import { measureSnapshotSize, scaleSnapshot } from "./inspectionReaderBenchmark"

// a Python project with an initializer and a module that calls another
const apiSource = "from .db import load\n\ndef index():\n    return load()\n"
const pythonProject = new Map([
	["pyproject.toml", "[project]\nname='items'\n"],
	["items/__init__.py", ""],
	["items/db.py", "def load(): pass\n"],
	["items/api.py", apiSource],
])

test("scale Python projects with complete modules under the archive entry ceiling", () => {
	const scaledSnapshot = scaleSnapshot(pythonProject, 10_000_000)
	const snapshotSize = measureSnapshotSize(scaledSnapshot)
	// Require the full byte count and preserve whole Python modules.
	expect(snapshotSize.inspectableBytes).toBeGreaterThanOrEqual(10_000_000)
	expect(snapshotSize.filesRead).toBeLessThan(200000)
	expect(scaledSnapshot.get("copy-0/items/api.py")).toBe(apiSource.repeat(16))
	expect(scaledSnapshot.get("copy-1/items/__init__.py")).toBe("")
	expect(scaledSnapshot.get("copy-1/pyproject.toml")).toBe(pythonProject.get("pyproject.toml"))
})

// the manifests of a crate and of the crate that it depends on by path
const apiManifest = '[package]\nname = "api"\n\n[dependencies]\nstore = { path = "../store" }\n'
const storeManifest = '[package]\nname = "store"\n'

// a Cargo workspace with a path dependency, a facade, a mod.rs, a build script and a second binary
const handlersSource = "pub fn list() -> Vec<String> {\n    store::load()\n}\n"
const parcelsSource = "pub fn load() -> Vec<String> {\n    Vec::new()\n}\n"
const cargoWorkspace = new Map([
	["Cargo.toml", '[workspace]\nmembers = ["crates/*"]\n'],
	["crates/api/Cargo.toml", apiManifest],
	["crates/api/build.rs", "fn main() {}\n"],
	["crates/api/src/bin/sweep.rs", "fn main() {\n    store::load();\n}\n"],
	["crates/api/src/handlers.rs", handlersSource],
	["crates/api/src/main.rs", "mod handlers;\n\nfn main() {\n    handlers::list();\n}\n"],
	["crates/store/Cargo.toml", storeManifest],
	["crates/store/src/lib.rs", "mod queries;\n\npub use queries::load;\n"],
	["crates/store/src/queries/mod.rs", "mod parcels;\n\npub use parcels::load;\n"],
	["crates/store/src/queries/parcels.rs", parcelsSource],
])

test("scale Rust crates with complete modules under the archive entry ceiling", () => {
	const scaledSnapshot = scaleSnapshot(cargoWorkspace, 12_000_000)
	const snapshotSize = measureSnapshotSize(scaledSnapshot)
	// Require the full byte count and repeat the body of each module that declares no other module.
	expect(snapshotSize.inspectableBytes).toBeGreaterThanOrEqual(12_000_000)
	expect(snapshotSize.filesRead).toBeLessThan(200000)
	expect(scaledSnapshot.get("copy-0/crates/api/src/handlers.rs")).toBe(handlersSource.repeat(16))
	expect(scaledSnapshot.get("copy-1/crates/store/src/queries/parcels.rs")).toBe(parcelsSource.repeat(16))
	// Keep each manifest, crate root, binary, build script and mod.rs as written.
	const keptPaths = [...cargoWorkspace.keys()].filter((path) => !/(?:handlers|parcels)\.rs$/.test(path))
	expect(keptPaths).toHaveLength(8)
	for (const keptPath of keptPaths) {
		expect(scaledSnapshot.get(`copy-1/${keptPath}`)).toBe(cargoWorkspace.get(keptPath))
	}
	// Keep a file that declares a module in another file as written too, and repeat the module that the file declares.
	const routesSource = "pub(crate) mod parcels;\n\npub fn load() -> Vec<String> {\n    parcels::load()\n}\n"
	const scaledRoutes = scaleSnapshot(
		new Map([
			...cargoWorkspace,
			["crates/store/src/routes.rs", routesSource],
			["crates/store/src/routes/parcels.rs", parcelsSource],
		]),
		12_000_000,
	)
	expect(scaledRoutes.get("copy-0/crates/store/src/routes.rs")).toBe(routesSource)
	expect(scaledRoutes.get("copy-0/crates/store/src/routes/parcels.rs")).toBe(parcelsSource.repeat(16))
})

// list the two paths that may hold each module that a file declares: the module's file and its folder's mod.rs
function toDeclaredModulePaths(files: Map<string, string>, declaringPath: string): string[][] {
	const moduleFolder = declaringPath.slice(0, declaringPath.lastIndexOf("/"))
	const moduleDeclarations = [...(files.get(declaringPath) ?? "").matchAll(/^mod (\w+);$/gm)]
	return moduleDeclarations.map(([, moduleName]) => [
		`${moduleFolder}/${moduleName}.rs`,
		`${moduleFolder}/${moduleName}/mod.rs`,
	])
}

test("each copied crate keeps its manifest and its module tree", () => {
	const scaledSnapshot = scaleSnapshot(cargoWorkspace, 12_000_000)
	const copyCount = scaledSnapshot.size / cargoWorkspace.size
	const declaringPaths = ["crates/api/src/main.rs", "crates/store/src/lib.rs", "crates/store/src/queries/mod.rs"]
	// End the last copy at the end of its workspace even if the target falls inside a crate.
	expect(Number.isInteger(copyCount)).toBeTrue()
	expect(copyCount).toBeGreaterThan(2)
	for (const copyIndex of [0, 1, copyCount - 1]) {
		const copyFolder = `copy-${copyIndex}`
		// Resolve the path dependency and each crate's manifest inside the same copy.
		expect(scaledSnapshot.get(`${copyFolder}/crates/api/Cargo.toml`)).toContain('path = "../store"')
		expect(scaledSnapshot.has(`${copyFolder}/crates/store/Cargo.toml`)).toBeTrue()
		expect(scaledSnapshot.has(`${copyFolder}/Cargo.toml`)).toBeTrue()
		// Find the module that each crate root and mod.rs declares in the same copy, at exactly one of its two paths.
		const declaredModulePaths = declaringPaths.flatMap((declaringPath) =>
			toDeclaredModulePaths(scaledSnapshot, `${copyFolder}/${declaringPath}`),
		)
		expect(declaredModulePaths).toHaveLength(3)
		for (const modulePaths of declaredModulePaths) {
			expect(modulePaths.filter((modulePath) => scaledSnapshot.has(modulePath))).toHaveLength(1)
		}
	}

	// Finish a workspace that a tiny target would cut after its first file.
	expect([...scaleSnapshot(cargoWorkspace, 1).keys()]).toEqual(
		[...cargoWorkspace.keys()].map((path) => `copy-0/${path}`),
	)
	// Finish only the files of a crate if the tree has no workspace above it.
	const mixedTree = new Map([
		["README.md", "tools\n"],
		["tool/Cargo.toml", '[package]\nname = "tool"\n'],
		["web/index.ts", "export const page = 1\n"],
		["tool/src/main.rs", "fn main() {}\n"],
	])
	expect([...scaleSnapshot(mixedTree, 10).keys()]).toEqual([
		"copy-0/README.md",
		"copy-0/tool/Cargo.toml",
		"copy-0/tool/src/main.rs",
	])
	// Leave a last copy that holds no file of a crate as the target cut it.
	expect([...scaleSnapshot(mixedTree, 1).keys()]).toEqual(["copy-0/README.md"])
	// Finish the crate that a path dependency names too, with no workspace manifest above the two crates.
	const siblingCrates = new Map([
		["api/Cargo.toml", apiManifest],
		["api/src/main.rs", "fn main() {\n    store::load();\n}\n"],
		["docs/notes.md", "notes\n"],
		["store/Cargo.toml", storeManifest],
		["store/src/lib.rs", "pub fn load() {}\n"],
	])
	expect([...scaleSnapshot(siblingCrates, 1).keys()]).toEqual([
		"copy-0/api/Cargo.toml",
		"copy-0/api/src/main.rs",
		"copy-0/store/Cargo.toml",
		"copy-0/store/src/lib.rs",
	])
})
test.each(["vue", "svelte"])("scale complete %s trees and preserve the single setup block", (extension) => {
	const rowPath = `src/Row.${extension}`
	const body = "<section><h1>Recent books</h1><p>Borrow a book</p></section>"
	const script = "<script>const books = []</script>\n"
	const markup = extension === "vue" ? `<template>${body}</template>` : body
	const project = new Map([
		["package.json", "{}"],
		[rowPath, script + markup],
	])
	expect(scaleSnapshot(project, 1).size).toBe(2)

	// Exercise the archive limit without allocating the expanded file bytes.
	const scaled = scaleSnapshot(project, 16_000_000)
	expect(scaled.size % 2).toBe(0)
	expect(scaled.size).toBeLessThan(200_000)
	expect(scaled.get(`copy-0/${rowPath}`)).toBe(script + markup.replace(body, body.repeat(16)))
	expect(measureSnapshotSize(scaled).inspectableBytes).toBeGreaterThanOrEqual(16_000_000)
})

// list the calls that the source reader resolved in one file, each as its name and the file that the call resolves to
function toResolvedCalls(
	sourceFiles: { path: string; calls: { name: string; path: string }[] }[],
	filePath: string,
): string[] {
	const sourceFile = sourceFiles.find((file) => file.path === filePath)
	return (sourceFile?.calls ?? []).map((call) => `${call.name} in ${call.path}`)
}

test("each scaled copy resolves its own calls through its facade and its path dependency", async () => {
	// Repeat each module body 16 times. The target ends in the third copy, which is then finished whole.
	const repeatedWorkspace = new Map([
		...cargoWorkspace,
		["crates/api/src/handlers.rs", handlersSource.repeat(16)],
		["crates/store/src/queries/parcels.rs", parcelsSource.repeat(16)],
	])
	const scaledSnapshot = scaleSnapshot(
		repeatedWorkspace,
		measureSnapshotSize(repeatedWorkspace).inspectableBytes * 2 + 1,
	)
	expect(scaledSnapshot.size).toBe(30)
	// Read all three copies in one source reader run.
	const sourceRead = await readSnapshotSource({ snapshotFiles: scaledSnapshot, inspectionKind: "performance" })
	expect(sourceRead.readerFailure).toBeUndefined()
	const sourceFiles = sourceRead.map.files
	for (const copyFolder of ["copy-0", "copy-1", "copy-2"]) {
		// Resolve each repeated handler's call and the second binary's call to the store crate's facade in the same copy.
		const facadeCall = `load in ${copyFolder}/crates/store/src/lib.rs`
		const handlerCalls = toResolvedCalls(sourceFiles, `${copyFolder}/crates/api/src/handlers.rs`)
		expect(handlerCalls).toEqual(Array.from({ length: 16 }, () => facadeCall))
		expect(toResolvedCalls(sourceFiles, `${copyFolder}/crates/api/src/bin/sweep.rs`)).toEqual([facadeCall])
		// Resolve the crate root's call to the module that the crate root declares in the same copy.
		expect(toResolvedCalls(sourceFiles, `${copyFolder}/crates/api/src/main.rs`)).toEqual([
			`list in ${copyFolder}/crates/api/src/handlers.rs`,
		])
	}
	// Leave no name unresolved in any copy.
	expect(sourceFiles.flatMap((file) => file.unresolved)).toEqual([])
})

// a Gradle build whose Kotlin project calls a class of its Java project. each file is its header and its body
const orderFile = {
	header: "package com.example.api;\n\nimport java.util.List;\nimport java.util.\n        Map;\n",
	body: "\npublic class Orders {\n    public List<String> load() {\n        return List.of();\n    }\n}\n",
}
const reportFile = {
	header: '@file:JvmName("Reports")\n\npackage com.example.worker\n\nimport com.example.api.Orders\n',
	body: "\nclass Report(private val orders: Orders) {\n    fun print() {\n        orders.load()\n    }\n}\n",
}
const gradleBuild = new Map([
	["api/build.gradle.kts", 'plugins {\n    id("java-library")\n}\n'],
	["api/src/main/java/com/example/api/Orders.java", orderFile.header + orderFile.body],
	["settings.gradle.kts", 'include("api", "worker")\n'],
	["worker/build.gradle.kts", 'dependencies {\n    implementation(project(":api"))\n}\n'],
	["worker/src/main/kotlin/com/example/worker/Report.kt", reportFile.header + reportFile.body],
])

test("scale Java and Kotlin projects with one package and import header above the repeated types", () => {
	const scaledSnapshot = scaleSnapshot(gradleBuild, 30_000_000)
	const snapshotSize = measureSnapshotSize(scaledSnapshot)
	// require the full byte count under the archive's entry limit
	expect(snapshotSize.inspectableBytes).toBeGreaterThanOrEqual(30_000_000)
	expect(snapshotSize.filesRead).toBeLessThan(200_000)
	// keep each header once and repeat the types below it
	expect(scaledSnapshot.get("copy-0/api/src/main/java/com/example/api/Orders.java")).toBe(
		orderFile.header + orderFile.body.repeat(16),
	)
	expect(scaledSnapshot.get("copy-1/worker/src/main/kotlin/com/example/worker/Report.kt")).toBe(
		reportFile.header + reportFile.body.repeat(16),
	)
	// keep each build file as written and finish the last copy of the build
	for (const buildPath of ["settings.gradle.kts", "api/build.gradle.kts", "worker/build.gradle.kts"]) {
		expect(scaledSnapshot.get(`copy-1/${buildPath}`)).toBe(gradleBuild.get(buildPath))
	}
	expect(scaledSnapshot.size % gradleBuild.size).toBe(0)
	expect([...scaleSnapshot(gradleBuild, 1).keys()]).toEqual([...gradleBuild.keys()].map((path) => `copy-0/${path}`))
})

test("a header with Windows line ends stays once above the repeated types", () => {
	const toWindowsText = (fileText: string): string => fileText.replaceAll("\n", "\r\n")
	const windowsBuild = new Map([...gradleBuild].map(([path, fileText]) => [path, toWindowsText(fileText)] as const))
	const scaledSnapshot = scaleSnapshot(windowsBuild, 30_000_000)
	expect(scaledSnapshot.get("copy-0/api/src/main/java/com/example/api/Orders.java")).toBe(
		toWindowsText(orderFile.header + orderFile.body.repeat(16)),
	)
})

test.each([
	['@file:JvmName("Totals")\n', "\nfun total(): Int = 42\n"],
	['@file:Suppress(\n    "unused"\n) // generated\n', "\nfun total(): Int = 42\n"],
	[
		"package totals\n\nimport kotlin.math.max\n",
		'\nval sample = """\nimport totals.Total\n"""\nfun total(): Int = 42\n',
	],
])(
	"a header ends at its last annotation, package or import and stays once above the repeated body",
	(fileHeader, fileBody) => {
		const scaledSnapshot = scaleSnapshot(new Map([["src/main/kotlin/Totals.kt", fileHeader + fileBody]]), 30_000_000)
		expect(scaledSnapshot.get("copy-0/src/main/kotlin/Totals.kt")).toBe(fileHeader + fileBody.repeat(16))
	},
)

test("each scaled copy of a build resolves the call from its Kotlin project to its Java project", async () => {
	// repeat each body 16 times by hand, then end the target inside the third copy, which is finished whole
	const repeatedBuild = new Map([
		...gradleBuild,
		["api/src/main/java/com/example/api/Orders.java", orderFile.header + orderFile.body.repeat(16)],
		["worker/src/main/kotlin/com/example/worker/Report.kt", reportFile.header + reportFile.body.repeat(16)],
	])
	const scaledSnapshot = scaleSnapshot(repeatedBuild, measureSnapshotSize(repeatedBuild).inspectableBytes * 2 + 1)
	expect(scaledSnapshot.size).toBe(15)
	// read all three copies in one source reader run
	const sourceRead = await readSnapshotSource({ snapshotFiles: scaledSnapshot, inspectionKind: "performance" })
	expect(sourceRead.readerFailure).toBeUndefined()
	const sourceFiles = sourceRead.map.files
	for (const copyFolder of ["copy-0", "copy-1", "copy-2"]) {
		// resolve every repeated call to the class of the same copy
		const reportPath = `${copyFolder}/worker/src/main/kotlin/com/example/worker/Report.kt`
		const calledPaths =
			sourceFiles.find((sourceFile) => sourceFile.path === reportPath)?.calls.map((sourceCall) => sourceCall.path) ?? []
		expect(calledPaths.length).toBeGreaterThanOrEqual(16)
		expect([...new Set(calledPaths)]).toEqual([`${copyFolder}/api/src/main/java/com/example/api/Orders.java`])
	}
	// leave no name unresolved in any copy
	expect(sourceFiles.flatMap((file) => file.unresolved)).toEqual([])
})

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

test("a scaled read without Rust prepares the same files as before", () => {
	// Digest each path and text in order. Each expected digest was recorded before the benchmark scaled Rust.
	const digestFiles = (files: Map<string, string>): string => {
		const hasher = new Bun.CryptoHasher("sha256")
		for (const [path, text] of files) {
			hasher.update(`${path}\0${text}\0`)
		}
		return hasher.digest("hex")
	}
	// Repeat Python module bodies past the entry ceiling exactly as before.
	const scaledPython = scaleSnapshot(pythonProject, 10_000_000)
	expect(scaledPython.size).toBe(34996)
	expect(digestFiles(scaledPython)).toBe("46271b023a6666c18db9e2e88f63ac5924b2e19ad3abe60dede119b4775493ae")
	// Copy a script tree file by file and stop inside its last copy exactly as before.
	const scriptTree = new Map([
		["package.json", '{"name":"items"}\n'],
		["src/index.ts", 'import { load } from "./db"\n\nexport const items = load()\n'],
		["src/db.ts", "export function load(): string[] {\n\treturn []\n}\n"],
	])
	const scaledScript = scaleSnapshot(scriptTree, 1_000)
	expect(scaledScript.size).toBe(26)
	expect(digestFiles(scaledScript)).toBe("c3d37e8fa7ffe82ccef3f60a1a04aaea27548a828b7cf10781d03cba1275bdc3")
	// Leave a Cargo.toml with no Rust source to the same file by file copies.
	expect([...scaleSnapshot(new Map([...scriptTree, ["Cargo.toml", "[workspace]\n"]]), 1).keys()]).toEqual([
		"copy-0/package.json",
	])
})
