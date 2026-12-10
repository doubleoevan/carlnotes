// the rechecks over a stubbed model: a gone file or symbol makes no call, a file outside the snapshot stores no result,
// a cut read is stored as cut, a top-level finding always makes a call, fixed unverified findings go first, the limit
// leaves the rest unchecked, a retry repeats no stored call, and no call binds a tool

import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import * as monitoring from "@carlnotes/server/monitoring"
import {
	createMemoryCheckpointStore,
	type InspectionCheckpointStore,
	type InspectionRechecks,
	toFreshInspectionFindingPass,
} from "./inspectionCheckpoint"
import { guidanceEvidence, prepareInspectionGuidance } from "./inspectionGuidance"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import { type RecheckableInspectionFinding, recheckInspectionFindings } from "./recheckInspectionFindings"

// a short file that still names its symbol, a long file that names it every 100 lines, and the commit's tree, which
// holds a file the snapshot left out
const ORDERS_TEXT = "export function listOrders() {\n  return orders.map(load)\n}"
const LONG_TEXT = Array.from({ length: 1000 }, (_, i) => (i % 100 === 0 ? `function loadAll() {}` : `line ${i}`)).join(
	"\n",
)
const SNAPSHOT_FILES = new Map([
	["api/orders.ts", ORDERS_TEXT],
	["api/long.ts", LONG_TEXT],
])
const TREE_ENTRIES = [...SNAPSHOT_FILES.keys(), "vendor/big.ts"].map((path) => ({ path, size: 10 }))

// each request the stubbed model was sent, and the status it returns
let sentRequests: Record<string, unknown>[]
let mechanismStatus: "present" | "absent"

// the stubbed model, and the error reports
beforeEach(() => {
	sentRequests = []
	mechanismStatus = "present"

	// each request returns the test's status
	stubInspectModel(async (request) => {
		sentRequests.push(request)
		return toStubTextTurn(JSON.stringify({ mechanismStatus, severity: "high", isOnHotPath: true }))
	})
	spyOn(monitoring, "reportError").mockImplementation(() => undefined)
})

// put every spy back
afterEach(() => {
	mock.restore()
})

// a stored finding in a file, with a symbol and a status
function toStoredInspectionFinding(
	id: string,
	fields: Partial<RecheckableInspectionFinding> = {},
): RecheckableInspectionFinding {
	return {
		id,
		fingerprint: `fingerprint-${id}`,
		status: "open",
		filePath: "api/orders.ts",
		symbolName: "listOrders",
		findingType: "unboundedFanOut",
		startLine: 1,
		endLine: 3,
		mechanism: "Loads every order at once.",
		severity: "medium",
		isOnHotPath: false,
		...fields,
	}
}

// a store whose checkpoint holds an ended pass with no reports and the architecture read with its shared limit
async function toCheckpointStore(
	sharedLimitDollars = 10,
	rechecks: InspectionRechecks | null = null,
): Promise<InspectionCheckpointStore> {
	const checkpointStore = createMemoryCheckpointStore()
	const pass = { ...toFreshInspectionFindingPass(100), ending: { status: "finished" as const, riskPlaces: [] } }
	const architecture = {
		read: { components: [], edges: [], groups: [], riskPlaces: [] },
		dollars: 0,
		sharedLimitDollars,
	}
	await checkpointStore.write({ pass, architecture, rechecks }, 0)
	return checkpointStore
}

// the rechecks of the stored findings over the test's snapshot
function recheckStoredInspectionFindings(
	storedFindings: RecheckableInspectionFinding[],
	checkpointStore: InspectionCheckpointStore,
): ReturnType<typeof recheckInspectionFindings> {
	return recheckInspectionFindings({
		reservedCents: 52500,
		inspectionKind: "performance",
		snapshotFiles: SNAPSHOT_FILES,
		treeEntries: TREE_ENTRIES,
		storedFindings,
		checkpointStore,
	})
}

test("at the spending limit a recheck reuses saved guidance but never starts a paid refresh", async () => {
	// The previous accuracy pass spent the entire allowance.
	const inspectionFinding = toStoredInspectionFinding("retained", { fixGuidance: "Add a page limit" })
	const evidenceDigest = guidanceEvidence(SNAPSHOT_FILES, inspectionFinding).digest
	const options = {
		reservedCents: 53000,
		inspectionKind: "performance" as const,
		snapshotFiles: SNAPSHOT_FILES,
		treeEntries: TREE_ENTRIES,
		storedFindings: [{ ...inspectionFinding, evidenceDigest }],
	}
	const atLimit = (): Promise<InspectionCheckpointStore> =>
		toCheckpointStore(10, {
			limitDollars: 10,
			spentDollars: 10,
			results: { retained: { mechanismStatus: "present", isCut: false } },
		})

	// A fresh checkpoint can copy the matching text without another charge.
	const checkpointStore = await atLimit()
	await prepareInspectionGuidance({ ...options, checkpointStore })
	const saved = await checkpointStore.read()
	expect(saved?.rechecks?.results.retained?.fixGuidance).toBe(inspectionFinding.fixGuidance)
	expect(saved?.guidanceDollars).toBe(0)

	// A changed implementation still requires paid review.
	await expect(
		prepareInspectionGuidance({
			...options,
			checkpointStore: await atLimit(),
			storedFindings: [{ ...inspectionFinding, evidenceDigest: "stale" }],
		}),
	).rejects.toThrow("allowance exhausted")
	expect(sentRequests).toHaveLength(0)
})

test("an identical signed-off issue is checked locally, while stale evidence and fix claims get fresh reviews", async () => {
	mechanismStatus = "absent"
	const inspectionFinding = toStoredInspectionFinding("retained", { fixGuidance: "Add a page limit" })
	const digest = guidanceEvidence(SNAPSHOT_FILES, inspectionFinding).digest
	const results = await recheckInspectionFindings({
		reservedCents: 53000,
		inspectionKind: "performance",
		snapshotFiles: SNAPSHOT_FILES,
		treeEntries: TREE_ENTRIES,
		unchangedFiles: new Set([inspectionFinding.filePath]),
		checkpointStore: await toCheckpointStore(),
		storedFindings: [
			{ ...inspectionFinding, evidenceDigest: digest },
			{ ...inspectionFinding, id: "edited", evidenceDigest: "stale" },
			{ ...inspectionFinding, id: "check", status: "fixedUnverified", evidenceDigest: digest },
		],
	})
	expect(sentRequests).toHaveLength(2)
	expect(results.retained?.mechanismStatus).toBe("present")
	expect(results.edited?.mechanismStatus).toBe("absent")
	expect(results.check?.mechanismStatus).toBe("absent")
})
test("a gone file and a gone symbol are absent with no call, and a file outside the snapshot stores no result", async () => {
	// a file the tree no longer holds, a file that no longer names the symbol, and a file the snapshot left out
	const results = await recheckStoredInspectionFindings(
		[
			toStoredInspectionFinding("goneFile", { filePath: "api/deleted.ts", symbolName: "removedFunction" }),
			toStoredInspectionFinding("moved", { filePath: "api/beforeRename.ts" }),
			toStoredInspectionFinding("movedSymbol", { symbolName: "loadAll" }),
			toStoredInspectionFinding("goneSymbol", { symbolName: "OrderService.listInvoices" }),
			toStoredInspectionFinding("notInspected", { filePath: "vendor/big.ts" }),
		],
		await toCheckpointStore(),
	)

	// two absent results with no call, and none for the file outside the snapshot
	expect(results).toEqual({
		goneFile: { mechanismStatus: "absent", isCut: false },
		goneSymbol: { mechanismStatus: "absent", isCut: false },
	})
	expect(sentRequests).toHaveLength(0)
})

test("a cut read is stored as cut, a top-level finding makes a call, and no call binds a tool", async () => {
	// a symbol named on ten lines of a long file, and a top-level finding past its file's end
	mechanismStatus = "absent"
	const results = await recheckStoredInspectionFindings(
		[
			toStoredInspectionFinding("long", { filePath: "api/long.ts", symbolName: "loadAll" }),
			toStoredInspectionFinding("module", { symbolName: "<module>", startLine: 2, endLine: 40 }),
		],
		await toCheckpointStore(),
	)

	// both made a call, and only the long file's read was cut
	expect(results).toEqual({
		long: { mechanismStatus: "absent", severity: "high", isOnHotPath: true, isCut: true },
		module: { mechanismStatus: "absent", severity: "high", isOnHotPath: true, isCut: false },
	})
	expect(sentRequests).toHaveLength(2)
	expect(sentRequests.every((request) => request.tools === undefined && request.output_config)).toBe(true)
})

test("fixed unverified findings go first, and the limit leaves the rest unchecked with nothing failed", async () => {
	// a limit that one call reaches, and an open finding listed before a fixed unverified one
	const checkpointStore = await toCheckpointStore(0.000_001)
	const results = await recheckStoredInspectionFindings(
		[toStoredInspectionFinding("open"), toStoredInspectionFinding("fixedUnverified", { status: "fixedUnverified" })],
		checkpointStore,
	)

	// the fixed unverified finding was rechecked, and the open one was left at the limit
	expect(Object.keys(results)).toEqual(["fixedUnverified"])
	expect(sentRequests).toHaveLength(1)
	expect((await checkpointStore.read())?.rechecks?.spentDollars).toBeGreaterThan(0)
})

test("a retry repeats no stored call, and fixed and dismissed findings are not rechecked", async () => {
	// a stored result from an earlier attempt
	const storedResult = { mechanismStatus: "present" as const, isCut: false }
	const checkpointStore = await toCheckpointStore(10, {
		limitDollars: 10,
		spentDollars: 1,
		results: { done: storedResult },
	})
	const results = await recheckStoredInspectionFindings(
		[
			toStoredInspectionFinding("done"),
			toStoredInspectionFinding("fixed", { status: "fixed" }),
			toStoredInspectionFinding("dismissed", { status: "dismissed" }),
		],
		checkpointStore,
	)

	// the stored result is returned with no call
	expect(results).toEqual({ done: storedResult })
	expect(sentRequests).toHaveLength(0)
})
