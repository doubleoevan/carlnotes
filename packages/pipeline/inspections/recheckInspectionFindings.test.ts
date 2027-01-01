import { expect, spyOn, test } from "bun:test"
import {
	type InspectionCheckpointStore,
	type InspectionRecheckResult,
	toFreshInspectionFindingPass,
} from "./inspectionCheckpoint"
import { toReport } from "./inspectionFindingChangeTestFixtures"
import { prepareInspectionGuidance } from "./inspectionGuidance"
import { guidanceEvidence } from "./inspectionGuidanceEvidence"
import { stubInspectModel, toStubTextTurn, toStubUsage } from "./inspectionModelTestStub"
import { InspectionOutage } from "./inspectionPassEnding"
import {
	recheckStoredInspectionFindings,
	SNAPSHOT_FILES,
	setUpRecheckModel,
	TREE_ENTRIES,
	toCheckpointStore,
	toStoredInspectionFinding,
} from "./inspectionRecheckTestFixtures"
import { PRIVATE_REPOSITORY } from "./packageRepositoryTestFixtures"
import * as readAvailableSource from "./readAvailableSource"
import { hasCompleteRechecks, recheckInspectionFindings } from "./recheckInspectionFindings"
import { toTestCheckpointStore } from "./repositoryReaderTestFixtures"
import { toTestSnapshotEvidence } from "./sourceReadTestFixtures"

const { sentRequests, recheckModel } = setUpRecheckModel()
test("at the spending limit a recheck reuses saved guidance but never starts a paid refresh", async () => {
	// The previous accuracy pass spent the entire allowance.
	const inspectionFinding = toStoredInspectionFinding("retained", { fixGuidance: "Add a page limit" })
	const evidenceDigest = guidanceEvidence(toTestSnapshotEvidence(SNAPSHOT_FILES), inspectionFinding).digest
	const options = {
		reservedCents: 53000,
		inspectionKind: "performance" as const,
		snapshotFiles: SNAPSHOT_FILES,
		repository: PRIVATE_REPOSITORY,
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
	recheckModel.mechanismStatus = "absent"
	const inspectionFinding = toStoredInspectionFinding("retained", { fixGuidance: "Add a page limit" })
	const digest = guidanceEvidence(toTestSnapshotEvidence(SNAPSHOT_FILES), inspectionFinding).digest
	const results = await recheckInspectionFindings({
		reservedCents: 53000,
		inspectionKind: "performance",
		snapshotFiles: SNAPSHOT_FILES,
		repository: PRIVATE_REPOSITORY,
		treeEntries: TREE_ENTRIES,
		fileChanges: { changedPaths: new Set(), unaffectedPaths: new Set([inspectionFinding.filePath]) },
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

test("a finding that the last Inspection left unverified gets a recheck that quotes the files beside its file", async () => {
	// a caller limits the list since the finding was last checked, in a file that the last read already knows. the
	// database file changed after that read, and six files are more than a recheck quotes
	const callerImport = 'import { listOrders } from "./orders"\n'
	const snapshotFiles = new Map([
		[
			"api/orders.ts",
			'import { database } from "./database"\nexport function listOrders(limit) {\n  return database.read(limit)\n}',
		],
		["api/database.ts", "export const database = { read: (limit) => limit }"],
		["api/routes.ts", `${callerImport}export const route = () => listOrders(50)`],
		...["second", "third", "fourth"].map((name): [string, string] => [
			`api/${name}.ts`,
			`${callerImport}listOrders(9)`,
		]),
		["api/unrelated.ts", "export const ignoredValue = 1"],
	])
	const inspectionFinding = toStoredInspectionFinding("unverified", { fixGuidance: "Add a page limit" })
	const recheckFinding = async (unverifiedFindingIds?: ReadonlySet<string>): Promise<InspectionRecheckResult[]> => {
		const { digest } = guidanceEvidence(toTestSnapshotEvidence(snapshotFiles), inspectionFinding)
		const results = await recheckInspectionFindings({
			reservedCents: 53000,
			inspectionKind: "security",
			snapshotFiles,
			repository: PRIVATE_REPOSITORY,
			treeEntries: [...snapshotFiles.keys()].map((filePath) => ({ path: filePath, size: 10 })),
			fileChanges: { changedPaths: new Set(["api/database.ts"]), unaffectedPaths: new Set(snapshotFiles.keys()) },
			unverifiedFindingIds,
			checkpointStore: await toCheckpointStore(),
			storedFindings: [{ ...inspectionFinding, evidenceDigest: digest }],
		})
		return Object.values(results)
	}

	// the same evidence is enough for a finding that the last Inspection checked, and it keeps its severity
	expect(await recheckFinding(new Set(["another"]))).toMatchObject([{ severity: "medium" }])
	expect(sentRequests).toHaveLength(0)

	// an unverified one goes to the model and gets the severity that the model finds. the file that changed comes first,
	// then the callers up to four files, and only the changed file is called changed
	expect(await recheckFinding(new Set(["unverified"]))).toMatchObject([{ severity: "high" }])
	expect(sentRequests).toHaveLength(1)
	const quotedFiles = JSON.stringify(sentRequests).match(/(?:changed file|file that may have changed) api\/\w+\.ts/g)
	expect(quotedFiles).toEqual([
		"changed file api/database.ts",
		"file that may have changed api/fourth.ts",
		"file that may have changed api/routes.ts",
		"file that may have changed api/second.ts",
	])
})

test("a finding that the pass merged into a report needs no recheck, unless a person marked it fixed", async () => {
	const storedFindings = [
		toStoredInspectionFinding("merged"),
		toStoredInspectionFinding("marked", { status: "fixedUnverified" }),
	]
	const report = toReport({ mergedFingerprints: storedFindings.map(({ fingerprint }) => fingerprint) })
	const checkpointStore = await toTestCheckpointStore({
		pass: { ...toFreshInspectionFindingPass(100), findings: [report] },
	})
	expect(await recheckStoredInspectionFindings(storedFindings, checkpointStore)).toMatchObject({
		marked: { mechanismStatus: "present" },
	})
	expect(sentRequests).toHaveLength(1)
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
	recheckModel.mechanismStatus = "absent"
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
	// a cent for the rechecks, which one call spends, and an open finding listed before a fixed unverified one
	stubInspectModel(async (request) => {
		sentRequests.push(request)
		const answer = { mechanismStatus: "present", severity: "high", isOnHotPath: true }
		return { ...toStubTextTurn(JSON.stringify(answer)), usage: toStubUsage(1000) }
	})
	const checkpointStore = await toCheckpointStore(0.01)
	const results = await recheckStoredInspectionFindings(
		[toStoredInspectionFinding("open"), toStoredInspectionFinding("fixedUnverified", { status: "fixedUnverified" })],
		checkpointStore,
		1501,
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
			repository: PRIVATE_REPOSITORY,
			treeEntries: TREE_ENTRIES,
		}
		stubInspectModel(async (request) => {
			sentRequests.push(request)
			if (sentRequests.length === 1) {
				throw Object.assign(new Error("service unavailable"), { status: 503 })
			}
			return toStubTextTurn(
				JSON.stringify({
					mechanismStatus: "absent",
					severity: "low",
					isOnHotPath: false,
					reason: "The local map replaces the reported direct network operation.",
					contradiction: { filePath: "api/orders.ts", line: 2, exactSourceLine: "return orders.map(load)" },
				}),
			)
		})

		// an unchecked issue keeps its previous status
		const results = await recheckInspectionFindings(options)
		expect(results.first).toBeUndefined()
		expect(results.second?.mechanismStatus).toBe("absent")
		expect(await hasCompleteRechecks(options)).toBe(false)
	})

	test(`${inspectionKind} retains unverified issues and excludes explicit rejections after missing guidance`, async () => {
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
			JSON.stringify({
				confirmed: false,
				guidance: "",
				reason: "The current map iterates over local values without the reported fetch.",
				contradiction: { filePath: "api/orders.ts", line: 2, exactSourceLine: "return orders.map(load)" },
			}),
			'{"confirmed":true,"guidance":"Page orders"}',
		]
		stubInspectModel(async () => toStubTextTurn(replies.shift() ?? ""))
		const options = {
			inspectionKind,
			storedFindings: [],
			checkpointStore,
			reservedCents: 53000,
			snapshotFiles: SNAPSHOT_FILES,
			repository: PRIVATE_REPOSITORY,
			treeEntries: TREE_ENTRIES,
		}

		// charge each paid response once and keep the partial flag through a retry
		await prepareInspectionGuidance(options)
		const saved = await checkpointStore.read()
		expect(saved?.pass.findings.map((finding) => finding.fingerprint)).toEqual(["unreadable", "blank", "accepted"])
		expect(saved?.pass.findings.at(-1)?.fixGuidance).toBe("Page orders")
		expect(await hasCompleteRechecks(options)).toBe(false)

		// a retry charges nothing more
		const cost = saved?.guidanceDollars
		expect(cost).toBeGreaterThan(0)
		await prepareInspectionGuidance(options)
		expect((await checkpointStore.read())?.guidanceDollars).toBe(cost)
	})
}

// what a provider throws that can't answer now. its client wraps the refusal of an account without credit
const UNAVAILABLE_PROVIDER_ERRORS = [
	...[401, 403, 429, 503].map((status) => Object.assign(new Error(`status ${status}`), { status })),
	new Error("missing credit", { cause: new Error("Inspection route rejected") }),
]
for (const providerError of UNAVAILABLE_PROVIDER_ERRORS) {
	test(`durable rechecks wait for provider recovery on ${providerError.message} and retain paid siblings`, async () => {
		const store = await toCheckpointStore()
		store.flush = async () => {}
		const findings = [toStoredInspectionFinding("first"), toStoredInspectionFinding("second")]
		let calls = 0
		// Fail just one call after dispatch retries. The other result must survive the wait.
		stubInspectModel(async () => {
			if (++calls === 1) {
				throw providerError
			}
			return toStubTextTurn(
				JSON.stringify({
					mechanismStatus: "absent",
					severity: "low",
					isOnHotPath: false,
					reason: "The local map replaces the reported direct network operation.",
					contradiction: { filePath: "api/orders.ts", line: 2, exactSourceLine: "return orders.map(load)" },
				}),
			)
		})
		// Resume only the missing judgment.
		await expect(recheckStoredInspectionFindings(findings, store)).rejects.toBeInstanceOf(InspectionOutage)
		await recheckStoredInspectionFindings(findings, store)
		expect(calls).toBe(3)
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
	// one earlier confirmation used the last of what the reservation leaves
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
		1600,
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
		repository: PRIVATE_REPOSITORY,
		treeEntries: TREE_ENTRIES,
	}
	expect(await recheckInspectionFindings(options)).toEqual({})
	expect(await hasCompleteRechecks(options)).toBe(true)
	expect(sentRequests).toHaveLength(0)
})

test("the rechecks and the guidance read the snapshot for their Inspection", async () => {
	const readSnapshotSourceSpy = spyOn(readAvailableSource, "readSnapshotSource")
	try {
		// a stale finding that the rechecks and the guidance both check
		const pinnedInspection = { inspectionId: "inspection-1", topicId: "topic-1" }
		const inspectionFinding = toStoredInspectionFinding("stale", { fixGuidance: "Add a page limit" })
		const options = {
			pinnedInspection,
			reservedCents: 53000,
			inspectionKind: "performance" as const,
			snapshotFiles: SNAPSHOT_FILES,
			repository: PRIVATE_REPOSITORY,
			treeEntries: TREE_ENTRIES,
			storedFindings: [{ ...inspectionFinding, evidenceDigest: "stale" }],
			checkpointStore: await toCheckpointStore(),
		}
		await recheckInspectionFindings(options)
		await prepareInspectionGuidance(options)

		// every read of the snapshot names the Inspection that a degraded read is recorded on
		expect(readSnapshotSourceSpy.mock.calls.length).toBeGreaterThanOrEqual(2)
		expect(readSnapshotSourceSpy.mock.calls.map(([snapshotOptions]) => snapshotOptions.pinnedInspection)).toEqual(
			readSnapshotSourceSpy.mock.calls.map(() => pinnedInspection),
		)
	} finally {
		readSnapshotSourceSpy.mockRestore()
	}
})
