// the comparison's table with no database: each cell of design.md D15, the present and absent results by status, a
// finding left unchecked, a cut read, a mark fixed after the start, a file outside the snapshot, a report under a
// shorter name, a moved file, a top-level finding, and a dismissed finding's mentions
import { describe, expect, test } from "bun:test"
import type { InspectionFindingStatus } from "@carlnotes/contracts/inspectionFindings"
import type { InspectionRecheckResult } from "./inspectionCheckpoint"
import {
	type InspectionFindingChanges,
	type InspectionFindingMarks,
	type StoredInspectionFinding,
	toInspectionFindingChanges,
} from "./inspectionFindingChanges"
import { readSymbolLines, toInspectionFindingFingerprint, toSymbolLinesHash } from "./inspectionFindingFingerprint"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

// a snapshot of one file, and the commit's tree, which also holds a file the snapshot left out
const ORDERS_TEXT = "export function listOrders() {\n  return orders.map(load)\n}"
const SNAPSHOT_FILES = new Map([["api/orders.ts", ORDERS_TEXT]])
const TREE_PATHS = new Set(["api/orders.ts", "vendor/big.ts"])
const ORDERS_HASH = toSymbolLinesHash(
	readSymbolLines({ fileText: ORDERS_TEXT, symbolName: "listOrders", startLine: 1, endLine: 3 }),
)

// the Inspection, started on December 2
const INSPECTION = { id: "inspection-2", commitSha: "abc1234ffff", startedAt: new Date("2026-12-02T12:00:00Z") }

// a report of a symbol in a file
function toReport(fields: Partial<VerifiedInspectionFinding> = {}): VerifiedInspectionFinding {
	const report = {
		filePath: "api/orders.ts",
		symbolName: "listOrders",
		findingType: "unboundedFanOut" as const,
		startLine: 1,
		endLine: 3,
		focusLine: 2,
		mechanism: "Loads every order at once.",
		fix: "Page the orders.",
		impact: "high" as const,
		severity: "high" as const,
		isOnHotPath: true,
		subject: "concurrencyAndJobs" as const,
		fixEffort: "small" as const,
		fixSketch: null,
		...fields,
	}
	return { ...report, fingerprint: toInspectionFindingFingerprint({ inspectionKind: "performance", ...report }) }
}

// a stored finding with a status, whose fingerprint is its report's
function toStored(
	status: InspectionFindingStatus,
	fields: Partial<StoredInspectionFinding> = {},
): StoredInspectionFinding {
	const { fingerprint, filePath, symbolName, findingType, startLine, endLine } = toReport(fields)
	const identity = { fingerprint, filePath, symbolName, findingType, startLine, endLine }
	return { id: "stored-1", status, ...identity, symbolLinesHash: "old-hash", isNotInspected: false, ...fields }
}

// the table's changes over stored findings, reports, recheck results, and marks
function toChanges({
	storedFindings = [],
	reports = [],
	recheckResults = {},
	marks = {},
	preserveUnjudged = false,
	interim = false,
}: {
	storedFindings?: StoredInspectionFinding[]
	reports?: VerifiedInspectionFinding[]
	recheckResults?: Record<string, InspectionRecheckResult>
	marks?: Record<string, InspectionFindingMarks>
	preserveUnjudged?: boolean
	interim?: boolean
}): InspectionFindingChanges {
	return toInspectionFindingChanges({
		inspection: INSPECTION,
		interim,
		withoutComparison: interim,
		preserveUnjudged,
		storedFindings,
		marksByFindingId: new Map(Object.entries(marks)),
		reports,
		recheckResults,
		snapshotFiles: SNAPSHOT_FILES,
		treePaths: TREE_PATHS,
	})
}

// the counts with the ones given, and zero for the rest
function toCounts(counts: Partial<InspectionFindingChanges["counts"]>): InspectionFindingChanges["counts"] {
	return { newCount: 0, fixedCount: 0, stillOpenCount: 0, reopenedCount: 0, ...counts }
}

// the recheck results of the one stored finding
const PRESENT = { "stored-1": { mechanismStatus: "present" as const, isCut: false } }
const ABSENT = { "stored-1": { mechanismStatus: "absent" as const, isCut: false } }
const CUT_ABSENT = { "stored-1": { mechanismStatus: "absent" as const, isCut: true } }

// a mark fixed on December 1, before the start, and one on December 3, after it, and a fix confirmed at def5678
const MARKED_BEFORE = { "stored-1": { markedFixedAt: new Date("2026-12-01T09:00:00Z"), fixedCommitSha: null } }
const MARKED_AFTER = { "stored-1": { markedFixedAt: new Date("2026-12-03T09:00:00Z"), fixedCommitSha: null } }
const FIXED_AT = { "stored-1": { markedFixedAt: null, fixedCommitSha: "def5678aaaa" } }

describe("a report no stored row holds", () => {
	test("is inserted as open and counted new, with its lines' hash and a reported event", () => {
		const changes = toChanges({ reports: [toReport()] })
		expect(changes.inserts).toEqual([
			expect.objectContaining({ symbolName: "listOrders", symbolLinesHash: ORDERS_HASH }),
		])
		expect(changes.events).toEqual([{ findingId: changes.inserts[0]?.id ?? "", kind: "reported", reason: null }])
		expect(changes.counts).toEqual(toCounts({ newCount: 1 }))
	})

	test("an interim report keeps the same identity for an unambiguous shorter symbol", () => {
		// A second row would take precedence over the original fingerprint in the final comparison.
		const stored = toStored("open", { symbolName: "OrderService.listOrders" })
		const interim = toChanges({ storedFindings: [stored], reports: [toReport()], interim: true })
		expect(interim.inserts).toEqual([])
		expect(interim.updates).toMatchObject([{ id: stored.id, fields: { symbolName: stored.symbolName } }])
		expect(interim.events).toEqual([])
	})

	test("is the stored row if it names the stored symbol under a shorter name", () => {
		const stored = toStored("open", { symbolName: "OrderService.listOrders" })
		const changes = toChanges({ storedFindings: [stored], reports: [toReport()] })
		expect(changes.inserts).toEqual([])
		expect(changes.updates).toEqual([
			{ id: "stored-1", fields: expect.objectContaining({ symbolName: "OrderService.listOrders", isLastSeen: true }) },
		])
		expect(changes.counts).toEqual(toCounts({ stillOpenCount: 1 }))
	})
})

describe("an open or reopened finding", () => {
	test.each(["open", "reopened"] as const)("%s reported again stays, with last seen updated", (status) => {
		const changes = toChanges({ storedFindings: [toStored(status)], reports: [toReport()] })
		expect(changes.updates).toEqual([
			{ id: "stored-1", fields: expect.objectContaining({ isLastSeen: true, symbolLinesHash: ORDERS_HASH }) },
		])
		expect(changes.updates[0]?.fields.status).toBeUndefined()
		expect(changes.counts).toEqual(toCounts({ stillOpenCount: 1 }))
	})

	test.each(["open", "reopened"] as const)(
		"%s rechecked present, cut absent, or unchecked keeps its status",
		(status) => {
			for (const recheckResults of [PRESENT, CUT_ABSENT, {}]) {
				const changes = toChanges({ storedFindings: [toStored(status)], recheckResults })
				expect(changes.updates).toEqual([])
				expect(changes.counts).toEqual(toCounts({ stillOpenCount: 1 }))
			}
		},
	)

	test("rechecked absent is set fixed with a confirmed fix", () => {
		const changes = toChanges({ storedFindings: [toStored("open")], recheckResults: ABSENT })
		expect(changes.updates).toEqual([{ id: "stored-1", fields: { status: "fixed" } }])
		expect(changes.events).toEqual([{ findingId: "stored-1", kind: "confirmedFixed", reason: null }])
		expect(changes.counts).toEqual(toCounts({ fixedCount: 1 }))
	})
})

describe("a fixed unverified finding", () => {
	// the note of a mark fixed on December 1 that is still present at the Inspection's commit
	const reason = "marked fixed on 2026-12-01, still present at abc1234"

	test("reported again is reopened with its note", () => {
		const changes = toChanges({
			storedFindings: [toStored("fixedUnverified")],
			reports: [toReport()],
			marks: MARKED_BEFORE,
		})
		expect(changes.updates).toEqual([
			{ id: "stored-1", fields: expect.objectContaining({ status: "reopened", note: reason, isLastSeen: true }) },
		])
		expect(changes.events).toEqual([{ findingId: "stored-1", kind: "reopened", reason }])
		expect(changes.counts).toEqual(toCounts({ reopenedCount: 1 }))
	})

	test("rechecked present is reopened, absent is fixed, and cut absent or unchecked is in no count", () => {
		// present reopens with the same note
		const stored = [toStored("fixedUnverified")]
		const present = toChanges({ storedFindings: stored, recheckResults: PRESENT, marks: MARKED_BEFORE })
		expect(present.updates).toEqual([{ id: "stored-1", fields: { status: "reopened", note: reason } }])

		// absent fixes it, and a cut read or no result leaves it alone
		expect(toChanges({ storedFindings: stored, recheckResults: ABSENT }).counts).toEqual(toCounts({ fixedCount: 1 }))
		for (const recheckResults of [CUT_ABSENT, {}]) {
			const changes = toChanges({ storedFindings: stored, recheckResults, marks: MARKED_BEFORE })
			expect(changes).toEqual({ inserts: [], updates: [], events: [], counts: toCounts({}) })
		}
	})

	test("marked fixed after the Inspection started stays, in no count, reported or rechecked", () => {
		// a member's mark during the Inspection is not overwritten either way
		const stored = [toStored("fixedUnverified")]
		const reported = toChanges({ storedFindings: stored, reports: [toReport()], marks: MARKED_AFTER })
		const rechecked = toChanges({ storedFindings: stored, recheckResults: ABSENT, marks: MARKED_AFTER })
		for (const changes of [reported, rechecked]) {
			expect(changes).toEqual({ inserts: [], updates: [], events: [], counts: toCounts({}) })
		}
	})
})

describe("a fixed or dismissed finding", () => {
	test("fixed reported again is reopened with the commit it was fixed at, and not reported stays fixed", () => {
		// the reopening's note names both commits
		const reopened = toChanges({ storedFindings: [toStored("fixed")], reports: [toReport()], marks: FIXED_AT })
		const reason = "fixed at def5678, back at abc1234"
		expect(reopened.events).toEqual([{ findingId: "stored-1", kind: "reopened", reason }])
		expect(reopened.counts).toEqual(toCounts({ reopenedCount: 1 }))

		// a fixed finding that is not reported is not touched
		const unreported = toChanges({ storedFindings: [toStored("fixed")], recheckResults: PRESENT })
		expect(unreported).toEqual({ inserts: [], updates: [], events: [], counts: toCounts({}) })
	})

	test("dismissed stays dismissed, with one mention for each change of its lines", () => {
		// changed lines are seen again, which marks the one mention, and the same lines are left alone
		const changed = toChanges({ storedFindings: [toStored("dismissed")], reports: [toReport()] })
		expect(changed.updates).toEqual([
			{ id: "stored-1", fields: expect.objectContaining({ isLastSeen: true, symbolLinesHash: ORDERS_HASH }) },
		])
		expect(changed.updates[0]?.fields.status).toBeUndefined()
		const unchanged = toStored("dismissed", { symbolLinesHash: ORDERS_HASH })
		expect(toChanges({ storedFindings: [unchanged], reports: [toReport()] }).updates).toEqual([])
		expect(changed.counts).toEqual(toCounts({}))
	})
})

describe("a stored finding's file", () => {
	test("in the tree but not the snapshot keeps its status with the mark, in no count, until the snapshot holds it", () => {
		// marked not inspected, with no recheck result and no count
		const outside = toStored("open", { filePath: "vendor/big.ts" })
		const marked = toChanges({ storedFindings: [outside] })
		expect(marked.updates).toEqual([{ id: "stored-1", fields: { isNotInspected: true } }])
		expect(marked.counts).toEqual(toCounts({}))

		// the mark clears once the snapshot holds the file again
		const back = toStored("open", { isNotInspected: true })
		expect(toChanges({ storedFindings: [back] }).updates).toEqual([
			{ id: "stored-1", fields: { isNotInspected: false } },
		])
	})

	test("a partial read updates coverage without judging an unchecked finding", () => {
		const omitted = toStored("open", { filePath: "vendor/big.ts" })
		const included = toStored("open", { isNotInspected: true })
		// Check both directions without inferring a status or count.
		for (const inspectionFinding of [omitted, included]) {
			const changes = toChanges({ storedFindings: [inspectionFinding], preserveUnjudged: true })
			expect(changes.updates).toEqual([
				{ id: inspectionFinding.id, fields: { isNotInspected: !inspectionFinding.isNotInspected } },
			])
			expect(changes.events).toEqual([])
			expect(changes.counts).toEqual(toCounts({}))
		}
	})

	test("moved gives one fixed row and one new row", () => {
		// the stored row's file is gone from the tree, and the report names the new path
		const moved = toStored("open", { filePath: "api/legacy/orders.ts" })
		const changes = toChanges({ storedFindings: [moved], reports: [toReport()], recheckResults: ABSENT })
		expect(changes.counts).toEqual(toCounts({ newCount: 1, fixedCount: 1 }))
		expect(changes.inserts).toHaveLength(1)
	})

	test("a top-level finding is compared by its fingerprint like any other", () => {
		// a reported `<module>` finding is still open, and one rechecked absent is fixed
		const moduleFields = { symbolName: "<module>", startLine: 1, endLine: 2, focusLine: 1 }
		const stored = [toStored("open", moduleFields)]
		expect(toChanges({ storedFindings: stored, reports: [toReport(moduleFields)] }).counts).toEqual(
			toCounts({ stillOpenCount: 1 }),
		)
		expect(toChanges({ storedFindings: stored, recheckResults: ABSENT }).counts).toEqual(toCounts({ fixedCount: 1 }))
	})
})
