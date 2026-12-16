// the rechecks over a stubbed model: a gone file or symbol makes no call, a file outside the snapshot stores no result,
// a cut read is stored as cut, a top-level finding always makes a call, fixed unverified findings go first, the limit
// leaves the rest unchecked, a retry repeats no stored call, no call binds a tool, and Security rechecks keep half the
// allowance, go to findings with a changed cited file first and read the changed files beside the finding's file

import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import * as monitoring from "@carlnotes/server/monitoring"
import {
	type InspectionCheckpointStore,
	type InspectionRechecks,
	toFreshInspectionFindingPass,
} from "./inspectionCheckpoint"
import { guidanceEvidence, prepareInspectionGuidance } from "./inspectionGuidance"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import {
	hasCompleteRechecks,
	type RecheckableInspectionFinding,
	recheckInspectionFindings,
} from "./recheckInspectionFindings"
import { toTestCheckpointStore } from "./repositoryReaderTestFixtures"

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
let mechanismStatus: "present" | "absent" | "uncertain"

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
	spyOn(monitoring, "reportErrorName").mockImplementation(() => undefined)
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
	const pass = { ...toFreshInspectionFindingPass(100), ending: { status: "finished" as const, riskPlaces: [] } }
	return toTestCheckpointStore({ pass, sharedLimitDollars, rechecks })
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

	// leave stale guidance unconfirmed without preventing comparison
	const changed = {
		...options,
		checkpointStore: await atLimit(),
		storedFindings: [{ ...inspectionFinding, evidenceDigest: "stale" }],
	}
	await prepareInspectionGuidance(changed)
	expect(await hasCompleteRechecks(changed)).toBe(false)
	expect((await changed.checkpointStore.read())?.rechecks?.results.retained?.fixGuidance).toBeUndefined()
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

for (const inspectionKind of ["performance", "quality"] as const) {
	test(`${inspectionKind} skips a failed recheck and keeps the next result`, async () => {
		// fail only the first request after the provider retries
		const checkpointStore = await toCheckpointStore()
		const storedFindings = [toStoredInspectionFinding("first"), toStoredInspectionFinding("second")]
		const options = {
			inspectionKind,
			storedFindings,
			checkpointStore,
			reservedCents: 53000,
			snapshotFiles: SNAPSHOT_FILES,
			treeEntries: TREE_ENTRIES,
		}
		stubInspectModel(async (request) => {
			sentRequests.push(request)
			if (sentRequests.length === 1) {
				throw Object.assign(new Error("service unavailable"), { status: 503 })
			}
			return toStubTextTurn(JSON.stringify({ mechanismStatus: "absent", severity: "low", isOnHotPath: false }))
		})

		// an unchecked issue keeps its previous status
		const results = await recheckInspectionFindings(options)
		expect(results.first).toBeUndefined()
		expect(results.second?.mechanismStatus).toBe("absent")
		expect(await hasCompleteRechecks(options)).toBe(false)
	})

	test(`${inspectionKind} publishes only confirmed findings after invalid and missing guidance`, async () => {
		// let the model reject some reports while signing off the last one
		const checkpointStore = await toCheckpointStore()
		const checkpoint = await checkpointStore.read()
		if (!checkpoint) {
			throw new Error("Missing test checkpoint")
		}
		checkpoint.pass.findings = ["unreadable", "blank", "rejected", "accepted"].map((fingerprint) => ({
			...toStoredInspectionFinding(fingerprint),
			fingerprint,
			focusLine: 2,
			impact: "medium",
			fix: "Page the orders.",
			subject: "concurrencyAndJobs",
			fixEffort: "small",
			fixSketch: null,
		}))
		await checkpointStore.write(checkpoint, 0)
		const replies = [
			"bad JSON",
			'{"confirmed":true,"guidance":" "}',
			'{"confirmed":false,"guidance":""}',
			'{"confirmed":true,"guidance":"Page orders"}',
		]
		stubInspectModel(async () => toStubTextTurn(replies.shift() ?? ""))
		const options = {
			inspectionKind,
			storedFindings: [],
			checkpointStore,
			reservedCents: 53000,
			snapshotFiles: SNAPSHOT_FILES,
			treeEntries: TREE_ENTRIES,
		}

		// charge each paid response once and keep the partial flag through a retry
		await prepareInspectionGuidance(options)
		const saved = await checkpointStore.read()
		expect(saved?.pass.findings.map((finding) => finding.fingerprint)).toEqual(["accepted"])
		expect(saved?.pass.findings[0]?.fixGuidance).toBe("Page orders")
		expect(await hasCompleteRechecks(options)).toBe(false)

		// a retry charges nothing more
		const cost = saved?.guidanceDollars
		expect(cost).toBeGreaterThan(0)
		await prepareInspectionGuidance(options)
		expect((await checkpointStore.read())?.guidanceDollars).toBe(cost)
	})
}

test("access and checkpoint failures still interrupt rechecks", async () => {
	// require an authorized provider before continuing
	const store = await toCheckpointStore()
	const findings = [toStoredInspectionFinding("one"), toStoredInspectionFinding("two")]
	stubInspectModel(async () => {
		throw Object.assign(new Error("authorization failed"), { status: 401 })
	})
	await expect(recheckStoredInspectionFindings(findings, store)).rejects.toThrow("authorization failed")

	// a failed write must go through the normal retry path
	stubInspectModel(async () =>
		toStubTextTurn(JSON.stringify({ mechanismStatus: "present", severity: "low", isOnHotPath: false })),
	)
	store.write = async () => {
		throw Object.assign(new Error("save failed"), { status: 503 })
	}
	await expect(recheckStoredInspectionFindings(findings, store)).rejects.toThrow("save failed")
})

test("a retry accounts for guidance already paid before dispatching another recheck", async () => {
	// one earlier confirmation used the last of the shared budget
	const store = await toCheckpointStore(1)
	const checkpoint = await store.read()
	if (!checkpoint) {
		throw new Error("Missing test checkpoint")
	}
	await store.write({ ...checkpoint, guidanceDollars: 1 }, 0)

	// preserve the open issue and still apply a local check that needs no model
	const results = await recheckStoredInspectionFindings(
		[toStoredInspectionFinding("open"), toStoredInspectionFinding("gone", { filePath: "gone.ts", symbolName: "gone" })],
		store,
	)
	expect(sentRequests).toHaveLength(0)
	expect(results.open).toBeUndefined()
	expect(results.gone?.mechanismStatus).toBe("absent")
})

test("Tech Stack does not require a model decision for a previously verified package", async () => {
	// A declaration can still exist when its old release is no longer reported.
	const checkpointStore = await toCheckpointStore()
	const options = {
		inspectionKind: "upgrades" as const,
		storedFindings: [toStoredInspectionFinding("package-review")],
		checkpointStore,
		reservedCents: 53000,
		snapshotFiles: SNAPSHOT_FILES,
		treeEntries: TREE_ENTRIES,
	}
	expect(await recheckInspectionFindings(options)).toEqual({})
	expect(await hasCompleteRechecks(options)).toBe(true)
	expect(sentRequests).toHaveLength(0)
})

test("a Security finding in an unchanged file keeps its local result, and a changed one keeps its limit", async () => {
	// a signed-off pattern finding off the hot path, in a file that did not change while another file did
	const inspectionFinding = toStoredInspectionFinding("pattern", {
		findingType: "regexDenialOfService",
		fixGuidance: "Bound the pattern",
	})
	const evidenceDigest = guidanceEvidence(SNAPSHOT_FILES, inspectionFinding).digest
	const recheckOptions = {
		reservedCents: 53000,
		inspectionKind: "security" as const,
		snapshotFiles: SNAPSHOT_FILES,
		treeEntries: TREE_ENTRIES,
		storedFindings: [{ ...inspectionFinding, evidenceDigest }],
	}

	// Security keeps the unchanged evidence with no call, like the other kinds
	const unchangedResults = await recheckInspectionFindings({
		...recheckOptions,
		unchangedFiles: new Set([inspectionFinding.filePath]),
		checkpointStore: await toCheckpointStore(),
	})
	expect(sentRequests).toHaveLength(0)
	expect(unchangedResults.pattern).toMatchObject({ mechanismStatus: "present", severity: "medium" })

	// a changed file calls the model with the Security prompt, and the result stays medium and off the hot path
	const changedResults = await recheckInspectionFindings({
		...recheckOptions,
		unchangedFiles: new Set(["api/long.ts"]),
		checkpointStore: await toCheckpointStore(),
	})
	expect(sentRequests).toHaveLength(1)
	expect(JSON.stringify(sentRequests[0])).toContain("an earlier Security inspection")
	expect(changedResults.pattern).toMatchObject({ mechanismStatus: "present", severity: "medium", isOnHotPath: false })
})

test("a Security recheck of an incremental read also reads the changed files beside the finding's file", async () => {
	// a handler that a changed route file imports, beside an unchanged file the handler does not touch
	const securitySnapshotFiles = new Map([
		["api/handler.ts", 'export function getRow(c) {\n  return loadRow(c.req.param("id"))\n}'],
		["api/routes.ts", 'import { getRow } from "./handler"\napp.get("/rows/:id", requireOwner, getRow)'],
		["api/unrelated.ts", "export const ignoredValue = 1"],
	])
	const inspectionFinding = toStoredInspectionFinding("access", {
		filePath: "api/handler.ts",
		symbolName: "getRow",
		findingType: "missingAuthorization",
	})
	const recheckOptions = {
		reservedCents: 53000,
		inspectionKind: "security" as const,
		snapshotFiles: securitySnapshotFiles,
		treeEntries: [...securitySnapshotFiles.keys()].map((path) => ({ path, size: 10 })),
		storedFindings: [inspectionFinding],
	}

	// an incremental read sends the changed route's lines with the handler's, and leaves the unrelated file out
	await recheckInspectionFindings({
		...recheckOptions,
		unchangedFiles: new Set(["api/unrelated.ts"]),
		checkpointStore: await toCheckpointStore(),
	})
	const incrementalRequest = JSON.stringify(sentRequests[0])
	expect(incrementalRequest).toContain("changed file api/routes.ts")
	expect(incrementalRequest).toContain("requireOwner")
	expect(incrementalRequest).not.toContain("ignoredValue")

	// a full read sends the handler's lines alone
	sentRequests.length = 0
	await recheckInspectionFindings({ ...recheckOptions, checkpointStore: await toCheckpointStore() })
	expect(JSON.stringify(sentRequests[0])).not.toContain("requireOwner")
})

test("Security rechecks keep half the allowance for new reports, and go to findings with a changed cited file first", async () => {
	// an older finding whose file did not change, listed before a finding whose file changed
	const unchangedFinding = toStoredInspectionFinding("unchanged", {
		filePath: "api/long.ts",
		symbolName: "loadAll",
		findingType: "queryInjection",
		startLine: 1,
		endLine: 1,
	})
	const changedFinding = toStoredInspectionFinding("changed", { findingType: "queryInjection" })
	const checkpointStore = await toCheckpointStore()
	await recheckInspectionFindings({
		reservedCents: 53000,
		inspectionKind: "security",
		snapshotFiles: SNAPSHOT_FILES,
		treeEntries: TREE_ENTRIES,
		unchangedFiles: new Set(["api/long.ts"]),
		storedFindings: [unchangedFinding, changedFinding],
		checkpointStore,
	})

	// the changed finding is rechecked first, and the rechecks may spend half of the $10 left after the architecture read
	expect(JSON.stringify(sentRequests[0])).toContain("listOrders")
	expect((await checkpointStore.read())?.rechecks?.limitDollars).toBe(5)
})

test("a config-only guard update rechecks unchanged work and an uncertain verdict cannot advance coverage", async () => {
	for (const findingType of ["unboundedModelSpend", "sharedWorkerPool"] as const) {
		const source = findingType === "sharedWorkerPool" ? "new Worker(queue)" : "generateText(options)"
		const snapshotFiles = new Map([
			["api/orders.ts", `function listOrders(){\n${source}\n}`],
			["proxy.yaml", "budget: 20\nworker: isolated"],
		])
		const stored = toStoredInspectionFinding("one", {
			findingType,
			qualityEvidence: { sites: [{ path: "api/orders.ts", line: 2 }] },
			fixGuidance: "Stale advice",
			evidenceDigest: "old",
		})
		for (const status of ["present", "absent", "uncertain"] as const) {
			mechanismStatus = status
			const checkpointStore = await toCheckpointStore()
			const options = {
				storedFindings: [stored],
				snapshotFiles,
				treeEntries: [...snapshotFiles.keys()].map((path) => ({ path, size: 10 })),
				checkpointStore,
				inspectionKind: "performance" as const,
				reservedCents: 52500,
				unchangedFiles: new Set(["api/orders.ts"]),
			}
			// run the recheck and load its checkpoint
			await recheckInspectionFindings(options)
			const result = (await checkpointStore.read())?.rechecks?.results.one
			expect(JSON.stringify(sentRequests.at(-1))).toContain("worker: isolated")
			expect(result?.mechanismStatus).toBe(status === "uncertain" ? undefined : status)
			expect(await hasCompleteRechecks(options)).toBe(status !== "uncertain")
			// verify the details of a present mechanism
			if (status === "present") {
				expect(result).toMatchObject({ severity: "high", isOnHotPath: true })
			}
		}
	}
})
