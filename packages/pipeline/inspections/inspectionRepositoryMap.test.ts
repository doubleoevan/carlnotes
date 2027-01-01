import { expect, test } from "bun:test"
import type { SourceReaderFile } from "@carlnotes/contracts/sourceReader"
import { packReadEvidence, unpackReadEvidence } from "@carlnotes/db/schema/columns"
import { toSourceReaderFile } from "./inspectionMapTestFixtures"
import {
	compareInspectionMaps,
	inspectionDirectory,
	inspectionMapPage,
	limitInspectionMap,
	readModuleIndex,
	toInspectionMap,
	toStoredInspectionMap,
} from "./inspectionRepositoryMap"
import { readTestMap } from "./sourceReadTestFixtures"

// a helper behind two re-export files, a class member behind them, and a file that calls its own import directly
const REEXPORT_FILES = new Map([
	["store/orders.ts", "export function findOrders() { return 1 }\nexport class Orders { static find() { return 2 } }"],
	["store/index.ts", 'export * from "./orders"'],
	["db.ts", 'export { findOrders, Orders } from "./store"'],
	[
		"service.ts",
		[
			'import { findOrders, Orders } from "./db"',
			'import * as db from "./db"',
			'import { findOrders as findStoredOrders } from "./store/orders"',
			"export function list() { return findOrders() + db.findOrders() + Orders.find() + findStoredOrders() }",
		].join("\n"),
	],
])

test("the stored map keeps each call through re-exports once, without its line", () => {
	const storedMap = toStoredInspectionMap(readTestMap(REEXPORT_FILES))
	const serviceFile = storedMap.files.find((mapFile) => mapFile.path === "service.ts")

	// the named and the namespace call are one call. the call to the declaring file is dropped
	expect(serviceFile?.calls).toEqual([
		{ name: "findOrders", path: "db.ts" },
		{ name: "find", path: "db.ts" },
	])
	// every other entry stays as the source reader wrote it
	expect(serviceFile?.references).toEqual(["db.ts", "store/orders.ts"])
	expect(storedMap.files.every((mapFile) => mapFile.path === "service.ts" || mapFile.calls?.length === 0)).toBe(true)
})

test("a Go map stores no call, because each call names the file that declares it", () => {
	const goMap = readTestMap(
		new Map([
			["go.mod", "module example.com/shop\n\ngo 1.22"],
			["store/orders.go", "package store\n\nfunc FindOrders() int { return 1 }\n\nfunc helper() int { return 2 }"],
			["store/cache.go", "package store\n\nfunc Cached() int { return helper() }"],
			[
				"api/handler.go",
				'package api\n\nimport "example.com/shop/store"\n\nfunc Handle() int { return store.FindOrders() }',
			],
		]),
	)
	// the live map has both calls and the stored map has neither
	expect(goMap.files.flatMap((mapFile) => mapFile.calls)).toHaveLength(2)
	expect(toStoredInspectionMap(goMap).files.flatMap((mapFile) => mapFile.calls ?? [])).toEqual([])
})

test("repeated and direct calls in Rust: the stored map keeps one call for each name and facade, and no direct call", () => {
	// the parcels file declares two functions and a type. the library root and the store's prelude each have a pub use
	// of them, and the depot's prelude has none
	const handlersPath = "crates/api/src/handlers.rs"
	const depotPreludePath = "crates/depot/src/prelude.rs"
	const libraryRootPath = "crates/store/src/lib.rs"
	const parcelsPath = "crates/store/src/parcels.rs"
	const storePreludePath = "crates/store/src/prelude.rs"
	const parcelsSymbols: SourceReaderFile["symbols"] = [
		{ name: "fetch_parcel", kind: "function", line: 1, endLine: 3, exported: true },
		{ name: "list_parcels", kind: "function", line: 4, endLine: 6, exported: true },
		{ name: "Parcel", kind: "struct", line: 7, endLine: 9, exported: true },
		{ name: "Parcel", kind: "impl", line: 10, endLine: 14, exported: false },
		{ name: "new", kind: "method", container: "Parcel", line: 11, endLine: 13, exported: true },
	]

	// the handlers file calls fetch_parcel twice through the library root and once through the parcels file, and
	// Parcel::new twice. under the glob of both preludes it calls list_parcels and render_label, which no file exports
	const handlersCalls = [
		{ name: "fetch_parcel", path: libraryRootPath, line: 8 },
		{ name: "fetch_parcel", path: libraryRootPath, line: 9 },
		{ name: "fetch_parcel", path: parcelsPath, line: 10 },
		{ name: "Parcel", path: libraryRootPath, line: 11 },
		{ name: "Parcel", path: libraryRootPath, line: 12 },
		{ name: "list_parcels", path: storePreludePath, line: 13 },
		{ name: "list_parcels", path: depotPreludePath, line: 13 },
		{ name: "render_label", path: storePreludePath, line: 14 },
		{ name: "render_label", path: depotPreludePath, line: 14 },
	]
	const handlersReferences = [depotPreludePath, libraryRootPath, parcelsPath, storePreludePath]
	const rustMap = toInspectionMap([
		toSourceReaderFile(handlersPath, { references: handlersReferences, calls: handlersCalls }),
		toSourceReaderFile(depotPreludePath, {}),
		toSourceReaderFile(libraryRootPath, { references: [parcelsPath, storePreludePath] }),
		toSourceReaderFile(parcelsPath, { symbols: parcelsSymbols }),
		toSourceReaderFile(storePreludePath, { references: [parcelsPath] }),
	])

	// one call stays for each name and facade, without a line. the direct call and render_label are dropped
	const storedMap = toStoredInspectionMap(rustMap)
	const storedHandlersFile = storedMap.files.find((mapFile) => mapFile.path === handlersPath)
	expect(storedHandlersFile?.calls).toEqual([
		{ name: "fetch_parcel", path: libraryRootPath },
		{ name: "Parcel", path: libraryRootPath },
		{ name: "list_parcels", path: storePreludePath },
		{ name: "list_parcels", path: depotPreludePath },
	])

	// the import edges stay as the source reader wrote them, no other file stores a call, and the map version stays 2
	expect(storedHandlersFile?.references).toEqual(handlersReferences)
	expect(storedMap.files.flatMap((mapFile) => mapFile.calls ?? [])).toHaveLength(4)
	expect(storedMap.version).toBe(2)
})

test("the stored calls survive packing the read evidence", () => {
	const readEvidence = { commitSha: "c", map: toStoredInspectionMap(readTestMap(REEXPORT_FILES)) }
	expect(unpackReadEvidence(packReadEvidence(readEvidence))).toEqual(readEvidence)
})

test.each<{ change: string; edits: Record<string, string | undefined>; affectedPaths: string[] }>([
	{ change: "a readme at the root", edits: { "README.md": "# Order service" }, affectedPaths: [] },
	{
		change: "a caller",
		edits: { "ui/route.ts": 'import {listOrders} from "../lib/orders"\nlistOrders()' },
		affectedPaths: ["app/main.ts", "lib/orders.ts"],
	},
	{ change: "a deleted caller", edits: { "ui/route.ts": undefined }, affectedPaths: ["app/main.ts", "lib/orders.ts"] },
	{ change: "a file two imports away", edits: { "app/main.ts": "export {}" }, affectedPaths: ["ui/route.ts"] },
	{
		change: "a new file that an import now finds",
		edits: { "app/totals.ts": "export const total = 1" },
		affectedPaths: ["app/report.ts"],
	},
])("rechecks after $change reach the file and its direct neighbors alone", ({ edits, affectedPaths }) => {
	// a helper, the route that imports it, the app that imports the route, and files without a link to them, one in the
	// helper's folder and one with an unresolved import
	const files = new Map([
		["README.md", "# Orders"],
		["app/main.ts", 'import "../ui/route"'],
		["app/report.ts", 'import {total} from "./totals"'],
		["lib/dates.ts", "export function today(){}"],
		["lib/orders.ts", "export function listOrders(){}"],
		["ui/route.ts", 'import {listOrders} from "../lib/orders"'],
	])

	// read the files before and after the edits
	const previousMap = readTestMap(files)
	for (const [filePath, fileText] of Object.entries(edits)) {
		if (fileText === undefined) {
			files.delete(filePath)
		} else {
			files.set(filePath, fileText)
		}
	}

	// every other file keeps its checks
	const { changedPaths, unaffectedPaths } = compareInspectionMaps(previousMap, readTestMap(files))
	expect([...changedPaths]).toEqual(Object.keys(edits))
	const pathsToRecheck = previousMap.files.map((mapFile) => mapFile.path).filter((path) => !unaffectedPaths.has(path))
	expect(pathsToRecheck.filter((path) => !changedPaths.has(path))).toEqual(affectedPaths)
})

test("a file whose import finds another file needs new checks though no file it imports changed", () => {
	// point the path alias of the shop at the other of two files that stay as they are
	const toFiles = (ordersFolder: string): Map<string, string> =>
		new Map([
			["tsconfig.json", JSON.stringify({ compilerOptions: { paths: { "@orders/*": [`./${ordersFolder}/*`] } } })],
			["new/orders.ts", "export const limit = 50"],
			["old/orders.ts", "export const limit = 5000"],
			["shop.ts", 'import {limit} from "@orders/orders"'],
		])
	const comparison = compareInspectionMaps(readTestMap(toFiles("old")), readTestMap(toFiles("new")))
	expect([...comparison.changedPaths]).toEqual(["tsconfig.json"])
	expect([...comparison.unaffectedPaths]).toEqual(["new/orders.ts", "old/orders.ts"])
})

test("map entries cite lines and resolve reverse edges without executing source", () => {
	const files = new Map([
		["api.ts", 'import {query} from "./db"\napp.get("/", query)\nthrow new Error("must not execute")'],
		["db.ts", "export function query(){return db.select()}"],
		["job.py", "def nightly():\n    schedule()"],
		["unknown.xyz", "unparsed"],
	])
	// build the map twice and compare entries
	const map = readTestMap(files)
	expect(map).toEqual(readTestMap(new Map([...files].reverse())))
	expect(map.files[1]).toMatchObject({ path: "db.ts", queries: [1], callers: ["api.ts"] })
	// check references and indexed locations
	expect(map.files[0]?.routes).toEqual([2])
	expect(map.files[2]?.jobs).toEqual([2])
	expect(inspectionMapPage(map, 0, 270)).toContain('"next"')
	// remove the database module and rebuild
	files.delete("db.ts")
	const next = readTestMap(files)
	expect(next.files[0]?.unresolved).toContain("./db")
	expect(next.files[0]?.references).toEqual([])
	// check the digest and callers
	expect(next.digest).not.toBe(map.digest)
	expect(map.files[1]?.callers).toEqual(["api.ts"])
})
test("the shared prefix lists each module once and a lookup stays inside it", () => {
	// populate a directory with many routes
	const files = new Map<string, string>()
	for (let i = 0; i < 200; i++) {
		files.set(`apps/api/route${i}.ts`, "export function handler(){}")
	}
	// add a web module and inspect the directory
	files.set("apps/web/secret.ts", "export const unrelated=1")
	const map = readTestMap(files)
	expect(inspectionDirectory(map).split("\n")).toHaveLength(2)
	// check the module page and byte limit
	const page = readModuleIndex(map, "apps/api/", 0)
	expect(page).not.toContain("apps/web")
	expect(page).toContain('"next"')
	expect(Buffer.byteLength(page)).toBeLessThanOrEqual(6000)
	expect(readModuleIndex(map, "apps/api/route11.ts", 0)).toContain("handler")
})

test("a filtered map names nothing outside its visible files", () => {
	// two visible files, each tied to the hidden file by an import and a call
	const files = new Map([
		["src/api.ts", 'import { readSecret } from "./hidden"\nexport function serve() {\n\treturn readSecret()\n}'],
		["src/hidden.ts", 'import { open } from "./store"\nexport function readSecret() {\n\treturn open()\n}'],
		["src/store.ts", "export function open() {\n\treturn 1\n}"],
	])
	const completeMap = readTestMap(files)
	expect(completeMap.files[0]?.references).toEqual(["src/hidden.ts"])
	expect(completeMap.files[2]?.callers).toEqual(["src/hidden.ts"])

	// hide src/hidden.ts and limit the map to the visible files
	const visibleFiles = new Map([...files].filter(([path]) => path !== "src/hidden.ts"))
	const limitedMap = limitInspectionMap(completeMap, visibleFiles)
	expect(limitedMap.files.map((mapFile) => mapFile.path)).toEqual(["src/api.ts", "src/store.ts"])
	expect(limitedMap.files[0]).toMatchObject({ references: [], calls: [] })
	expect(limitedMap.files[1]?.callers).toEqual([])
	expect(JSON.stringify(limitedMap)).not.toContain("src/hidden.ts")
	expect(JSON.stringify(limitedMap)).not.toContain("readSecret")

	// the complete map is unchanged
	expect(completeMap).toEqual(readTestMap(files))
})

test("a file seen in part keeps what its visible lines declare, and counts their bytes alone", () => {
	// two functions. an excerpt shows the second function on its own lines
	const fileText =
		"export function first() {\n\treturn db.select()\n}\nexport function second() {\n\treturn db.select()\n}"
	const fileExcerpt = `\n\n\n${fileText.split("\n").slice(3).join("\n")}`
	const completeMap = readTestMap(new Map([["src/api.ts", fileText]]))
	const [limitedFile] = limitInspectionMap(completeMap, new Map([["src/api.ts", fileExcerpt]])).files

	// the limited file drops the first function and its query. the second function keeps its own lines
	expect(completeMap.files[0]?.symbols.map((sourceSymbol) => sourceSymbol.name)).toEqual(["first", "second"])
	expect(limitedFile?.symbols.map((sourceSymbol) => sourceSymbol.name)).toEqual(["second"])
	expect(limitedFile?.symbols[0]?.line).toBe(4)
	expect(limitedFile?.queries).toEqual([5])

	// a quote counts the bytes of the excerpt. the hash of the limited file stays the hash of the whole file
	expect(limitedFile?.bytes).toBe(Buffer.byteLength(fileExcerpt))
	expect(limitedFile?.hash).toBe(completeMap.files[0]?.hash ?? "")
})

test("a map whose files are all seen whole is returned as it is, and a cut file gives a map of its own", () => {
	// two files, one of which imports the other
	const files = new Map([
		["src/api.ts", 'import { open } from "./store"\nexport function serve() {\n\treturn open()\n}'],
		["src/store.ts", "export function open() {\n\treturn 1\n}"],
	])
	const completeMap = readTestMap(files)
	expect(limitInspectionMap(completeMap, files)).toBe(completeMap)

	// an excerpt of one file changes that file alone. the other file keeps its lists
	const excerptFiles = new Map(files).set("src/api.ts", "\nexport function serve() {\n\treturn open()\n}")
	const limitedMap = limitInspectionMap(completeMap, excerptFiles)
	expect(limitedMap).not.toBe(completeMap)
	expect(limitedMap.digest).toBe(completeMap.digest)
	expect(limitedMap.files[1]?.symbols).toBe(completeMap.files[1]?.symbols)
	expect(limitedMap.files[1]?.callers).toEqual(["src/api.ts"])
})
