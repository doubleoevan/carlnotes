import { expect, test } from "bun:test"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { SOURCE_READER_RULES_VERSION } from "@carlnotes/contracts/sourceReader"
import { INSPECTABLE_EXTENSIONS } from "./inspectionFileRules"
import {
	checkSourceReader,
	ReaderLimitError,
	SourceReaderSetupError,
	toSourceReaderResult,
	toStreamFiles,
} from "./sourceReader"
import { runSourceReader } from "./sourceReadTestFixtures"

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
		const result = runSourceReader(installFiles, "upgrades")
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
	const result = runSourceReader(files, "performance")
	expect(result.unreadPaths).toEqual([])
	expect(result.files.map((file) => file.path).sort()).toEqual([...files.keys()].sort())

	// the languages of the extensions with a grammar
	const languagesByPath = new Map(result.files.map((file) => [file.path, file.language]))
	expect(languagesByPath.get("src/file.mts")).toBe("typescript")
	expect(languagesByPath.get("src/file.tsx")).toBe("tsx")
	expect(languagesByPath.get("src/file.cjs")).toBe("javascript")
	expect(languagesByPath.get("src/file.go")).toBe("go")

	// the languages that joined after Go. a Kotlin script is Kotlin too
	expect(languagesByPath.get("src/file.py")).toBe("python")
	expect(languagesByPath.get("src/file.rs")).toBe("rust")
	expect(languagesByPath.get("src/file.java")).toBe("java")
	expect(languagesByPath.get("src/file.kt")).toBe("kotlin")
	expect(languagesByPath.get("src/file.kts")).toBe("kotlin")
	expect(languagesByPath.get("src/file.rb")).toBe("ruby")

	// one extension with no grammar
	expect(languagesByPath.get("src/file.swift")).toBe("swift")
})

test("a batch's stream starts with every manifest of the selection", () => {
	const batchFiles = new Map([["src/orders.ts", "orders"]])
	const ordersFiles = new Map([["package.json", "{}"], ["src/app.ts", "app"], ...batchFiles])
	expect([...toStreamFiles(batchFiles, ordersFiles).keys()]).toEqual(["package.json", "src/orders.ts"])

	// a batch of one Rust file receives every selected Cargo.toml, so its imports resolve as in a whole read
	const rustBatchFiles = new Map([["store/src/parcels.rs", "parcels"]])
	const cargoPaths = ["Cargo.toml", "api/Cargo.toml", "store/Cargo.toml"]
	const cargoFiles = cargoPaths.map((cargoPath): [string, string] => [cargoPath, "[package]"])
	const parcelFiles = new Map([...cargoFiles, ["api/src/main.rs", "main"], ...rustBatchFiles])
	expect([...toStreamFiles(rustBatchFiles, parcelFiles).keys()]).toEqual([...cargoPaths, "store/src/parcels.rs"])
})

test("a batch's stream holds the files that Composer loads for every request", () => {
	const composerText = JSON.stringify({ autoload: { "psr-4": { "App\\": "app/" }, files: ["app/helpers.php"] } })
	const pageText = "<?php\nmoney(1);\nformat_date('today');\n"
	const shopFiles = new Map([
		["app/page.php", pageText],
		["app/helpers.php", "<?php\nfunction money($cents) {}\n"],
		["composer.json", composerText],
		["lib/dates.php", "<?php\nfunction format_date($date) {}\n"],
	])
	const batchFiles = new Map([["app/page.php", pageText]])
	expect([...toStreamFiles(batchFiles, shopFiles).keys()]).toEqual(["composer.json", "app/helpers.php", "app/page.php"])
})

test("an exit code names what stopped the binary", () => {
	// read the error of one exit code
	const toError = (exitCode: number | null): unknown => {
		try {
			return toSourceReaderResult({ exitCode, errorText: "rules version 2" }, "")
		} catch (error) {
			return error
		}
	}

	// Stop on a missing binary or refused request before attempting smaller batches.
	expect(toError(null)).toBeInstanceOf(SourceReaderSetupError)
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
