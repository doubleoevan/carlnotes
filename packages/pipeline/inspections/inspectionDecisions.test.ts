import { afterEach, expect, mock, test } from "bun:test"
import { DECISION_MODEL_UNAVAILABLE } from "@carlnotes/models/inspectionDecisionModel"
import { currentInspectionModel, withInspectionCalls } from "@carlnotes/models/inspectionModelCalls"
import { toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import { type InspectionDecision, judgeContradiction } from "./inspectionDecisions"
import { toReportTool } from "./inspectionFindingAnswers"
import { prepareInspectionGuidance } from "./inspectionGuidance"
import { readSnapshotEvidence } from "./inspectionGuidanceEvidence"
import { collectLeads } from "./inspectionLeads"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import { SNAPSHOT_FILES, TREE_ENTRIES, toStoredInspectionFinding } from "./inspectionRecheckTestFixtures"
import { PRIVATE_REPOSITORY } from "./packageRepositoryTestFixtures"
import { recheckInspectionFindings } from "./recheckInspectionFindings"
import { toTestCheckpointStore } from "./repositoryReaderTestFixtures"
import { unreportedWorkerDispatches, verifyWorkerDispatch } from "./workerDispatchRechecks"

afterEach(() => mock.restore())

test("remove a verified issue only for a concrete contradiction on the cited pinned line", async () => {
	const pass = toFreshInspectionFindingPass(10)
	const filePath = "queue.ts"
	const line = "return queue.add(job, { concurrency: 1 })"
	const snapshotFiles = new Map([[filePath, `export function submit(job){\n${line}\n}`]])
	pass.findings = [
		{
			...toStoredInspectionFinding("submission", { filePath, symbolName: "submit" }),
			focusLine: 2,
			impact: "medium",
			subject: "concurrencyAndJobs",
			fix: "Limit concurrent submissions.",
			fixEffort: "small",
			fixSketch: null,
		},
	]
	const checkpointStore = await toTestCheckpointStore({ pass })
	// Confirm the decision points to the actual control without persisting a source quote in the decision.
	const reason = "The queue enforces a single concurrent submission."
	stubInspectModel(async () =>
		toStubTextTurn(
			JSON.stringify({
				confirmed: false,
				guidance: "",
				reason,
				contradiction: { filePath, line: 2, exactSourceLine: line },
			}),
		),
	)
	await prepareInspectionGuidance({
		inspectionKind: "performance",
		snapshotFiles,
		repository: PRIVATE_REPOSITORY,
		treeEntries: [],
		storedFindings: [],
		checkpointStore,
		reservedCents: 53000,
	})
	const saved = await checkpointStore.read()
	expect(saved?.pass.findings).toHaveLength(0)
	expect(saved?.pass.decisions).toMatchObject([
		{ stage: "guidance", outcome: "removed", filePath, line: 2, reason, contradiction: { filePath, line: 2 } },
	])
	expect(JSON.stringify(saved?.pass.decisions)).not.toContain(line)
})

test("judge a structured dispatch missed by discovery exactly once on an incremental read", async () => {
	const filePath = "src/jobs.js"
	const source = new URL(
		"../../../evals/inspection-findings/repositories/worker-deploys/tree/src/jobs.js",
		import.meta.url,
	)
	const snapshotFiles = new Map([[filePath, await Bun.file(source).text()]])
	const evidence = await readSnapshotEvidence({ snapshotFiles, inspectionKind: "performance" })
	const pass = toFreshInspectionFindingPass(10)
	pass.scopePathsBySubject = { capacityAndDeploys: [filePath] }
	pass.usage.fileRoute = "shared"
	// Reproduce a reader that saw no issue in the dispatch.
	const leads = await collectLeads({
		kind: "performance",
		files: new Map(evidence.mapFilesByPath),
		snapshotFiles,
		notes: new Map([[filePath, { facts: [], leads: [] }]]),
		digests: new Map([[filePath, "source"]]),
		stored: [],
		pass,
		policy: "policy",
	})
	expect(leads).toHaveLength(1)
	const [lead] = leads
	if (lead?.findingType !== "sharedWorkerPool") {
		throw Error("Expected a worker dispatch")
	}
	// Leave no report for guidance after the analyzer rejects the dispatch with a citation.
	const lines = [{ path: filePath, line: lead.line }]
	pass.leadDecisions = {
		[lead.id]: {
			outcome: "rejected",
			lines,
			reason: "The dispatch is isolated.",
			evidence: { hashes: {}, queries: [], seen: lines },
		},
	}
	pass.ending = { status: "finished", riskPlaces: [] }
	const attempts = mock(async () => toStubTextTurn("[]"))
	stubInspectModel(attempts)
	// The old recheck must not reopen this already decided mechanism.
	await prepareInspectionGuidance({
		inspectionKind: "performance",
		snapshotFiles,
		fileChanges: { changedPaths: new Set(), unaffectedPaths: new Set() },
		repository: PRIVATE_REPOSITORY,
		treeEntries: [],
		storedFindings: [],
		checkpointStore: await toTestCheckpointStore({ pass }),
		reservedCents: 53000,
	})
	expect(attempts).not.toHaveBeenCalled()
})

test("retain the locally verified worker-deploys pool when guidance can cite no contradiction", async () => {
	// Use the pinned fixture files as inert text through the same source reader and verifier as a real read.
	const filePath = "src/jobs.js"
	const isolated = "src/isolated.js"
	const snapshotFiles = new Map<string, string>()
	for (const path of [filePath, isolated]) {
		snapshotFiles.set(
			path,
			await Bun.file(
				new URL(`../../../evals/inspection-findings/repositories/worker-deploys/tree/${path}`, import.meta.url),
			).text(),
		)
	}
	const evidence = await readSnapshotEvidence({ snapshotFiles, inspectionKind: "performance" })
	const pass = toFreshInspectionFindingPass(10)
	pass.scopePathsBySubject = { capacityAndDeploys: [filePath, isolated] }
	const candidates = unreportedWorkerDispatches({ pass, architecture: null, rechecks: null }, evidence, [])
	// The isolated workers have no multi-handler dispatch and must never be promoted by this check.
	expect(candidates).toHaveLength(1)
	const candidate = candidates[0]
	if (!candidate) {
		throw Error("No dispatch")
	}
	const verified = verifyWorkerDispatch(
		evidence,
		candidate,
		{ severity: "high", impact: "high", isOnHotPath: true, fixEffort: "large" },
		"Give bulk exports their own queue.",
		() => {
			throw Error("Unexpected local refusal")
		},
	)
	if (!verified) {
		throw Error("Unverified dispatch")
	}
	pass.findings = [verified]
	const checkpointStore = await toTestCheckpointStore({ pass })
	// Exercise ordinary guidance with a reader that uses the existing finder.
	const routes: string[] = []
	stubInspectModel(async () => {
		routes.push(currentInspectionModel())
		return toStubTextTurn(
			JSON.stringify({
				confirmed: false,
				guidance: "",
				reason: "Missing production latency data.",
				contradiction: null,
			}),
		)
	})
	const options = {
		inspectionKind: "performance" as const,
		snapshotFiles,
		repository: PRIVATE_REPOSITORY,
		treeEntries: [],
		storedFindings: [],
		checkpointStore,
		reservedCents: 53000,
	}
	await withInspectionCalls(
		"test",
		"finder",
		async () => {
			await prepareInspectionGuidance(options)
			await prepareInspectionGuidance(options)
			expect(currentInspectionModel()).toBe("openaiStandard")
		},
		async () => {},
		{ inspectionKind: "performance", inspectionModel: "openaiStandard" },
	)
	const saved = await checkpointStore.read()
	// Keep both the original fix and the reason for doubt without buying a second judgment.
	expect(routes).toEqual(["anthropicPremium"])
	expect(saved?.pass.findings).toMatchObject([{ filePath, symbolName: "startJobs", focusLine: 3, fix: verified.fix }])
	expect(saved?.pass.decisions).toMatchObject([{ stage: "guidance", outcome: "retained", filePath, line: 3 }])
	expect(saved?.pass.decisions?.[0]?.reason).toContain("Missing production latency")
	expect(saved?.isGuidanceIncomplete).toBeFalsy()
})

test("a stale, unrelated or empty citation cannot remove a finding", () => {
	const finding = toStoredInspectionFinding("order")
	const lines = { ranges: [{ startLine: 1, endLine: 2 }], text: "", isCut: false }
	for (const [filePath, line, exactSourceLine] of [
		["api/long.ts", 1, "function loadAll() {}"],
		["api/orders.ts", 1, "return orders.map(load)"],
		["api/orders.ts", 3, "}"],
		["api/orders.ts", 2, ""],
	] as const) {
		const result = judgeContradiction({
			stage: "guidance",
			finding,
			lines,
			snapshotFiles: SNAPSHOT_FILES,
			output: {
				reason: "The new implementation reads locally.",
				contradiction: { filePath, line, exactSourceLine },
			},
		})
		expect(result.outcome).toBe("retained")
	}
})

test("record local schema and pinned verification refusals at the proposed site", () => {
	const decisions: InspectionDecision[] = []
	const tool = toReportTool({
		inspectionKind: "performance",
		snapshotFiles: SNAPSHOT_FILES,
		addInspectionFinding: () => {
			throw Error("Accepted an invalid site")
		},
		onDecision: (decision) => decisions.push(decision),
	})
	const site = { filePath: "absent.ts", focusLine: 11, findingType: "unboundedFanOut" }
	tool.run(site)
	tool.run({
		...site,
		startLine: 10,
		endLine: 12,
		symbolName: "query",
		mechanism: "Loads everything.",
		subject: "concurrencyAndJobs",
		fix: "Page.",
		isOnHotPath: true,
		impact: "high",
		severity: "high",
		fixEffort: "small",
	})
	expect(decisions).toHaveLength(2)
	expect(decisions[1]).toMatchObject({ stage: "verification", outcome: "rejected", line: 11, filePath: "absent.ts" })
	expect(decisions[1]?.reason).toContain("snapshot")
})

test("record why a customer model cannot judge either a verified report or an open finding", async () => {
	// preserve the provider boundary and simulate the error through the model client
	const pass = toFreshInspectionFindingPass(10)
	pass.findings = [
		{
			...toStoredInspectionFinding("submission"),
			focusLine: 2,
			impact: "medium",
			subject: "concurrencyAndJobs",
			fix: "Page the orders.",
			fixEffort: "small",
			fixSketch: null,
		},
	]
	const checkpointStore = await toTestCheckpointStore({ pass })
	// return no provider response and charge nothing
	stubInspectModel(async () => {
		throw new Error("client wrapper", { cause: new Error(DECISION_MODEL_UNAVAILABLE) })
	})
	const options = {
		inspectionKind: "performance" as const,
		snapshotFiles: SNAPSHOT_FILES,
		repository: PRIVATE_REPOSITORY,
		treeEntries: TREE_ENTRIES,
		checkpointStore,
		storedFindings: [],
		reservedCents: 53000,
	}
	await prepareInspectionGuidance(options)
	// use an independent checkpoint so the new finding cannot satisfy the recheck
	const recheckStore = await toTestCheckpointStore({ pass: toFreshInspectionFindingPass(10) })
	await recheckInspectionFindings({
		...options,
		checkpointStore: recheckStore,
		storedFindings: [toStoredInspectionFinding("earlier")],
	})
	// record both missing judgments without removing a report or charging an attempt
	const saved = await checkpointStore.read()
	expect(saved?.pass.findings).toHaveLength(1)
	expect(saved?.isGuidanceIncomplete).toBe(true)
	expect(saved?.guidanceDollars ?? 0).toBe(0)
	const rechecked = await recheckStore.read()
	expect(rechecked?.rechecks?.spentDollars ?? 0).toBe(0)
	// tie the same access refusal to each independent decision
	for (const [stage, checkpoint] of [
		["guidance", saved],
		["recheck", rechecked],
	] as const) {
		const decision = checkpoint?.pass.decisions?.find((row) => row.stage === stage)
		expect(decision).toMatchObject({ outcome: "unresolved", filePath: "api/orders.ts" })
		expect(decision?.reason).toContain("required finding model")
	}
})

test("a recheck cannot retire an earlier issue on an uncited absence", async () => {
	const pass = toFreshInspectionFindingPass(10)
	const checkpointStore = await toTestCheckpointStore({ pass })
	stubInspectModel(async () =>
		toStubTextTurn(
			JSON.stringify({
				mechanismStatus: "absent",
				reason: "Could not find the implementation.",
				severity: "medium",
				isOnHotPath: false,
			}),
		),
	)
	const results = await recheckInspectionFindings({
		inspectionKind: "performance",
		checkpointStore,
		reservedCents: 53000,
		snapshotFiles: SNAPSHOT_FILES,
		repository: PRIVATE_REPOSITORY,
		treeEntries: TREE_ENTRIES,
		storedFindings: [toStoredInspectionFinding("earlier")],
	})
	expect(results.earlier).toBeUndefined()
	expect((await checkpointStore.read())?.pass.decisions).toMatchObject([
		{ stage: "recheck", outcome: "retained", filePath: "api/orders.ts", line: 1 },
	])
})
