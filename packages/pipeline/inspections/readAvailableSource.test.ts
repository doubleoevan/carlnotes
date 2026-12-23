import { afterEach, expect, test } from "bun:test"
import { inspectionKinds } from "@carlnotes/contracts/enums"
import { readSourceBatch } from "./inspectionSourceReader"
import { readAvailableSource, readSnapshotSource } from "./readAvailableSource"
import { isResolverManifestPath, ReaderLimitError } from "./sourceReader"
import { readTestMap, restoreReaderTestSettings, useFixtureBinary } from "./sourceReadTestFixtures"

// restore the settings that a test changed
afterEach(restoreReaderTestSettings)

test("every hostile file is read or named, and the files beside it are read", async () => {
	// deep nesting, one long line, NUL characters and text that is not UTF-8 or not source
	const bracketCount = 100_000
	const manifest = `{"dependencies":${'{"a":'.repeat(bracketCount)}1${"}".repeat(bracketCount)}}`
	const hostileFiles = new Map([
		["hostile/nested.ts", `const a = ${"[".repeat(bracketCount)}${"]".repeat(bracketCount)}`],
		["hostile/unclosed.js", "{(".repeat(bracketCount)],
		["hostile/line.ts", `const text = "${"a".repeat(10_000_000)}"`],
		["hostile/nul.ts", "const a = 1\0\0\0\0const b = 2"],
		// the bytes that the snapshot decodes to replacement characters
		["hostile/invalid.ts", new TextDecoder().decode(new Uint8Array([0xc3, 0x28, 0xff, 0xfe, 0x80]))],
		["hostile/binary.ts", new TextDecoder().decode(new Uint8Array(65_536).map((_, index) => (index * 31) % 256))],
		["hostile/package.json", manifest],
	])

	for (const inspectionKind of inspectionKinds) {
		// read the hostile files beside two ordinary files as one snapshot
		const files = new Map([
			["src/a.ts", 'import { b } from "./b"\nexport const a = b'],
			...hostileFiles,
			["src/b.ts", "export const b = 1"],
		])
		const expectedPaths = [...files.keys()].sort()
		const failedPaths: string[] = []
		const sourceRead = await readAvailableSource({
			files,
			inspectionKind,
			metrics: {},
			onFailed: (paths) => failedPaths.push(...paths),
		})

		// each path is accounted for once. only a hostile file may be unread
		const readPaths = sourceRead.map.files.map((mapFile) => mapFile.path)
		expect([...readPaths, ...sourceRead.unreadPaths].sort()).toEqual(expectedPaths)
		expect(failedPaths.sort()).toEqual(sourceRead.unreadPaths)
		expect(failedPaths.every((path) => hostileFiles.has(path))).toBe(true)
		expect(sourceRead.map.files.find((mapFile) => mapFile.path === "src/a.ts")?.references).toEqual(["src/b.ts"])
	}
}, 60_000)

test("one file that stops the binary is isolated and every other file is read", async () => {
	useFixtureBinary()
	for (const failingPath of ["crash.ts", "time.ts", "memory.ts"]) {
		const files = new Map([
			["a.ts", "a"],
			["b.ts", "b"],
			[failingPath, ""],
			["c.ts", "c"],
			["d.ts", "d"],
		])

		// the failing file leaves the snapshot. the caller records the file's path
		const unreadPaths: string[] = []
		const readerMetrics: Record<string, number> = {}
		const sourceRead = await readAvailableSource({
			files,
			inspectionKind: "performance",
			metrics: readerMetrics,
			onFailed: (paths) => unreadPaths.push(...paths),
		})
		expect(unreadPaths).toEqual([failingPath])
		expect(sourceRead.unreadPaths).toEqual([failingPath])
		expect(sourceRead.map.files.map((mapFile) => mapFile.path)).toEqual(["a.ts", "b.ts", "c.ts", "d.ts"])
		expect(files.has(failingPath)).toBe(false)
		expect(readerMetrics).toMatchObject({ filesParsed: 4, filesFailedToParse: 1 })
	}

	// a selection with no readable file gives a degraded read, never an empty one
	const unreadablePaths: string[] = []
	const unreadableFiles = new Map([["crash.ts", ""]])
	const degradedRead = await readAvailableSource({
		files: unreadableFiles,
		inspectionKind: "performance",
		metrics: {},
		onFailed: (paths) => unreadablePaths.push(...paths),
	})
	expect(degradedRead.readerFailure?.message).toBe("Inspection source unavailable")
	expect(degradedRead.map.files.map((mapFile) => mapFile.path)).toEqual(["crash.ts"])
	expect(unreadablePaths).toEqual(["crash.ts"])
	expect(unreadableFiles.has("crash.ts")).toBe(true)
})

test("a Rust file beside TypeScript and Go is read as syntax, and Ruby and Swift files beside them are read as lines", async () => {
	const rubyText = 'def totals(pool, ids)\n  for id in ids\n    pool.query("select 1", id)\n  end\nend\n'
	const swiftText = "struct Rates {\n    let cents: Int\n}\n"
	const files = new Map([
		["scripts/rates.rb", rubyText],
		["ios/Rates.swift", swiftText],
		["src/a.ts", 'import { b } from "./b"\nexport const a = b'],
		["src/b.ts", "export const b = 1"],
		["go.mod", "module example.com/shop\n\ngo 1.23\n"],
		["rates/cents.go", "package rates\n\nfunc Cents() int {\n\treturn 1\n}\n"],
		["crates/rates/Cargo.toml", '[package]\nname = "rates"\nversion = "0.1.0"\n\n[dependencies]\nsqlx = "0.8"\n'],
		[
			"crates/rates/src/lib.rs",
			'pub async fn totals(pool: &sqlx::PgPool, ids: &[i32]) {\n    for id in ids {\n        sqlx::query("select 1").bind(id).fetch_one(pool).await;\n    }\n}\n',
		],
	])
	const unreadPaths: string[] = []
	const sourceRead = await readAvailableSource({
		files: new Map(files),
		inspectionKind: "performance",
		metrics: {},
		onFailed: (paths) => unreadPaths.push(...paths),
	})

	// every file has an entry, the Rust file with its language, its line count and the function that it declares
	expect(unreadPaths).toEqual([])
	expect(sourceRead.unreadPaths).toEqual([])
	expect(sourceRead.map.files.map((mapFile) => mapFile.path)).toEqual([...files.keys()].sort())
	const rustMapFile = sourceRead.map.files.find((mapFile) => mapFile.path === "crates/rates/src/lib.rs")
	expect(rustMapFile).toMatchObject({ language: "rust", lines: 6 })
	expect(rustMapFile?.symbols.map(({ name, kind }) => [name, kind])).toEqual([["totals", "function"]])

	// the Rust rule finds the sqlx query in the loop
	expect(sourceRead.candidates).toContainEqual(
		expect.objectContaining({ path: "crates/rates/src/lib.rs", line: 3, checkName: "loopQuery" }),
	)

	// a file of a language with no grammar is mapped with its language, hash, size and line count
	const toSha256 = (fileText: string): string => new Bun.CryptoHasher("sha256").update(fileText).digest("hex")
	const lineFiles = sourceRead.map.files.filter(({ language }) => language === "ruby" || language === "swift")
	expect(lineFiles.map(({ path, language, hash, bytes, lines }) => ({ path, language, hash, bytes, lines }))).toEqual([
		{ path: "ios/Rates.swift", language: "swift", hash: toSha256(swiftText), bytes: swiftText.length, lines: 4 },
		{ path: "scripts/rates.rb", language: "ruby", hash: toSha256(rubyText), bytes: rubyText.length, lines: 6 },
	])

	// a rule that reads every language finds the query in the Ruby loop
	expect(sourceRead.candidates).toContainEqual(
		expect.objectContaining({ path: "scripts/rates.rb", line: 3, checkName: "loopQuery" }),
	)
})

test("a batch resolves its imports against the whole selection", async () => {
	const files = new Map([
		["packages/api/a.ts", 'import {b} from "./b"\nimport {shared} from "@shop/shared"'],
		["packages/api/b.ts", "export const b=2"],
		["packages/shared/index.ts", "export const shared=1"],
		["packages/shared/package.json", '{"name":"@shop/shared","main":"index.ts"}'],
		["package.json", '{"workspaces":["packages/*"]}'],
	])
	const unreadPaths: string[] = []

	// refuse any batch that holds two script files. each script file is read alone
	const readBatch: Parameters<typeof readAvailableSource>[1] = async ({
		files: batchFiles,
		selectedFiles,
		...otherOptions
	}) => {
		if ([...batchFiles.keys()].filter((filePath) => filePath.endsWith(".ts")).length > 1) {
			throw new Error("Reader memory limit")
		}
		return readSourceBatch({ ...otherOptions, files: batchFiles, selectedFiles })
	}

	// compare the joined map with a complete read
	const sourceRead = await readAvailableSource(
		{ files, inspectionKind: "performance", metrics: {}, onFailed: (paths) => unreadPaths.push(...paths) },
		readBatch,
	)
	expect(sourceRead.map).toEqual(readTestMap(files))
	expect(sourceRead.map.files[1]?.references).toEqual(["packages/api/b.ts", "packages/shared/index.ts"])
	expect(unreadPaths).toEqual([])
})

test("manifests that fail every batch together stay unread, and the other files are read without them", async () => {
	const files = new Map([
		["src/a.ts", 'import { b } from "./b"'],
		["src/b.ts", "export const b = 1"],
		["package.json", "{}"],
		["tsconfig.json", "{}"],
	])
	const unreadPaths: string[] = []

	// refuse any batch that streams a manifest. a resolver that runs out of time fails the same way
	const readBatch: Parameters<typeof readAvailableSource>[1] = async (readerOptions) => {
		if ([...(readerOptions.selectedFiles ?? readerOptions.files).keys()].some(isResolverManifestPath)) {
			throw new ReaderLimitError("time")
		}
		return readSourceBatch(readerOptions)
	}

	// the manifests are named once. the import between the other files resolves
	const sourceRead = await readAvailableSource(
		{ files, inspectionKind: "quality", metrics: {}, onFailed: (paths) => unreadPaths.push(...paths) },
		readBatch,
	)
	expect(unreadPaths.sort()).toEqual(["package.json", "tsconfig.json"])
	expect(sourceRead.map.files.map((mapFile) => [mapFile.path, mapFile.references])).toEqual([
		["src/a.ts", ["src/b.ts"]],
		["src/b.ts", []],
	])
})

test("one source file beside a failing manifest is read once the manifest is set aside", async () => {
	// one source file and one manifest
	const files = new Map([
		["src/a.ts", "export const a = 1"],
		["package.json", "{}"],
	])
	const unreadPaths: string[] = []

	// refuse any batch that streams the manifest
	const readBatch: Parameters<typeof readAvailableSource>[1] = async (readerOptions) => {
		if ([...(readerOptions.selectedFiles ?? readerOptions.files).keys()].some(isResolverManifestPath)) {
			throw new ReaderLimitError("time")
		}
		return readSourceBatch(readerOptions)
	}

	// only the manifest is named. the source file is read
	const sourceRead = await readAvailableSource(
		{ files, inspectionKind: "quality", metrics: {}, onFailed: (paths) => unreadPaths.push(...paths) },
		readBatch,
	)
	expect(unreadPaths).toEqual(["package.json"])
	expect(sourceRead.map.files.map((mapFile) => mapFile.path)).toEqual(["src/a.ts"])
})

test("a Go file read alone keeps its edge to an imported package, at the folder's first file", async () => {
	const files = new Map([
		["cmd/api/main.go", 'package main\n\nimport "example.com/shop/rates"\n\nfunc main() {\n\trates.Cents()\n}\n'],
		["go.mod", "module example.com/shop\n\ngo 1.23\n"],
		["rates/cents.go", "package rates\n\nfunc Cents() int {\n\treturn 1\n}\n"],
		["rates/euros.go", "package rates\n\nfunc Euros() int {\n\treturn Cents() / 100\n}\n"],
		["rates/aaa.go", "package rates\n\nfunc Open() bool {\n\treturn true\n}\n"],
	])
	const toReferences = (repositoryMap: ReturnType<typeof readTestMap>): Record<string, string[]> =>
		Object.fromEntries(repositoryMap.files.map((mapFile) => [mapFile.path, mapFile.references]))

	// a complete read follows each name to the file that declares it
	const completeMap = readTestMap(files)
	expect(toReferences(completeMap)).toEqual({
		"cmd/api/main.go": ["rates/cents.go"],
		"go.mod": [],
		"rates/aaa.go": [],
		"rates/cents.go": [],
		"rates/euros.go": ["rates/cents.go"],
	})

	// refuse any batch that holds two Go files. each Go file is read alone
	const unreadPaths: string[] = []
	const readBatch: Parameters<typeof readAvailableSource>[1] = async (readerOptions) => {
		if ([...readerOptions.files.keys()].filter((filePath) => filePath.endsWith(".go")).length > 1) {
			throw new Error("Reader memory limit")
		}
		return readSourceBatch(readerOptions)
	}
	const sourceRead = await readAvailableSource(
		{ files, inspectionKind: "performance", metrics: {}, onFailed: (paths) => unreadPaths.push(...paths) },
		readBatch,
	)

	// the import and its call reach the package. a name of the file's own package in another batch has no edge
	expect(unreadPaths).toEqual([])
	expect(sourceRead.map.files.flatMap((mapFile) => mapFile.calls)).toEqual([
		{ name: "Cents", path: "rates/aaa.go", line: 6 },
	])
	expect(toReferences(sourceRead.map)).toEqual({
		"cmd/api/main.go": ["rates/aaa.go"],
		"go.mod": [],
		"rates/aaa.go": [],
		"rates/cents.go": [],
		"rates/euros.go": [],
	})

	// the joined map equals the complete read's map once the edges are left out
	const withoutEdges = (repositoryMap: ReturnType<typeof readTestMap>): object[] =>
		repositoryMap.files.map(({ references: _references, callers: _callers, calls: _calls, ...mapFile }) => mapFile)
	expect(withoutEdges(sourceRead.map)).toEqual(withoutEdges(completeMap))
})

test("the steps with no read plan share one read of a snapshot", async () => {
	useFixtureBinary()
	const snapshotFiles = new Map([
		["a.ts", "a"],
		["crash.ts", ""],
	])
	const snapshotRead = readSnapshotSource({ snapshotFiles, inspectionKind: "performance" })
	expect(readSnapshotSource({ snapshotFiles, inspectionKind: "performance" })).toBe(snapshotRead)

	// the snapshot itself keeps the unread file
	expect((await snapshotRead).unreadPaths).toEqual(["crash.ts"])
	expect([...snapshotFiles.keys()]).toEqual(["a.ts", "crash.ts"])

	// a snapshot with no readable file gives a degraded read that keeps the file
	const unreadableFiles = new Map([["crash.ts", ""]])
	const degradedRead = await readSnapshotSource({ snapshotFiles: unreadableFiles, inspectionKind: "performance" })
	expect(degradedRead.readerFailure).toBeDefined()
	expect(degradedRead.map.files.map((mapFile) => mapFile.path)).toEqual(["crash.ts"])
	expect([...unreadableFiles.keys()]).toEqual(["crash.ts"])
})
