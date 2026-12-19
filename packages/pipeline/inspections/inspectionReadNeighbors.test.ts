// the read neighbors tests: edits, renames and deletions in TypeScript, TSX, JavaScript and Go maps that the source
// reader builds, a shared helper, a cycle of re-exports, the walk's limits, and the files that the selection policy
// leaves out
import { expect, test } from "bun:test"
import { inspectionKinds } from "@carlnotes/contracts/enums"
import { toInspectableFiles } from "./inspectableFiles"
import { decideInspectionRead } from "./inspectionReadDecision"
import { expandIncrementalReadPaths, toUnreadInspectionPaths } from "./inspectionReadEvidence"
import { toReexportCallersByPath } from "./inspectionReadNeighbors"
import {
	INSPECTION_MAP_VERSION,
	type StoredInspectionCall,
	type StoredInspectionMap,
	type StoredInspectionMapFile,
	toStoredInspectionMap,
} from "./inspectionRepositoryMap"
import { readTestMap, readTestSource, TEST_READ_FIELDS, TEST_READ_INPUT } from "./sourceReadTestFixtures"

// a file that no other file uses. its bytes give each read an allowance for its neighbors
const PADDING_FILE: [string, string] = ["padding.ts", `export const padding = "${"x".repeat(20_000)}"`]

// orders behind two re-export files, a route over the orders api, and a books api that imports the same entry
const ORDER_FILES = new Map([
	["db/store/orders.ts", "export function findOrders() { return [] }\nexport function countOrders() { return 0 }"],
	["db/store/books.ts", "export function findBooks() { return [] }"],
	["db/store/index.ts", 'export * from "./orders"\nexport * from "./books"'],
	["db/index.ts", 'export * from "./store"'],
	["api/orders.ts", 'import { findOrders } from "../db"\nexport function listOrders() { return findOrders() }'],
	["api/routes.ts", 'import { listOrders } from "./orders"\napp.get("/orders", listOrders)'],
	["api/books.ts", 'import { findBooks } from "../db"\nexport function listBooks() { return findBooks() }'],
])

// the files that the orders api reaches from a change to the orders file, with the route first
const ORDER_NEIGHBOR_PATHS = ["api/routes.ts", "api/orders.ts", "db/index.ts", "db/store/index.ts"]

// a Go function that a file of another package and a file of its own package call
const GO_FILES = new Map([
	["go.mod", "module example.com/shop\n\ngo 1.22"],
	["store/orders.go", "package store\n\nfunc FindOrders() int { return 1 }\n\nfunc CountOrders() int { return 0 }"],
	["store/cache.go", "package store\n\nfunc Cached() int { return FindOrders() }"],
	[
		"api/handler.go",
		'package api\n\nimport "example.com/shop/store"\n\nfunc Handle() int { return store.FindOrders() }',
	],
	["api/books.go", "package api\n\nfunc Books() int { return 2 }"],
])

// a TypeScript path under another script extension
function toPathWithExtension(filePath: string, extension: string): string {
	return filePath.replace(/\.ts$/, extension)
}

// plan an incremental read of the files after a change against the stored map of the files before it
function selectIncrementalReadPaths(previousFiles: Map<string, string>, currentFiles: Map<string, string>): string[] {
	const readDecision = decideInspectionRead({
		...TEST_READ_INPUT,
		previous: {
			...TEST_READ_FIELDS,
			map: toStoredInspectionMap(readTestMap(new Map([...previousFiles, PADDING_FILE]))),
		},
		current: readTestMap(new Map([...currentFiles, PADDING_FILE])),
	})
	expect(readDecision.mode).toBe("incremental")
	return readDecision.paths
}

// the orders tests run for each script extension that the source reader reads as syntax
for (const extension of [".ts", ".tsx", ".js"]) {
	// the order files, the orders file and its neighbors under the extension
	const orderFiles = new Map(
		[...ORDER_FILES].map(([orderPath, fileText]) => [toPathWithExtension(orderPath, extension), fileText]),
	)
	const ordersPath = toPathWithExtension("db/store/orders.ts", extension)
	const orderNeighborPaths = ORDER_NEIGHBOR_PATHS.map((orderNeighborPath) =>
		toPathWithExtension(orderNeighborPath, extension),
	)

	test(`an edit reaches the importers and the files that call it through two re-exports in ${extension}`, () => {
		const currentFiles = new Map(orderFiles).set(
			ordersPath,
			"export function findOrders() { return [1] }\nexport function countOrders() { return 0 }",
		)
		// the books api imports the same entry and calls nothing of the orders file
		expect(selectIncrementalReadPaths(orderFiles, currentFiles)).toEqual([ordersPath, ...orderNeighborPaths])
	})

	test(`a renamed or deleted function brings back its former callers from the previous map in ${extension}`, () => {
		// rename the orders file's first function, or delete it
		const renamedFiles = new Map(orderFiles).set(
			ordersPath,
			"export function fetchOrders() { return [] }\nexport function countOrders() { return 0 }",
		)
		const deletedFiles = new Map(orderFiles).set(ordersPath, "export function countOrders() { return 0 }")
		// the current map no longer links the orders api to the orders file
		expect(toReexportCallersByPath(readTestMap(renamedFiles)).get(ordersPath)).toBeUndefined()
		expect(selectIncrementalReadPaths(orderFiles, renamedFiles)).toEqual([ordersPath, ...orderNeighborPaths])
		expect(selectIncrementalReadPaths(orderFiles, deletedFiles)).toEqual([ordersPath, ...orderNeighborPaths])
	})

	test(`a renamed or deleted file brings back its former callers from the previous map in ${extension}`, () => {
		// delete the orders file, or move its text to another path
		const deletedFiles = new Map(orderFiles)
		deletedFiles.delete(ordersPath)
		const renamedPath = toPathWithExtension("db/store/orderQueries.ts", extension)
		const renamedFiles = new Map(deletedFiles).set(renamedPath, orderFiles.get(ordersPath) ?? "")
		// the re-export file still names the old file, so only the previous map links the orders api
		expect(selectIncrementalReadPaths(orderFiles, deletedFiles)).toEqual(orderNeighborPaths)
		expect(selectIncrementalReadPaths(orderFiles, renamedFiles)).toEqual([renamedPath, ...orderNeighborPaths])
	})
}

test("a cycle of re-export files ends, and a name that the walk never finds stays with the file that the call names", () => {
	// another file exports the missing name, which no import of the cycle reaches
	const cycleFiles = new Map([
		["cycle/a.ts", 'export * from "./b"\nexport * from "./prices"'],
		["cycle/b.ts", 'export * from "./a"'],
		["cycle/prices.ts", "export function price() { return 1 }"],
		["unrelated.ts", "export function missing() { return 0 }"],
		["shop.ts", 'import { price, missing } from "./cycle/b"\nexport function total() { return price() + missing() }'],
	])
	const reexportCallersByPath = toReexportCallersByPath(readTestMap(cycleFiles))
	expect(reexportCallersByPath.get("cycle/prices.ts")).toEqual(new Set(["shop.ts"]))
	expect(reexportCallersByPath.get("cycle/b.ts")).toEqual(new Set(["shop.ts"]))
	// an edit to the declaring file reaches the caller and both re-export files
	const currentFiles = new Map(cycleFiles).set("cycle/prices.ts", "export function price() { return 2 }")
	expect(selectIncrementalReadPaths(cycleFiles, currentFiles)).toEqual([
		"cycle/prices.ts",
		"cycle/a.ts",
		"cycle/b.ts",
		"shop.ts",
	])
})

test("a name that more than eight files export at one level reaches only the file that the call names", () => {
	// a barrel over files that each export the same function, and a file that calls it through the barrel
	const toShapeFiles = (shapeCount: number): Map<string, string> => {
		const shapePaths = Array.from({ length: shapeCount }, (_, shapeIndex) => `shapes/shape${shapeIndex}.ts`)
		return new Map([
			["shapes/index.ts", shapePaths.map((shapePath) => `export * from "./${shapePath.slice(7, -3)}"`).join("\n")],
			...shapePaths.map((shapePath): [string, string] => [shapePath, "export function draw() { return 1 }"]),
			["canvas.ts", 'import { draw } from "./shapes"\nexport const frame = () => draw()'],
		])
	}
	// eight exporting files are each a callee. nine leave the call with the barrel that it names
	expect(toReexportCallersByPath(readTestMap(toShapeFiles(8))).get("shapes/shape7.ts")).toEqual(new Set(["canvas.ts"]))
	const nineShapeCallersByPath = toReexportCallersByPath(readTestMap(toShapeFiles(9)))
	expect(nineShapeCallersByPath.get("shapes/shape0.ts")).toBeUndefined()
	expect(nineShapeCallersByPath.get("shapes/index.ts")).toEqual(new Set(["canvas.ts"]))
})

test("a call through re-exports reaches an exported symbol or a method of one, never a private declaration", () => {
	// a barrel over a store with an exported class and a file with a private function named like a client's method
	const serverFiles = new Map([
		["server/index.ts", 'export * from "./store"\nexport * from "./inventory"'],
		["server/store.ts", "export class Store { find() { return 1 } }\nexport const store = new Store()"],
		["server/inventory.ts", "function request() { return 2 }\nexport const inventory = () => request()"],
		["api.ts", 'import { store, app } from "./server"\nexport const read = () => store.find() + app.request()'],
	])
	const reexportCallersByPath = toReexportCallersByPath(readTestMap(serverFiles))
	expect(reexportCallersByPath.get("server/store.ts")).toEqual(new Set(["api.ts"]))
	expect(reexportCallersByPath.get("server/inventory.ts")).toBeUndefined()
})

test("the walks of one map read at most two million imports, and a later call reaches only the file it names", () => {
	// a file that imports 20,000 files, one of which exports 120 functions. each walk reads the 20,000 imports
	const leafPaths = Array.from({ length: 19_999 }, (_, leafIndex) => `leaves/${leafIndex}.ts`)
	const functionNames = Array.from({ length: 120 }, (_, functionIndex) => `price${functionIndex}`)
	const toHubCalls = (calledNames: string[]): StoredInspectionCall[] =>
		calledNames.map((calledName) => ({ name: calledName, path: "hub.ts" }))
	// the first 100 calls fit in the limit and the other 20 do not
	const walkLimitMap: StoredInspectionMap = {
		version: INSPECTION_MAP_VERSION,
		digest: "walk-limit",
		files: [
			toStoredInspectionMapFile("callers/first.ts", { calls: toHubCalls(functionNames.slice(0, 100)) }),
			toStoredInspectionMapFile("callers/last.ts", { calls: toHubCalls(functionNames.slice(100)) }),
			toStoredInspectionMapFile("hub.ts", { references: [...leafPaths, "prices.ts"] }),
			...leafPaths.map((leafPath) => toStoredInspectionMapFile(leafPath, {})),
			toStoredInspectionMapFile("prices.ts", { functionNames }),
		],
	}
	const reexportCallersByPath = toReexportCallersByPath(walkLimitMap)
	expect(reexportCallersByPath.get("prices.ts")).toEqual(new Set(["callers/first.ts"]))
	expect(reexportCallersByPath.get("hub.ts")).toEqual(new Set(["callers/last.ts"]))
})

test("a Go edit, rename or deletion reaches the callers in another package and in its own", () => {
	const changedOrdersTexts = [
		"package store\n\nfunc FindOrders() int { return 2 }\n\nfunc CountOrders() int { return 0 }",
		"package store\n\nfunc LoadOrders() int { return 1 }\n\nfunc CountOrders() int { return 0 }",
		"package store\n\nfunc CountOrders() int { return 0 }",
	]
	// an edit, a rename and a deletion of the function
	for (const ordersText of changedOrdersTexts) {
		const currentFiles = new Map(GO_FILES).set("store/orders.go", ordersText)
		expect(selectIncrementalReadPaths(GO_FILES, currentFiles)).toEqual([
			"store/orders.go",
			"api/handler.go",
			"store/cache.go",
		])
	}
})

test("a deleted or renamed Go file reaches its former callers", () => {
	// delete the orders file, or move its text to another path
	const deletedFiles = new Map(GO_FILES)
	deletedFiles.delete("store/orders.go")
	const renamedFiles = new Map(deletedFiles).set("store/queries.go", GO_FILES.get("store/orders.go") ?? "")

	// only the previous map links the callers to the orders file
	expect(selectIncrementalReadPaths(GO_FILES, deletedFiles)).toEqual(["api/handler.go", "store/cache.go"])
	expect(selectIncrementalReadPaths(GO_FILES, renamedFiles)).toEqual([
		"store/queries.go",
		"api/handler.go",
		"store/cache.go",
	])
})

test("a shared helper reaches every caller and, because it exports functions, the callers of those callers", () => {
	// a helper behind a re-export file, its callers, the callers of those, and two unrelated about files
	const helperFiles = new Map([
		["lib/format.ts", 'export function formatPrice(price: number) { return "$" + price }'],
		["lib/index.ts", 'export * from "./format"'],
		["ui/cart.ts", 'import { formatPrice } from "../lib/format"\nexport const cartTotal = () => formatPrice(1)'],
		["ui/summary.ts", 'import { formatPrice } from "../lib"\nexport const summaryLine = () => formatPrice(2)'],
		["ui/invoice.ts", 'import * as lib from "../lib"\nexport const invoiceLine = () => lib.formatPrice(3)'],
		["ui/about.ts", 'export const aboutText = "about"'],
		["pages/checkout.ts", 'import { cartTotal } from "../ui/cart"\nexport const checkout = () => cartTotal()'],
		["pages/print.ts", 'import { summaryLine } from "../ui/summary"\nexport const print = () => summaryLine()'],
		["pages/billing.ts", 'import { invoiceLine } from "../ui/invoice"\nexport const billing = () => invoiceLine()'],
		["pages/about.ts", 'import { aboutText } from "../ui/about"\nexport const about = () => aboutText'],
	])
	const currentFiles = new Map(helperFiles).set(
		"lib/format.ts",
		'export function formatPrice(price: number) { return "USD " + price }',
	)
	// the about files use neither the helper nor its callers
	expect(selectIncrementalReadPaths(helperFiles, currentFiles)).toEqual([
		"lib/format.ts",
		"lib/index.ts",
		"pages/billing.ts",
		"pages/checkout.ts",
		"pages/print.ts",
		"ui/cart.ts",
		"ui/invoice.ts",
		"ui/summary.ts",
	])
})

test("the widening never selects a file that the selection policy leaves out", async () => {
	// a changed helper, a kept file that calls it, and a file under each folder that the policy leaves out
	const policyFiles = new Map([
		["lib/format.ts", 'export function formatPrice(price: number) { return "$" + price }'],
		["lib/index.ts", 'export * from "./format"'],
		["src/cart.ts", 'import { formatPrice } from "../lib"\nexport const cartTotal = () => formatPrice(1)'],
		["src/catalog.ts", PADDING_FILE[1]],
		["openspec/prices.ts", 'import { formatPrice } from "../lib/format"\nexport const specPrice = formatPrice(1)'],
		["evals/prices.ts", 'import { formatPrice } from "../lib"\nexport const evalPrice = formatPrice(2)'],
		["fixtures/prices.ts", 'import * as lib from "../lib"\nexport const fixturePrice = lib.formatPrice(3)'],
		["docs/prices.mdx", 'import { formatPrice } from "../lib/format"\n\n# Prices'],
		["__generated__/prices.ts", 'import { formatPrice } from "../lib"\nexport const generatedPrice = formatPrice(4)'],
		[".claude/prices.ts", 'import { formatPrice } from "../lib/format"\nexport const hookPrice = formatPrice(5)'],
		[".agents/prices.ts", 'import { formatPrice } from "../lib"\nexport const skillPrice = formatPrice(6)'],
	])

	// change the helper. the policy leaves out every file but the helper's, the cart and the catalog
	const excludedPaths = [...policyFiles.keys()].filter((policyPath) => !/^(lib|src\/(cart|catalog))/.test(policyPath))
	const currentFiles = new Map(policyFiles).set(
		"lib/format.ts",
		'export function formatPrice(price: number) { return "USD " + price }',
	)

	// a map stored before the policy lists every file. the reader reads markdown as lines, so the docs edge is written
	const previousMap = toStoredInspectionMap(readTestMap(policyFiles))
	previousMap.files.find((mapFile) => mapFile.path === "docs/prices.mdx")?.references.push("lib/format.ts")
	previousMap.files.find((mapFile) => mapFile.path === "lib/format.ts")?.callers.push("docs/prices.mdx")
	const treeEntries = [...currentFiles].map(([filePath, fileText]) => ({
		path: filePath,
		size: Buffer.byteLength(fileText),
	}))
	for (const inspectionKind of inspectionKinds) {
		// the current map comes from the files that the policy keeps for the kind
		const keptFiles = toInspectableFiles({ treeEntries, modulePaths: null, inspectionKind }).files
		const snapshotFiles = new Map(keptFiles.map(({ path: keptPath }) => [keptPath, currentFiles.get(keptPath) ?? ""]))
		const sourceRead = readTestSource(snapshotFiles, inspectionKind)
		const readDecision = decideInspectionRead({
			...TEST_READ_INPUT,
			previous: { ...TEST_READ_FIELDS, map: previousMap },
			current: sourceRead.map,
			unreadPaths: toUnreadInspectionPaths(treeEntries, snapshotFiles),
		})
		await expandIncrementalReadPaths({
			decision: readDecision,
			inspectionKind,
			snapshotFiles,
			sourceRead,
			previous: previousMap,
		})
		// the read selects the kept caller and none of the left-out callers
		expect(readDecision.paths.filter((selectedPath) => excludedPaths.includes(selectedPath))).toEqual([])
		if (inspectionKind !== "upgrades") {
			expect({ inspectionKind, mode: readDecision.mode, paths: readDecision.paths }).toMatchObject({
				mode: "incremental",
				paths: expect.arrayContaining(["src/cart.ts"]),
			})
		}
	}
})

// a stored map file with the given imports, exported functions and calls, and no other entries
function toStoredInspectionMapFile(
	filePath: string,
	{
		references = [],
		functionNames = [],
		calls = [],
	}: { references?: string[]; functionNames?: string[]; calls?: StoredInspectionCall[] },
): StoredInspectionMapFile {
	return {
		path: filePath,
		hash: filePath,
		bytes: 1,
		lines: 1,
		language: "typescript",
		symbols: functionNames.map((functionName) => ({
			name: functionName,
			kind: "function",
			line: 1,
			endLine: 1,
			exported: true,
		})),
		references,
		callers: [],
		unresolved: [],
		routes: [],
		jobs: [],
		queries: [],
		calls,
	}
}
