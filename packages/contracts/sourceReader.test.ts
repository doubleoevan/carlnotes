// the source reader contract tests. a request and a result parse, and anything outside a closed list is refused
import { describe, expect, test } from "bun:test"
import { SOURCE_READER_RULES_VERSION, sourceReaderRequest, sourceReaderResult } from "./sourceReader"

// one request as the worker writes it
const READER_REQUEST = {
	version: 1,
	rulesVersion: SOURCE_READER_RULES_VERSION,
	inspectionKind: "quality",
	snapshotPath: "-",
	paths: ["apps/api/index.ts", "go.mod"],
	limits: { timeMs: 90000, memoryBytes: 805306368, threads: 2 },
}

// one result as the source reader writes it
const READER_RESULT = {
	version: 1,
	rulesVersion: SOURCE_READER_RULES_VERSION,
	files: [
		{
			path: "src/orders/service.ts",
			hash: "0".repeat(64),
			bytes: 4210,
			lines: 131,
			language: "typescript",
			symbols: [
				{ name: "listOrders", kind: "method", container: "OrderService", line: 38, endLine: 64, exported: false },
			],
			references: ["src/orders/store.ts"],
			unresolved: [],
			resolvedPackages: ["hono"],
			calls: [{ name: "findOrders", path: "src/orders/store.ts", line: 51 }],
			routes: [12],
			jobs: [],
			queries: [51],
		},
	],
	candidates: [{ subject: "databaseQueries", path: "src/orders/service.ts", line: 51, checkName: "loopQuery" }],
	packageCallSites: [
		{
			ecosystem: "npm",
			packageName: "hono",
			filePath: "src/app.ts",
			symbolName: "Hono",
			line: 3,
			api: "Hono",
			callsOnLine: 1,
		},
	],
	incompletePackages: [{ ecosystem: "npm", packageName: "sharp", filePath: "src/app.ts" }],
	packageManifests: [
		{
			manifestKind: "goMod",
			path: "go.mod",
			modulePath: "example.com/freight",
			requires: [{ packageName: "github.com/go-chi/chi/v5", version: "v5.1.0", indirect: false, line: 7 }],
			replaces: [],
		},
	],
	unreadPaths: [{ path: "src/generated/huge.ts", reason: "parseTimeLimit" }],
	peakResidentBytes: 61341696,
}

describe("the source reader's contract", () => {
	test("accepts a request and a result", () => {
		expect(sourceReaderRequest.parse(READER_REQUEST)).toEqual(READER_REQUEST as never)
		expect(sourceReaderResult.parse(READER_RESULT)).toEqual(READER_RESULT as never)
	})

	test("refuses an unknown symbol kind, unread reason and field", () => {
		// change one value outside its closed list at a time
		const [sourceReaderFile] = READER_RESULT.files
		const unknownSymbol = { name: "run", kind: "macro", line: 1, endLine: 2, exported: false }
		const invalidResults = [
			{ ...READER_RESULT, files: [{ ...sourceReaderFile, symbols: [unknownSymbol] }] },
			{ ...READER_RESULT, unreadPaths: [{ path: "src/index.ts", reason: "tooLarge" }] },
			{ ...READER_RESULT, sourceText: "const value = 1" },
			{ ...READER_RESULT, version: 2 },
		]
		for (const invalidResult of invalidResults) {
			expect(sourceReaderResult.safeParse(invalidResult).success).toBe(false)
		}
	})

	test("refuses a request with no limits or an unknown inspection kind", () => {
		expect(sourceReaderRequest.safeParse({ ...READER_REQUEST, limits: undefined }).success).toBe(false)
		expect(sourceReaderRequest.safeParse({ ...READER_REQUEST, inspectionKind: "style" }).success).toBe(false)
	})
})
