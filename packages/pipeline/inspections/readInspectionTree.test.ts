// Git attribute tests: nested rules and resets, folders whose rules are missing, and the limits on files and checks
import { afterAll, expect, spyOn, test } from "bun:test"
import { inspectionKinds } from "@carlnotes/contracts/enums"
import * as monitoring from "@carlnotes/server/monitoring"
import { toInspectableFiles } from "./inspectableFiles"
import { readInspectionTree } from "./readInspectionTree"

// each limit is reported. keep the reports off the test output and count them
const reportSpy = spyOn(monitoring, "reportError").mockImplementation(() => undefined)
afterAll(() => reportSpy.mockRestore())

test("apply shared skips and nested Linguist resets before measuring any kind", async () => {
	// Keep quoted production sources after applying both attribute files.
	const attributeTextsByPath = new Map([
		[".gitattributes", "*.ts linguist-generated\nexternal.js linguist-vendored\nguide.js linguist-documentation"],
		[
			"src/.gitattributes",
			'app.ts -linguist-generated\n"production code.ts" -linguist-generated\n"caf\\303\\251.ts" -linguist-generated\n"a\\pp.ts" linguist-generated',
		],
	])
	const paths = [
		...attributeTextsByPath.keys(),
		"src/app.ts",
		"src/production code.ts",
		"src/café.ts",
		"src/other.ts",
		"lib/external.js",
		"guide.js",
		"openspec/app.js",
		"benchmarks/app.js",
		"demos/main.js",
		".codex/tree/app.js",
		"docs/intro.md",
		"vendor/main.js",
		"data.tsv",
	]
	const treeEntries = await readInspectionTree(
		{
			listTree: async () => paths.map((path) => ({ path, size: 75 })),
			readFiles: async (_, __, requestedPaths) => {
				expect(requestedPaths).toEqual([...attributeTextsByPath.keys()])
				return attributeTextsByPath
			},
		},
		{ githubOwner: "test", githubName: "fixture" },
		"sha",
	)
	// Count the admitted files and each exclusion once.
	for (const inspectionKind of inspectionKinds) {
		const fileSelection = toInspectableFiles({ inspectionKind, treeEntries, modulePaths: null })
		expect(fileSelection.files.map((file) => file.path)).toEqual([
			"src/app.ts",
			"src/production code.ts",
			"src/café.ts",
		])
		expect(fileSelection.inspectableBytes).toBe(225)
		expect(fileSelection.skipCounts).toEqual({
			attributes: 3,
			specs: 1,
			evals: 1,
			examples: 1,
			editor: 1,
			docs: 1,
			generated: 1,
			data: 1,
		})
	}
})

test("read a Git attribute pattern the way Git does", async () => {
	// Git reads a brace as an ordinary character and ignores a negative pattern
	const attributeText = 'src/{app,other}.ts linguist-generated\n"!src/app.ts" linguist-generated'
	const treePaths = [".gitattributes", "src/app.ts", "src/other.ts", "src/{app,other}.ts"]
	const treeEntries = await readInspectionTree(
		{
			listTree: async () => treePaths.map((path) => ({ path, size: 10 })),
			readFiles: async () => new Map([[".gitattributes", attributeText]]),
		},
		{ githubOwner: "fixture", githubName: "attributes" },
		"abc",
	)
	// only the file with braces in its name matches a rule
	const fileSelection = toInspectableFiles({ treeEntries, inspectionKind: "performance", modulePaths: null })
	expect(fileSelection.files.map((file) => file.path)).toEqual(["src/app.ts", "src/other.ts"])
	expect(fileSelection.skipCounts).toEqual({ attributes: 1 })
})

test("report excessive attribute scopes and keep unaffected files", async () => {
	let requestCount = 0
	const repositoryReader = {
		listTree: async () => [
			...Array.from({ length: 65 }, (_, index) => ({ path: `workspace${index}/.gitattributes`, size: 10 })),
			{ path: "workspace0/generated.ts", size: 45 },
			{ path: "src/index.ts", size: 100 },
		],
		readFiles: async () => {
			requestCount++
			return new Map<string, string>()
		},
	}
	// Keep unexplored paths out of the inspected byte total.
	const treeEntries = await readInspectionTree(
		repositoryReader,
		{ githubOwner: "fixture", githubName: "attributes" },
		"abc",
	)
	const fileSelection = toInspectableFiles({ treeEntries, inspectionKind: "performance", modulePaths: null })
	expect(fileSelection.inspectableBytes).toBe(100)
	expect(fileSelection.omittedPaths).toContain("workspace0/generated.ts")
	expect(requestCount).toBe(0)
})

test("keep verified sibling folders when another folder's Git attributes are missing", async () => {
	const repositoryReader = {
		listTree: async () =>
			["a/.gitattributes", "b/.gitattributes", "a/main.ts", "a/min.ts", "b/main.ts"].map((path) => ({
				path,
				size: 10,
			})),
		readFiles: async () => new Map([["a/.gitattributes", "min.ts linguist-generated"]]),
	}
	const treeEntries = await readInspectionTree(
		repositoryReader,
		{ githubOwner: "fixture", githubName: "attributes" },
		"abc",
	)
	const fileSelection = toInspectableFiles({ treeEntries, inspectionKind: "performance", modulePaths: null })
	expect(fileSelection.files.map((file) => file.path)).toEqual(["a/main.ts"])
	expect(fileSelection.omittedPaths).toContain("b/main.ts")
})

test("a spent limit on attribute checks leaves out only the files whose rules were not checked", async () => {
	reportSpy.mockClear()
	// 2,048 rules at the root for 2,002 entries need more than the 4,000,000 checks of one read
	const attributeRules = Array.from({ length: 2048 }, (_, index) => `*.generated${index}.ts linguist-generated`)
	const sourcePaths = Array.from({ length: 2000 }, (_, index) => `src/module${index}.ts`)
	const treeEntries = await readInspectionTree(
		{
			listTree: async () =>
				[".gitattributes", "src/client.generated0.ts", ...sourcePaths].map((path) => ({ path, size: 10 })),
			readFiles: async () => new Map([[".gitattributes", attributeRules.join("\n")]]),
		},
		{ githubOwner: "fixture", githubName: "attributes" },
		"abc",
	)
	// check 1,953 entries: the rule file, the generated file and 1,951 source files. name the other 49 as omitted
	const fileSelection = toInspectableFiles({ treeEntries, inspectionKind: "performance", modulePaths: null })
	expect(fileSelection.files.map((file) => file.path)).toEqual(sourcePaths.slice(0, 1951))
	expect(fileSelection.skipCounts).toEqual({ attributes: 1 })
	expect(fileSelection.omittedPaths).toEqual(sourcePaths.slice(1951))
	expect(reportSpy).toHaveBeenCalledTimes(1)
})
