// Use the same snapshot and stored identities for comparison and evidence merge tests.
import type { InspectionFindingStatus } from "@carlnotes/contracts/inspectionFindings"
import type { InspectionRecheckResult } from "./inspectionCheckpoint"
import {
	type InspectionFindingChanges,
	type InspectionFindingChangesOptions,
	type InspectionFindingMarks,
	type StoredInspectionFinding,
	toInspectionFindingChanges,
} from "./inspectionFindingChanges"
import { readSymbolLines, toInspectionFindingFingerprint, toSymbolLinesHash } from "./inspectionFindingFingerprint"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

// Keep an omitted path in the tree so a skipped file cannot look deleted.
const ORDERS_TEXT = "export function listOrders() {\n  return orders.map(load)\n}"
const SNAPSHOT_FILES = new Map([["api/orders.ts", ORDERS_TEXT]])
const TREE_PATHS = new Set(["api/orders.ts", "vendor/big.ts"])
export const ORDERS_HASH = toSymbolLinesHash(
	readSymbolLines({ fileText: ORDERS_TEXT, symbolName: "listOrders", startLine: 1, endLine: 3 }),
)

// Place the read between the two owner marks.
export const INSPECTION = { id: "inspection-2", commitSha: "abc1234ffff", startedAt: new Date("2026-12-02T12:00:00Z") }

// Recompute the fingerprint after applying the test’s location changes.
export function toReport(fields: Partial<VerifiedInspectionFinding> = {}): VerifiedInspectionFinding {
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

// Match the report by identity while simulating an older source hash.
export function toStored(
	status: InspectionFindingStatus,
	fields: Partial<StoredInspectionFinding> = {},
): StoredInspectionFinding {
	const { fingerprint, filePath, symbolName, findingType, startLine, endLine } = toReport({
		...fields,
		subject: undefined,
	})
	const identity = { fingerprint, filePath, symbolName, findingType, startLine, endLine }
	return { id: "stored-1", status, ...identity, symbolLinesHash: "old-hash", isNotInspected: false, ...fields }
}

// Keep owner marks and recheck evidence independent of interim publication.
export function toChanges({
	storedFindings = [],
	reports = [],
	recheckResults = {},
	marks = {},
	preserveUnjudged = false,
	interim = false,
	...comparisonOptions
}: {
	storedFindings?: StoredInspectionFinding[]
	reports?: VerifiedInspectionFinding[]
	recheckResults?: Record<string, InspectionRecheckResult>
	marks?: Record<string, InspectionFindingMarks>
	preserveUnjudged?: boolean
	interim?: boolean
} & Pick<
	InspectionFindingChangesOptions,
	"unfinishedSubjects" | "lastMergedFindings" | "repeatedQueries"
>): InspectionFindingChanges {
	return toInspectionFindingChanges({
		inspection: INSPECTION,
		interim,
		withoutComparison: interim,
		preserveUnjudged,
		...comparisonOptions,
		storedFindings,
		marksByFindingId: new Map(Object.entries(marks)),
		reports,
		recheckResults,
		snapshotFiles: SNAPSHOT_FILES,
		treePaths: TREE_PATHS,
	})
}

// Assert zero changes for every status the test leaves out.
export function toCounts(counts: Partial<InspectionFindingChanges["counts"]>): InspectionFindingChanges["counts"] {
	return { newCount: 0, fixedCount: 0, stillOpenCount: 0, reopenedCount: 0, ...counts }
}
