import { expect, spyOn, test } from "bun:test"
import { decideInspectionRead } from "./inspectionReadDecision"
import { expandIncrementalReadPaths, toUnreadInspectionPaths } from "./inspectionReadEvidence"
import * as readNeighbors from "./inspectionReadNeighbors"
import {
	INSPECTION_MAP_VERSION,
	type InspectionRepositoryMap,
	type InspectionRepositoryMapFile,
	type StoredInspectionMap,
	toStoredInspectionMap,
} from "./inspectionRepositoryMap"
import { readTestMap, readTestSource, TEST_READ_FIELDS, TEST_READ_INPUT } from "./sourceReadTestFixtures"

const map = readTestMap(
	new Map([
		["one", "abc"],
		["two", "1234567"],
	]),
)
const previousRead = { ...TEST_READ_FIELDS, map }
const readInput = { ...TEST_READ_INPUT, previous: previousRead, current: map }

test("exactly thirty percent remains incremental and exact renames count once", () => {
	// move the three-byte file to another path
	const current = readTestMap(
		new Map([
			["new", "abc"],
			["two", "1234567"],
		]),
	)
	// count the rename once at the exact threshold
	expect(decideInspectionRead({ ...readInput, current })).toMatchObject({
		mode: "incremental",
		paths: ["new"],
		removed: ["one"],
		changedBytes: 3,
	})
	expect(decideInspectionRead({ ...readInput, current: readTestMap(new Map([["two", "1234567"]])) })).toMatchObject({
		mode: "incremental",
		changedBytes: 3,
	})
	expect(
		decideInspectionRead({
			...readInput,
			current: readTestMap(
				new Map([
					["one", "abc"],
					["two", "1234568"],
				]),
			),
		}).reasons,
	).toEqual(["change"])
})
test("a stored map of an earlier version is no baseline and gives a full read", () => {
	const earlierBaseline = { ...previousRead, map: { ...map, version: 1 as typeof map.version } }
	expect(decideInspectionRead({ ...readInput, previous: earlierBaseline })).toMatchObject({
		mode: "full",
		reasons: ["baseline"],
		paths: ["one", "two"],
	})
})

test("a forced reread, missing ancestry, a selection change, changed rules and day 90 are explicit", () => {
	// distinguish an explicit Full read from incompatible history
	expect(decideInspectionRead({ ...readInput, ownerFull: true }).reasons).toEqual(["owner"])
	expect(
		decideInspectionRead({
			...readInput,
			selection: "some",
			isAncestor: false,
			now: new Date("2026-04-01Z"),
		}).reasons,
	).toEqual(["selection", "baseline", "age"])
	expect(decideInspectionRead({ ...readInput, rules: "next" }).reasons).toEqual(["rules"])
	expect(decideInspectionRead({ ...readInput, previous: undefined, first: true }).reasons).toEqual(["first"])
	expect(() => decideInspectionRead({ ...readInput, current: readTestMap(new Map()) })).toThrow()
})
test("shared types reach two edges, cycles terminate, and insufficient coverage forces a full read", () => {
	// link three dependents to one shared type
	const before = new Map([
		["a.ts", "export type A=1"],
		["b.ts", 'import {A} from "./a"'],
		["c.ts", 'import "./b"'],
		["d.ts", 'import "./c"'],
		["large", " ".repeat(800)],
	])
	const after = new Map(before).set("a.ts", "export type A=2")
	const decide = (): ReturnType<typeof decideInspectionRead> =>
		decideInspectionRead({
			...readInput,
			previous: { ...previousRead, map: readTestMap(before) },
			current: readTestMap(after),
		})
	// charge only the two required neighbors
	const decision = decide()
	expect(decision.paths).toEqual(["a.ts", "b.ts", "c.ts"])
	expect(decision.remainingBytes).toBe(
		Math.floor(decision.totalBytes / 10) -
			Buffer.byteLength(after.get("b.ts") ?? "") -
			Buffer.byteLength(after.get("c.ts") ?? ""),
	)
	// reduce the allowance by removing the untouched file
	before.delete("large")
	after.delete("large")
	expect(decide().reasons).toEqual(["coverage"])
})

test("an unread path still in the tree is not counted as a deletion", () => {
	// retain an unread file in the pinned tree
	const currentRepositoryMap = readTestMap(new Map([["two", "1234567"]]))
	expect(
		decideInspectionRead({ ...readInput, current: currentRepositoryMap, unreadPaths: new Set(["one"]) }),
	).toMatchObject({
		removed: [],
		changedBytes: 0,
	})
})

test("a new scope adds just the missing evidence without invalidating a complete baseline", () => {
	// add a test that the previous selection excluded
	const fileText = "export const value=1"
	const oldFiles = new Map([
		["src/value.ts", fileText],
		["unchanged.ts", "export const ok=true"],
	])
	const priorEvidence = { ...previousRead, map: readTestMap(oldFiles) }
	const addedTestPath = "specs/value.test.ts"
	const currentMap = readTestMap(
		new Map([...oldFiles, [addedTestPath, "import {value} from '../src/value'\nconsole.log(value)"]]),
	)
	// keep compatible coverage for unchanged dependencies.
	const changedRead = {
		...readInput,
		previous: priorEvidence,
		current: currentMap,
		policyAdditions: new Set([addedTestPath]),
	}
	expect(decideInspectionRead(changedRead)).toMatchObject({
		mode: "incremental",
		paths: [addedTestPath],
		changedBytes: 0,
	})
	// read nothing if the current snapshot lacks the test
	expect(decideInspectionRead({ ...changedRead, current: priorEvidence.map })).toMatchObject({
		mode: "incremental",
		paths: [],
	})
})

test("a policy change distinguishes a filtered test from a deleted one", () => {
	// drop both tests from the production snapshot and only one from the tree.
	const snapshotFiles = new Map([["main.ts", "a".repeat(128)]])
	const previousMap = readTestMap(new Map([...snapshotFiles, ["old.test.ts", "old"], ["kept.test.ts", "kept"]]))
	const unreadPaths = toUnreadInspectionPaths([{ path: "kept.test.ts" }, { path: "main.ts" }], snapshotFiles)
	const readDecision = decideInspectionRead({
		...readInput,
		previous: { ...previousRead, map: previousMap },
		current: readTestMap(snapshotFiles),
		unreadPaths,
	})
	expect(readDecision.removed).toEqual(["old.test.ts"])
})

test("a deletion alone rechecks affected calls through the incremental planner", async () => {
	// keep the deletion under the change threshold and the affected call within the expansion allowance.
	const snapshotFiles = new Map([
		["ask.ts", "generateText({})"],
		["other.ts", " ".repeat(2048)],
	])
	const previousMap = readTestMap(new Map([...snapshotFiles, ["resources.yml", "model_timeout: 8"]]))
	const repositoryMap = readTestMap(snapshotFiles)
	const readDecision = decideInspectionRead({
		...readInput,
		previous: { ...previousRead, map: previousMap },
		current: repositoryMap,
	})
	expect(readDecision).toMatchObject({ mode: "incremental", paths: [], removed: ["resources.yml"] })

	// require the wrapper to consider deleted controls even without a selected neighbor.
	await expandIncrementalReadPaths({
		previous: previousMap,
		decision: readDecision,
		inspectionKind: "performance",
		snapshotFiles,
		sourceRead: readTestSource(snapshotFiles),
	})
	expect(readDecision).toMatchObject({ mode: "incremental", paths: ["ask.ts"] })
})

test("evidence that is too large or unknown gives a full read, unless the last read left file notes", async () => {
	// delete a timeout that affects a call in a file of 1,000 bytes, which is half of the selection
	const snapshotFiles = new Map([
		["ask.ts", `generateText({})\n//${" ".repeat(981)}`],
		["other.ts", " ".repeat(1000)],
	])
	const largeEvidenceMap = readTestMap(new Map([...snapshotFiles, ["resources.yml", "model_timeout: 8"]]))

	// let the deleted file watch a queue, whose consumer no current file names
	const unknownEvidenceMap = {
		...largeEvidenceMap,
		files: largeEvidenceMap.files.map((mapFile) =>
			mapFile.path === "resources.yml" ? { ...mapFile, watchedQueues: ["orders"] } : mapFile,
		),
	}
	for (const [previousMap, paths] of [
		[largeEvidenceMap, ["ask.ts"]],
		[unknownEvidenceMap, []],
	] as const) {
		for (const fileNoteVersion of [undefined, 1]) {
			const readDecision = decideInspectionRead({
				...readInput,
				previous: { ...previousRead, fileNoteVersion, map: previousMap },
				current: readTestMap(snapshotFiles),
			})
			await expandIncrementalReadPaths({
				hasFileNotes: !!fileNoteVersion,
				previous: previousMap,
				decision: readDecision,
				inspectionKind: "performance",
				snapshotFiles,
				sourceRead: readTestSource(snapshotFiles),
			})
			expect(readDecision).toMatchObject(
				fileNoteVersion ? { mode: "incremental", reasons: [], paths } : { mode: "full", reasons: ["coverage"] },
			)
		}
	}
})

test("a newly eligible duplicate cannot take a rename match regardless of file order", () => {
	for (const addedPaths of [
		["aaaPolicy", "new"],
		["new", "zzzPolicy"],
	]) {
		// insert both copies in the specified order
		const changedFiles = new Map<string, string>([["two", "1234567"]])
		for (const filePath of addedPaths) {
			changedFiles.set(filePath, "abc")
		}
		// count only the genuine rename
		const decision = decideInspectionRead({
			...readInput,
			current: readTestMap(changedFiles),
			policyAdditions: new Set(["aaaPolicy", "zzzPolicy"]),
		})
		expect(decision.changedBytes).toBe(3)
	}
})

test("a newly eligible caller never spends the neighbor allowance twice", () => {
	// expose a large test file under the new rules while editing its import
	const previousFiles = new Map([["value.ts", "export const value = 1"]])
	const currentFiles = new Map([
		["value.ts", "export const value = 2"],
		["value.test.ts", `import {value} from './value'\n${"check(value)\n".repeat(20)}`],
	])
	// select the new evidence exactly once and leave the expansion allowance available
	const decision = decideInspectionRead({
		...readInput,
		previous: { ...previousRead, map: readTestMap(previousFiles) },
		current: readTestMap(currentFiles),
		policyAdditions: new Set(["value.test.ts"]),
	})
	expect(decision).toMatchObject({
		mode: "incremental",
		paths: ["value.ts", "value.test.ts"],
		uncoveredNeighborPaths: [],
	})
	expect(decision.remainingBytes).toBe(Math.floor(decision.totalBytes / 10))
})

test("a change with no imports, importers or callers in either map selects the changed file alone", () => {
	// an unrelated file, a caller with its import, and a large file that keeps the change small
	const previousFiles = new Map([
		["notes.ts", "export const notes = 1"],
		["api.ts", 'import { rows } from "./rows"\nexport const api = () => rows'],
		["rows.ts", "export const rows = []"],
		["large", " ".repeat(800)],
	])

	// the edit to the unrelated file selects that file alone
	const readDecision = decideInspectionRead({
		...readInput,
		previous: { ...previousRead, map: readTestMap(previousFiles) },
		current: readTestMap(new Map(previousFiles).set("notes.ts", "export const notes = 2")),
	})
	expect(readDecision).toMatchObject({ mode: "incremental", paths: ["notes.ts"], uncoveredNeighborPaths: [] })
})

test("the neighbors fit in a tenth of the selection up to 2 MiB, and one byte more gives a full read", () => {
	// a helper's edit, against a selection of a given size with a caller of a given size
	const decideAllowanceRead = (selectionBytes: number, callerBytes: number): ReturnType<typeof decideInspectionRead> =>
		decideInspectionRead({
			...readInput,
			previous: { ...previousRead, map: toAllowanceMap(selectionBytes, callerBytes, "a") },
			current: toAllowanceMap(selectionBytes, callerBytes, "b"),
		})
	// a tenth of a 1,000,000-byte selection
	expect(decideAllowanceRead(1_000_000, 100_000)).toMatchObject({
		mode: "incremental",
		paths: ["helper.ts", "caller.ts"],
		remainingBytes: 0,
	})
	expect(decideAllowanceRead(1_000_000, 100_001)).toMatchObject({
		mode: "full",
		reasons: ["coverage"],
		uncoveredNeighborPaths: ["caller.ts"],
	})
	// 2 MiB of a 40 MiB selection
	const fortyMebibytes = 40 * 1024 * 1024
	expect(decideAllowanceRead(fortyMebibytes, 2_097_152)).toMatchObject({ mode: "incremental", remainingBytes: 0 })
	expect(decideAllowanceRead(fortyMebibytes, 2_097_153)).toMatchObject({
		mode: "full",
		reasons: ["coverage"],
		uncoveredNeighborPaths: ["caller.ts"],
	})
})

test("a read with the notes of every file takes each direct neighbor of any size, and no caller of a neighbor", () => {
	// a helper's edit beside a caller of 900,000 bytes, which the ordinary finder would have to read
	const largeCallerRead = {
		...readInput,
		previous: { ...previousRead, map: toAllowanceMap(1_000_000, 900_000, "a") },
		current: toAllowanceMap(1_000_000, 900_000, "b"),
	}
	expect(decideInspectionRead(largeCallerRead)).toMatchObject({ mode: "full", reasons: ["coverage"] })
	expect(decideInspectionRead({ ...largeCallerRead, usesFileNotes: true })).toMatchObject({
		mode: "incremental",
		paths: ["helper.ts", "caller.ts"],
		uncoveredNeighborPaths: [],
	})

	// a shared type, its importer, and the importer of that one
	const typeFiles = new Map([
		["a.ts", "export type A=1"],
		["b.ts", 'import {A} from "./a"'],
		["c.ts", 'import "./b"'],
		["large", " ".repeat(800)],
	])
	const sharedTypeRead = {
		...readInput,
		previous: { ...previousRead, map: readTestMap(typeFiles) },
		current: readTestMap(new Map(typeFiles).set("a.ts", "export type A=2")),
	}
	expect(decideInspectionRead(sharedTypeRead).paths).toEqual(["a.ts", "b.ts", "c.ts"])
	expect(decideInspectionRead({ ...sharedTypeRead, usesFileNotes: true }).paths).toEqual(["a.ts", "b.ts"])
})

test("a read with notes takes an unchanged file whose import finds another file", () => {
	// point the path alias of the shop at the other of two files that stay as they are
	const toMap = (ordersFolder: string): InspectionRepositoryMap =>
		readTestMap(
			new Map([
				["tsconfig.json", JSON.stringify({ compilerOptions: { paths: { "@orders/*": [`./${ordersFolder}/*`] } } })],
				["new/orders.ts", "export const limit = 50"],
				["old/orders.ts", "export const limit = 5000"],
				["shop.ts", 'import {limit} from "@orders/orders"'],
				["large", " ".repeat(800)],
			]),
		)
	const aliasRead = { ...readInput, previous: { ...previousRead, map: toMap("old") }, current: toMap("new") }
	expect(decideInspectionRead({ ...aliasRead, usesFileNotes: true })).toMatchObject({
		mode: "incremental",
		paths: ["tsconfig.json", "shop.ts"],
	})
})

test("after a read with file notes, a model without them reads the direct neighbors of any size", () => {
	// a helper's edit beside a caller of 900,000 bytes. the last read left file notes that this read can't use
	const toCallerMap = (helperHashDigit: string): InspectionRepositoryMap =>
		toAllowanceMap(1_000_000, 900_000, helperHashDigit)
	expect(
		decideInspectionRead({
			...readInput,
			previous: { ...previousRead, fileNoteVersion: 1, map: toCallerMap("a") },
			current: toCallerMap("b"),
		}),
	).toMatchObject({ mode: "incremental", reasons: [], paths: ["helper.ts", "caller.ts"], remainingBytes: 100_000 })

	// a shared type, its importer, and the importer of that one, which is read only while it fits in a tenth of the code
	for (const [secondImporterBytes, paths] of [
		[20, ["a.ts", "b.ts", "c.ts"]],
		[200, ["a.ts", "b.ts"]],
	] as const) {
		const typeFiles = new Map([
			["a.ts", "export type A=1"],
			["b.ts", 'import {A} from "./a"'],
			["c.ts", 'import "./b"'.padEnd(secondImporterBytes)],
			["large", " ".repeat(800)],
		])
		const sharedTypeDecision = decideInspectionRead({
			...readInput,
			previous: { ...previousRead, fileNoteVersion: 1, map: readTestMap(typeFiles) },
			current: readTestMap(new Map(typeFiles).set("a.ts", "export type A=2")),
		})
		expect(sharedTypeDecision).toMatchObject({ mode: "incremental", paths })
	}
})

test("a read that was confirmed as full because its neighbors did not fit stays full", () => {
	const confirmedRead = { ...readInput, usesFileNotes: true, isFullForCoverage: true }
	expect(decideInspectionRead(confirmedRead)).toMatchObject({ mode: "full", reasons: ["coverage"] })

	// name only the reasons that hold by themselves, if there are any
	expect(decideInspectionRead({ ...confirmedRead, ownerFull: true }).reasons).toEqual(["owner"])
})

test("a read that is already full never walks the neighbors of its files", () => {
	const toInspectionReadNeighborsSpy = spyOn(readNeighbors, "toInspectionReadNeighbors")
	try {
		// the first read is full with no neighbor walk
		expect(decideInspectionRead({ ...readInput, previous: undefined, first: true })).toMatchObject({
			mode: "full",
			uncoveredNeighborPaths: [],
			remainingBytes: 0,
		})
		expect(toInspectionReadNeighborsSpy).not.toHaveBeenCalled()
	} finally {
		toInspectionReadNeighborsSpy.mockRestore()
	}
})

test("a decision against a stored previous map equals the decision against the live one", () => {
	// a caller of the helper behind two re-export files
	const previousFiles = new Map([
		["lib/prices/format.ts", 'export function formatPrice(price) { return "$" + price }'],
		["lib/prices/index.ts", 'export * from "./format"'],
		["lib/index.ts", 'export * from "./prices"'],
		["ui/summary.ts", 'import { formatPrice } from "../lib"\nexport const summaryLine = () => formatPrice(2)'],
		["large", " ".repeat(5000)],
	])
	// rename the helper's function, so only the previous map's calls link the caller
	const currentFiles = new Map(previousFiles).set(
		"lib/prices/format.ts",
		'export function showPrice(price) { return "$" + price }',
	)

	// the stored map, which keeps only the calls through re-exports, selects what the live map selects
	const decideAgainstPreviousMap = (previousMap: StoredInspectionMap): ReturnType<typeof decideInspectionRead> =>
		decideInspectionRead({
			...readInput,
			previous: { ...previousRead, map: previousMap },
			current: readTestMap(currentFiles),
		})
	const liveReadDecision = decideAgainstPreviousMap(readTestMap(previousFiles))
	expect(liveReadDecision).toMatchObject({ mode: "incremental", paths: expect.arrayContaining(["ui/summary.ts"]) })
	expect(decideAgainstPreviousMap(toStoredInspectionMap(readTestMap(previousFiles)))).toEqual(liveReadDecision)
})

// a map of a helper, a caller that imports it, and a padding file that fills the selection
function toAllowanceMap(selectionBytes: number, callerBytes: number, helperHashDigit: string): InspectionRepositoryMap {
	return {
		version: INSPECTION_MAP_VERSION,
		digest: helperHashDigit,
		files: [
			toAllowanceFile({ path: "caller.ts", bytes: callerBytes, hashDigit: "c", references: ["helper.ts"] }),
			toAllowanceFile({ path: "helper.ts", bytes: 1000, hashDigit: helperHashDigit, callers: ["caller.ts"] }),
			toAllowanceFile({ path: "padding.ts", bytes: selectionBytes - callerBytes - 1000, hashDigit: "f" }),
		],
	}
}

// a map file that exports one function, with the given edges
function toAllowanceFile({
	path,
	bytes,
	hashDigit,
	references = [],
	callers = [],
}: {
	path: string
	bytes: number
	hashDigit: string
	references?: string[]
	callers?: string[]
}): InspectionRepositoryMapFile {
	return {
		path,
		hash: hashDigit.repeat(64),
		bytes,
		lines: 1,
		language: "typescript",
		symbols: [{ name: path.replace(".ts", ""), kind: "function", line: 1, endLine: 1, exported: true }],
		references,
		callers,
		unresolved: [],
		calls: [],
		routes: [],
		jobs: [],
		queries: [],
	}
}

test("a changed module pick preserves deleted files but omits deselected files still in the tree", () => {
	// Omit one file still in the tree and remove another from the repository.
	const current = readTestMap(new Map([["new", "hello"]]))
	const changedModulePickInput = {
		...readInput,
		previous: { ...previousRead, fileNoteVersion: 1 },
		selection: "changed",
		current,
		unreadPaths: new Set(["two"]),
		policyAdditions: new Set(["new"]),
	}
	const readDecision = decideInspectionRead({ ...changedModulePickInput, usesFileNotes: true })
	expect(readDecision.removed).toEqual(["one"])
	expect(readDecision.changedBytes).toBe(3)
	expect(readDecision.reasons).not.toContain("selection")

	// expect the same on a model without file notes, and a full read of the changed pick only if the last read left none
	expect(decideInspectionRead(changedModulePickInput).reasons).not.toContain("selection")
	expect(decideInspectionRead({ ...changedModulePickInput, previous: previousRead }).reasons).toContain("selection")
})
