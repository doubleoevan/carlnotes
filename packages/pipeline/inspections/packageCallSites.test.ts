import { expect, test } from "bun:test"
import { packageChangeCandidates } from "./packageChangeCandidates"
import { files, npmLockRow, source } from "./packageChangeTestFixtures"
import { readDependencies } from "./packageDependencies"
import { KETTLE_CALL, toCargoManifest } from "./rustPackageTestFixtures"
import { readTestDependencies, readTestSource, runSourceReader } from "./sourceReadTestFixtures"

test("the resolved binding survives aliases and literal CommonJS imports but never follows a local shadow", () => {
	// the same spelling in a block, catch, destructuring or computed member cannot identify the imported API
	const project = new Map([...files, npmLockRow])
	project.set(
		"src/export.ts",
		[
			'import {page as list, type Type} from "pages"',
			"const show = list",
			"show()",
			"{ const show = () => 1; show() }",
			"function other({ list }) { list() }",
			"try {} catch (list) { list() }",
			'const {page: view} = require("pages")',
			"view()",
			'const pages = require("pages")',
			"pages.page?.()",
			"pages[page]()",
			'function local(require) { const wrong = require("pages"); wrong.page() }',
			"Type()",
		].join("\n"),
	)
	expect(
		readTestDependencies(project).dependencies[0]?.packageCallSites.map((s) => [s.symbolName, s.api, s.line]),
	).toEqual([
		["show", "page", 3],
		["view", "page", 8],
		["pages", "page", 10],
	])
})

test("one unread file prevents a workspace-wide replacement without dropping verified calls", () => {
	// The unread file may rely on options a built-in cannot replace.
	const projectFiles = new Map([
		["package.json", JSON.stringify({ engines: { node: ">=22" }, dependencies: { "node-fetch": "1.0.0" } })],
		["first.ts", 'import fetch from "node-fetch"\nfetch(url)'],
	])
	// read dependencies and inspect the detected call
	const read = readDependencies(projectFiles, {
		...readTestSource(projectFiles, "upgrades"),
		unreadPaths: ["other.ts"],
	})
	const found = read.dependencies[0]
	expect(read.incomplete).toBe(true)
	expect(found?.packageCallSites).toHaveLength(1)
	// check that incomplete coverage rules out replacements
	if (!found) {
		throw new Error("Missing dependency")
	}
	expect(packageChangeCandidates(found, source).some((row) => row.packageChangeKinds.includes("Replacements"))).toBe(
		false,
	)
})

test("a statement with a syntax error leaves only the packages it names incomplete", () => {
	// the grammar reads the rest of the file past a syntax error
	for (const [brokenStatement, isIncomplete] of [
		["const x = {", false],
		["request(url, {agent: ]", true],
	] as const) {
		const projectFiles = new Map([
			["package.json", JSON.stringify({ engines: { node: ">=22" }, dependencies: { "node-fetch": "1.0.0" } })],
			["first.ts", `import request from "node-fetch"\nrequest(url)\n${brokenStatement}`],
		])
		const read = readTestDependencies(projectFiles)
		expect(read.incomplete).toBe(false)
		expect(read.dependencies[0]?.packageCallSites.length).toBeGreaterThan(0)
		expect(read.dependencies[0]?.isPackageCallCoverageIncomplete ?? false).toBe(isIncomplete)
	}
})

test("bare and scoped subpaths resolve the declared package and preserve export evidence", () => {
	// A renamed default import still refers to the package's subpath.
	const read = readTestDependencies(
		new Map([
			[
				"package.json",
				JSON.stringify({ engines: { node: ">=20" }, dependencies: { lodash: "1.0.0", "@org/lib": "1.0.0" } }),
			],
			["app.ts", 'import wait from "lodash/debounce"\nimport {page as next} from "@org/lib/client"\nwait()\nnext()'],
		]),
	)
	expect(read.dependencies[0]?.packageCallSites[0]).toMatchObject({
		api: "debounce",
		subpath: "debounce",
		symbolName: "wait",
	})
	expect(read.dependencies[1]?.packageCallSites[0]).toMatchObject({
		api: "page",
		subpath: "client",
		symbolName: "next",
	})
})

test("a fetch response must stay within the standard API", () => {
	// Returning the raw response could expose library extensions to the caller.
	for (const [expression, expected] of [
		["response.text()", true],
		["response.buffer()", false],
		["response", false],
	] as const) {
		const project = new Map([
			["package.json", JSON.stringify({ engines: { node: ">=22" }, dependencies: { "node-fetch": "2.7.0" } })],
			[
				"read.ts",
				'import get from "node-fetch"\nasync function read(url:string){const response = await get(url); return ' +
					expression +
					"}",
			],
		])
		const [found] = readTestDependencies(project).dependencies
		expect(found?.packageCallSites).toHaveLength(1)
		expect(!!found?.packageCallSites[0]?.simpleFetch).toBe(expected)
	}
})

test("an untracked library load or escaping reference prevents a built-in replacement across source files", () => {
	// The known call stays available for other release evidence.
	for (const use of [
		'require("node-fetch")(url, {agent})',
		'import request from "node-fetch"\npassToClient(request)',
		'const library = await import("node-fetch")',
		"const library = await import(`node-fetch`)",
		"const library = require(`node-fetch`)",
	]) {
		const project = new Map([
			["package.json", JSON.stringify({ engines: { node: ">=22" }, dependencies: { "node-fetch": "1.0.0" } })],
			["read.ts", 'import get from "node-fetch"\nget(url)'],
			["other.ts", use],
		])
		// check the detected package and coverage
		const [found] = readTestDependencies(project).dependencies
		expect(found?.packageCallSites).toHaveLength(1)
		expect(found?.isPackageCallCoverageIncomplete).toBe(true)
		// check that untracked fetch use rules out package changes
		if (found) {
			expect(packageChangeCandidates(found, source)).toEqual([])
		}
	}
})

test("a JavaScript view can use JSX and a dependency call in one expression", () => {
	const project = new Map([
		["package.json", JSON.stringify({ dependencies: { pages: "1.0.0" }, engines: { node: ">=22" } })],
		["src/view.js", 'import {page} from "pages"\nexport const View = () => <div>{page()}</div>'],
	])
	const result = readTestDependencies(project)
	expect(result.incomplete).toBe(false)
	expect(result.dependencies[0]?.packageCallSites[0]?.api).toBe("page")
})

test("a child import or a re-export prevents an unverified built-in fetch replacement", () => {
	for (const [childScript, callCount, isCoverageIncomplete] of [
		['import request = require("node-fetch"); request(url, {agent})', 1, true],
		['import request from "node-fetch"; request(', 1, true],
		['export * from "node-fetch"', 1, true],
		['export {default as request} from "node-fetch"', 1, true],
		['const get = require("node-fetch"); get(url, {agent})', 2, false],
	] as const) {
		// the child's package.json declares no package, so the child's calls belong to the root's package
		const project = new Map([
			["package.json", JSON.stringify({ engines: { node: ">=22" }, dependencies: { "node-fetch": "2.7.0" } })],
			["read.ts", 'import get from "node-fetch"\nget(url)'],
			["child/package.json", "{}"],
			["child/api.ts", childScript],
		])
		const [fetchDependency] = readTestDependencies(project).dependencies
		expect(fetchDependency?.packageCallSites).toHaveLength(callCount)
		expect(fetchDependency?.isPackageCallCoverageIncomplete ?? false).toBe(isCoverageIncomplete)
		// expect no replacement, because a call passes an option of the library or a use is unknown
		if (fetchDependency) {
			expect(packageChangeCandidates(fetchDependency, source)).toEqual([])
		}
	}
})

test("a library Request object cannot establish native fetch compatibility", () => {
	const project = new Map([
		["package.json", JSON.stringify({ engines: { node: ">=22" }, dependencies: { "node-fetch": "2.7.0" } })],
		["usage.js", 'import get,{Request} from "node-fetch"\nget(new Request(url,{agent}))'],
	])
	const [found] = readTestDependencies(project).dependencies
	expect(found?.packageCallSites.map((site) => site.api)).toEqual(["get", "Request"])
	expect(found?.packageCallSites.some((site) => site.simpleFetch)).toBe(false)
})

test("aliases inside functions can refer to a later require declaration", () => {
	const project = new Map([...files, npmLockRow])
	project.set("src/export.ts", 'function run() { const local = pages; local.page() }\nconst pages = require("pages")')
	expect(readTestDependencies(project).dependencies[0]?.packageCallSites[0]?.api).toBe("page")
})

test("a retry in a library-specific catch block needs a manual compatibility check", () => {
	const project = new Map([
		["package.json", JSON.stringify({ engines: { node: ">=22" }, dependencies: { "node-fetch": "2.7.0" } })],
		[
			"read.ts",
			'import get from "node-fetch"\ntry { await get(url) } catch (e) { if (e.code === "ENOTFOUND") await get(url) }',
		],
	])
	const [found] = readTestDependencies(project).dependencies
	expect(found?.packageCallSites).toHaveLength(2)
	expect(found?.packageCallSites.some((site) => site.simpleFetch)).toBe(false)
})

test("a write through a namespace alias hides only the replaced method", () => {
	const project = new Map(files)
	project.set("yarn.lock", 'pages@^1.0.0:\n  version "1.0.0"\n')
	project.set(
		"src/export.ts",
		'const pages = require("pages"); const alias = pages; alias.page = local; pages.page(); pages.read()',
	)
	expect(readTestDependencies(project).dependencies[0]?.packageCallSites.map((site) => site.api)).toEqual(["read"])
})

test("a bad workspace and unreadable source name their paths without losing valid dependencies", () => {
	const project = new Map([
		["broken/package.json", "{"],
		[
			"app/package.json",
			JSON.stringify({ engines: { node: ">=20" }, dependencies: { pages: "1.0.0", unresolved: "^1.0.0" } }),
		],
	])
	const result = readDependencies(project, {
		...readTestSource(project, "upgrades"),
		unreadPaths: ["app/invalid.ts"],
	})
	expect(result.dependencies.map((row) => row.packageName)).toEqual(["pages"])
	expect(result.packageCoverageGaps.map((row) => [row.filePath, row.packageName])).toEqual([
		["broken/package.json", undefined],
		["app/package.json", "unresolved"],
		["app/invalid.ts", undefined],
	])
})

test("an unread Rust file leaves the crates of its own Cargo package incomplete and no other package's", () => {
	// two Cargo packages and an npm package depend on one name, and a Rust file of the worker could not be read
	const project = new Map([
		["package.json", JSON.stringify({ engines: { node: ">=22" }, dependencies: { "node-fetch": "1.0.0" } })],
		["api/Cargo.toml", toCargoManifest("api", "[dependencies]", 'kettle = "=1.2.3"')],
		["api/src/main.rs", KETTLE_CALL],
		["worker/Cargo.toml", toCargoManifest("worker", "[dependencies]", 'kettle = "=1.2.3"')],
		["worker/src/main.rs", "fn main() {}\n"],
	])
	const { dependencies, packageCoverageGaps } = readDependencies(project, {
		...readTestSource(project, "upgrades"),
		unreadPaths: ["worker/src/jobs.rs"],
	})
	expect(packageCoverageGaps).toEqual([
		{ filePath: "worker/src/jobs.rs", packageCoverageReason: "Couldn’t parse this file to check package usage." },
	])

	// the api's call joins the api's row alone, and only the worker's row is incomplete
	const findWorkspaceDependency = (workspaceFolder: string): (typeof dependencies)[number] | undefined =>
		dependencies.find((dependency) => dependency.workspace === workspaceFolder)
	expect(findWorkspaceDependency("api")).toMatchObject({
		ecosystem: "cargo",
		packageCallSites: [{ filePath: "api/src/main.rs", line: 2 }],
	})
	expect(findWorkspaceDependency("api")?.isPackageCallCoverageIncomplete).toBeFalsy()
	expect(findWorkspaceDependency("worker")).toMatchObject({
		packageCallSites: [],
		isPackageCallCoverageIncomplete: true,
	})

	// a Rust file cannot load the npm package, so the fetch installation in a parent folder stays complete
	expect(findWorkspaceDependency(".")).toMatchObject({ packageName: "node-fetch" })
	expect(findWorkspaceDependency(".")?.isPackageCallCoverageIncomplete).toBeFalsy()
})

test("repeated Rust calls of one crate arrive as one call site for each use, in the file's order", () => {
	// ten lines each call two functions of the crate. the binary groups the repeated calls and the result restores them
	const callLines = Array.from({ length: 10 }, () => "    kettle::boil(); kettle::pour();")
	const project = new Map([
		["Cargo.toml", toCargoManifest("api", "[dependencies]", 'kettle = "=1.2.3"')],
		["src/main.rs", ["fn main() {", ...callLines, "}", ""].join("\n")],
	])
	const { packageCallSites } = runSourceReader(project, "upgrades")
	expect(packageCallSites.map(({ api, line }) => `${line} ${api}`)).toEqual(
		callLines.flatMap((_callLine, lineIndex) => [`${lineIndex + 2} boil`, `${lineIndex + 2} pour`]),
	)
	expect(packageCallSites.some((packageCallSite) => packageCallSite.additionalLines)).toBe(false)
})
