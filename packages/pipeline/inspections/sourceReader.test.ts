import { expect, test } from "bun:test"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { SOURCE_READER_RULES_VERSION, sourceReaderResult } from "@carlnotes/contracts/sourceReader"
import { INSPECTABLE_EXTENSIONS } from "./inspectionFileRules"
import {
	checkSourceReader,
	ReaderLimitError,
	SourceReaderSetupError,
	toSourceReaderResult,
	toStreamFiles,
} from "./sourceReader"
import { runSourceReader } from "./sourceReadTestFixtures"

const ordersFiles = new Map([
	["package.json", '{\n\t"name": "orders",\n\t"dependencies": { "hono": "^4.0.0" }\n}\n'],
	[
		"src/app.ts",
		'import { Hono } from "hono"\nimport { findOrders } from "./orders"\nexport const app = new Hono()\nfindOrders()\n',
	],
	["src/orders.ts", "export function findOrders() {\n\treturn eval(query)\n}\n"],
])

test("the binary's real output matches the contract", () => {
	const result = runBinary(ordersFiles, "quality")
	expect(result.files.map((file) => file.path)).toEqual(["package.json", "src/app.ts", "src/orders.ts"])
	expect(result.files[1]).toMatchObject({ references: ["src/orders.ts"], resolvedPackages: ["hono"], unresolved: [] })
	expect(result.files[1]?.calls).toEqual([{ name: "findOrders", path: "src/orders.ts", line: 4 }])
	expect(result.files[2]?.symbols).toEqual([
		{ name: "findOrders", kind: "function", line: 1, endLine: 3, exported: true },
	])

	// the facts of the packages
	expect(result.packageCallSites).toMatchObject([{ packageName: "hono", filePath: "src/app.ts", line: 3 }])
	expect(result.packageManifests).toMatchObject([
		{ path: "package.json", requires: [{ packageName: "hono", line: 3 }] },
	])
	expect(result.peakResidentBytes).toBeGreaterThan(0)
})

// a Go workspace of one module beside a Python job and a TypeScript file that ends inside an object
const freightFiles = new Map([
	["go.work", "go 1.23\n\nuse ./gateway\n"],
	["gateway/go.mod", "module example.com/freight/gateway\n\ngo 1.23\n\nrequire github.com/go-chi/chi/v5 v5.1.0\n"],
	[
		"gateway/main.go",
		'package main\n\nimport (\n\t"github.com/go-chi/chi/v5"\n\n\t"example.com/freight/gateway/store"\n)\n\nfunc main() {\n\trouter := chi.NewRouter()\n\tstore.Load(router)\n}\n',
	],
	["gateway/store/store.go", "package store\n\nfunc Load(router any) {}\n"],
	["jobs/worker.py", "def run():\n    return 1\n"],
	["src/broken.ts", "export function loadOrders() {\n\treturn eval(query)\n}\nconst unfinished = {\n"],
])

test("a mixed repository maps every language, and a file with a syntax error is still mapped and checked", () => {
	const result = runBinary(freightFiles, "security")
	const filesByPath = new Map(result.files.map((file) => [file.path, file]))
	expect(result.unreadPaths).toEqual([])

	// Go and TypeScript have symbols with ranges and resolved imports
	expect(filesByPath.get("gateway/main.go")).toMatchObject({
		language: "go",
		symbols: [{ name: "main", kind: "function", line: 9, endLine: 12 }],
		references: ["gateway/store/store.go"],
		unresolved: [],
	})
	expect(filesByPath.get("src/broken.ts")?.symbols).toMatchObject([
		{ name: "loadOrders", kind: "function", line: 1, endLine: 3 },
	])

	// Verify Python ranges and retain the broken file’s candidate.
	expect(filesByPath.get("jobs/worker.py")).toMatchObject({
		language: "python",
		symbols: [{ name: "run", line: 1, endLine: 2, kind: "function" }],
	})
	expect(result.candidates).toMatchObject([{ path: "src/broken.ts", line: 2, checkName: "dynamicCode" }])
})

test("a Go module's manifests and call sites match the contract", () => {
	const result = runBinary(freightFiles, "upgrades")
	expect(result.packageManifests).toMatchObject([
		{
			manifestKind: "goMod",
			path: "gateway/go.mod",
			modulePath: "example.com/freight/gateway",
			requires: [{ packageName: "github.com/go-chi/chi/v5", version: "v5.1.0", indirect: false, line: 5 }],
		},
		{ manifestKind: "goWork", path: "go.work" },
	])
	expect(result.packageCallSites).toMatchObject([
		{
			ecosystem: "go",
			packageName: "github.com/go-chi/chi/v5",
			filePath: "gateway/main.go",
			api: "NewRouter",
			line: 10,
		},
	])
})

// a Cargo workspace whose api crate calls the store crate through the facade of the store crate's library root
const parcelFiles = new Map([
	["Cargo.toml", '[workspace]\nmembers = ["api", "store"]\nresolver = "2"\n'],
	[
		"api/Cargo.toml",
		'[package]\nname = "api"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\naxum = "0.7"\nstore = { path = "../store" }\n',
	],
	[
		"api/src/main.rs",
		"use axum::Router;\nuse store::find_parcel;\n\nfn main() {\n    let router = Router::new();\n    find_parcel(1);\n}\n",
	],
	["store/Cargo.toml", '[package]\nname = "store"\nversion = "0.1.0"\nedition = "2021"\n'],
	["store/src/lib.rs", "pub mod parcels;\npub use parcels::find_parcel;\n"],
	[
		"store/src/parcels.rs",
		"/// Finds a parcel by its id.\npub fn find_parcel(parcel_id: u32) -> u32 {\n    parcel_id\n}\n\npub struct Parcel;\n\nimpl Parcel {\n    pub fn new() -> Self {\n        Parcel\n    }\n}\n",
	],
])

test("a Cargo workspace's imports, calls, symbols, manifests and call sites match the contract", () => {
	const readResult = runBinary(parcelFiles, "upgrades")
	const filesByPath = new Map(readResult.files.map((file) => [file.path, file]))
	expect(readResult.unreadPaths).toEqual([])

	// the api crate imports the store crate's library root and calls the function by the name that the facade exports
	expect(filesByPath.get("api/src/main.rs")).toMatchObject({
		language: "rust",
		references: ["store/src/lib.rs"],
		unresolved: [],
		resolvedPackages: ["axum", "store"],
		calls: [{ name: "find_parcel", path: "store/src/lib.rs", line: 6 }],
	})
	expect(filesByPath.get("store/src/lib.rs")?.references).toEqual(["store/src/parcels.rs"])

	// a function's range starts at its doc comment. an impl block is a symbol, and its method names the block's type
	expect(filesByPath.get("store/src/parcels.rs")?.symbols).toEqual([
		{ name: "find_parcel", kind: "function", startLine: 1, line: 2, endLine: 4, exported: true },
		{ name: "Parcel", kind: "struct", line: 6, endLine: 6, exported: true },
		{ name: "Parcel", kind: "impl", line: 8, endLine: 12, exported: false },
		{ name: "new", kind: "method", container: "Parcel", line: 9, endLine: 11, exported: true },
	])

	// every manifest names its workspace root. a package's manifest has its roots and its resolved dependency rows
	expect(readResult.packageManifests).toMatchObject([
		{ manifestKind: "cargo", path: "Cargo.toml", workspacePath: "Cargo.toml", rootPaths: [], requires: [] },
		{
			manifestKind: "cargo",
			path: "api/Cargo.toml",
			packageName: "api",
			workspacePath: "Cargo.toml",
			rootPaths: ["api/src/main.rs"],
			sourceFileCount: 1,
			hasLibrary: false,
			requires: [
				{
					dependencyKey: "axum",
					packageName: "axum",
					codeName: "axum",
					source: "cratesIo",
					requirement: "0.7",
					line: 7,
				},
				{ dependencyKey: "store", packageName: "store", codeName: "store", source: "path", line: 8 },
			],
		},
		{
			manifestKind: "cargo",
			path: "store/Cargo.toml",
			packageName: "store",
			rootPaths: ["store/src/lib.rs"],
			sourceFileCount: 2,
			hasLibrary: true,
		},
	])

	// only the crate from crates.io has a call site. the path dependency's code is in the selection
	expect(readResult.packageCallSites).toEqual([
		{
			ecosystem: "cargo",
			packageName: "axum",
			filePath: "api/src/main.rs",
			symbolName: "Router",
			line: 5,
			api: "Router::new",
			callsOnLine: 1,
		},
	])
})

test("an install script and a Go init function are read as text, and neither runs", () => {
	// the install script and the init function would each write the marker file if either ran
	const temporaryFolder = mkdtempSync(join(tmpdir(), "source-reader-install-"))
	const markerPath = join(temporaryFolder, "ran")
	const installFiles = new Map([
		["package.json", JSON.stringify({ name: "tools", scripts: { postinstall: `touch ${markerPath}` } })],
		["go.mod", "module example.com/tools\n\ngo 1.23\n"],
		["main.go", `package main\n\nimport "os"\n\nfunc init() {\n\tos.WriteFile("${markerPath}", nil, 0o644)\n}\n`],
	])
	try {
		// the result names the manifest and gives the init function's lines. both are read as text
		const result = runBinary(installFiles, "upgrades")
		expect(result.unreadPaths).toEqual([])
		expect(result.packageManifests.map((packageManifest) => packageManifest.path)).toContain("package.json")
		expect(result.files.find((file) => file.path === "main.go")?.symbols).toMatchObject([
			{ name: "init", kind: "function", line: 5, endLine: 7 },
		])
		expect(existsSync(markerPath)).toBe(false)
	} finally {
		rmSync(temporaryFolder, { recursive: true, force: true })
	}
})

test("every inspectable extension has a map entry and a language", () => {
	const files = new Map([...INSPECTABLE_EXTENSIONS].map((extension) => [`src/file.${extension}`, "value\n"]))
	const result = runBinary(files, "performance")
	expect(result.unreadPaths).toEqual([])
	expect(result.files.map((file) => file.path).sort()).toEqual([...files.keys()].sort())

	// the languages of the extensions with a grammar and of one extension that is read as lines
	const languagesByPath = new Map(result.files.map((file) => [file.path, file.language]))
	expect(languagesByPath.get("src/file.mts")).toBe("typescript")
	expect(languagesByPath.get("src/file.tsx")).toBe("tsx")
	expect(languagesByPath.get("src/file.cjs")).toBe("javascript")
	expect(languagesByPath.get("src/file.go")).toBe("go")

	// the languages that joined after Go, and one extension with no grammar
	expect(languagesByPath.get("src/file.py")).toBe("python")
	expect(languagesByPath.get("src/file.rs")).toBe("rust")
	expect(languagesByPath.get("src/file.rb")).toBe("ruby")
})

test("a batch's stream starts with every manifest of the selection", () => {
	const batchFiles = new Map([["src/orders.ts", "orders"]])
	expect([...toStreamFiles(batchFiles, ordersFiles).keys()]).toEqual(["package.json", "src/orders.ts"])

	// a batch of one Rust file receives every selected Cargo.toml, so its imports resolve as in a whole read
	const rustBatchFiles = new Map([["store/src/parcels.rs", "parcels"]])
	expect([...toStreamFiles(rustBatchFiles, parcelFiles).keys()]).toEqual([
		"Cargo.toml",
		"api/Cargo.toml",
		"store/Cargo.toml",
		"store/src/parcels.rs",
	])
})

test("an exit code names what stopped the binary", () => {
	// read the error of one exit code
	const toError = (exitCode: number): unknown => {
		try {
			return toSourceReaderResult({ exitCode, errorText: "rules version 2" }, "")
		} catch (error) {
			return error
		}
	}

	// a refused request is a setup error. a read with a setup error is never split
	expect(toError(2)).toBeInstanceOf(SourceReaderSetupError)
	expect(String(toError(2))).toContain("rules version 2")

	// a limit or a crash is a reader limit error. a read with a reader limit error can be split
	expect(toError(3)).toEqual(new ReaderLimitError("time"))
	expect(toError(4)).toEqual(new ReaderLimitError("memory"))
	expect(toError(134)).toEqual(new ReaderLimitError("crash"))
})

test("the built binary embeds the rules version of the contract", () => {
	expect(checkSourceReader).not.toThrow()
	expect(SOURCE_READER_RULES_VERSION).toBeGreaterThan(0)
})

// run the binary and check its real output against the contract
function runBinary(
	files: Map<string, string>,
	inspectionKind: "performance" | "quality" | "security" | "upgrades",
): ReturnType<typeof sourceReaderResult.parse> {
	return sourceReaderResult.parse(runSourceReader(files, inspectionKind))
}
