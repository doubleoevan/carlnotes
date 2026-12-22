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
	expect(languagesByPath.get("src/file.py")).toBe("python")
	expect(languagesByPath.get("src/file.rb")).toBe("ruby")
})

test("a batch's stream starts with every manifest of the selection", () => {
	const batchFiles = new Map([["src/orders.ts", "orders"]])
	expect([...toStreamFiles(batchFiles, ordersFiles).keys()]).toEqual(["package.json", "src/orders.ts"])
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
