import { afterEach, beforeEach, expect, test } from "bun:test"
import { INSPECTION_KINDS } from "@carlnotes/contracts/inspections"
import type * as models from "@carlnotes/models/models"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { findInspectionFindings } from "./findInspectionFindings"
import {
	ARCHITECTURE_TEXT,
	readInspectionSubjects,
	readLoopRequestList,
	restoreInspectionFindingModel,
	SNAPSHOT_FILES,
	scriptTurns,
	sentRequests,
	stubInspectionFindingModel,
	TREE_ENTRIES,
	toLoopRequests,
	toReadAndFinishTurns,
	toReadFileTurn,
} from "./findInspectionFindingsTestFixtures"
import { createMemoryCheckpointStore, toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import { handleTurnFailure } from "./inspectionPassEnding"
import { countReadLines, initializeSubjectUsage, recordSubjectTurn } from "./inspectionSubjectUsage"
import { PRIVATE_REPOSITORY } from "./packageRepositoryTestFixtures"
import { readTestSource } from "./sourceReadTestFixtures"

// Script one response per turn followed by the architecture read.
beforeEach(stubInspectionFindingModel)

// Restore spies and release the test pool.
afterEach(restoreInspectionFindingModel)

test("one small incremental read covers all seven subjects without a compaction or a lower effort", async () => {
	scriptTurns(toReadAndFinishTurns())
	await findInspectionFindings({
		readerVersion: 2,
		readMode: "incremental",
		inspectionKind: "performance",
		snapshotFiles: SNAPSHOT_FILES,
		repository: PRIVATE_REPOSITORY,
		sourceRead: readTestSource(SNAPSHOT_FILES),
		treeEntries: TREE_ENTRIES,
		context: { releases: [], pages: [], costDollars: 0 },
		modulePaths: null,
		reservedCents: 53000,
	})
	const requests = toLoopRequests()
	expect(requests).toHaveLength(2)
	expect(requests[0]?.context_management).toBeUndefined()
	expect(JSON.stringify(requests[0]?.messages)).toContain(
		"Database queries, Hot-path I/O, Memory and allocation, Frontend rendering and bundle, Concurrency and jobs, AI guardrails, Worker reliability",
	)
	expect(JSON.stringify(requests[0]?.messages)).toContain("inspectionFindingCandidates")
	expect(requests[0]?.model).toBe("health-inspection-performance-incremental")
})

test("a failed combined read restarts with one subject in the prompt", async () => {
	// Fail only the initial request and then finish each subject.
	const scriptedTurns = INSPECTION_KINDS.performance.subjects.flatMap(() => toReadAndFinishTurns())
	stubInspectModel(async (modelRequest) => {
		if (!modelRequest.tools) {
			return toStubTextTurn(ARCHITECTURE_TEXT)
		}
		// Reject the combined turn before switching to individual replies.
		sentRequests.push(modelRequest)
		if (sentRequests.length === 1) {
			throw Object.assign(new Error("unavailable"), { status: 503 })
		}
		return scriptedTurns.shift() ?? toStubTextTurn('{"riskPlaces":[]}')
	})
	// Compare the actual prompts sent before and after the fallback.
	await inspectionAttempt.run({ durable: true, deadline: Infinity, rates: {}, metrics: {} }, () =>
		findInspectionFindings({
			readerVersion: 2,
			readMode: "incremental",
			inspectionKind: "performance",
			snapshotFiles: SNAPSHOT_FILES,
			repository: PRIVATE_REPOSITORY,
			sourceRead: readTestSource(SNAPSHOT_FILES),
			treeEntries: TREE_ENTRIES,
			context: { releases: [], pages: [], costDollars: 0 },
			modulePaths: null,
			reservedCents: 53000,
		}),
	)
	const [combined, firstSubjectRequest] = toLoopRequests()
	expect(JSON.stringify(combined?.messages)).toContain("Database queries, Hot-path I/O")
	expect(JSON.stringify(firstSubjectRequest?.messages)).toContain("Database queries")
	expect(JSON.stringify(firstSubjectRequest?.messages)).not.toContain("Database queries, Hot-path I/O")
})

test("an incremental read under 64 KiB shares one session, and a larger one reads each subject alone", async () => {
	// Size a single changed file at the requested threshold.
	const readSizedSelection = async (fileBytes: number): Promise<void> => {
		const fileText = `export const padding = "${"x".repeat(fileBytes - 32)}"\n`
		await findInspectionFindings({
			readerVersion: 2,
			readMode: "incremental",
			inspectionKind: "performance",
			snapshotFiles: new Map([["apps/api/padding.ts", fileText]]),
			repository: PRIVATE_REPOSITORY,
			sourceRead: readTestSource(new Map([["apps/api/padding.ts", fileText]])),
			treeEntries: [{ path: "apps/api/padding.ts", size: fileText.length }],
			context: { releases: [], pages: [], costDollars: 0 },
			modulePaths: null,
			reservedCents: 53000,
		})
	}

	// Read the padding file before ending each session.
	const toPaddingReadTurns = (): Partial<models.Anthropic.Beta.BetaMessage>[] => [
		toReadFileTurn("apps/api/padding.ts"),
		toStubTextTurn('{"riskPlaces":[]}'),
	]

	// 40 KiB combines the seven subjects, and 70 KiB runs seven sessions
	scriptTurns(toPaddingReadTurns())
	await readSizedSelection(40 * 1024)
	expect(toLoopRequests()).toHaveLength(2)
	sentRequests.length = 0
	scriptTurns(Array.from({ length: 7 }, toPaddingReadTurns).flat())
	await readSizedSelection(70 * 1024)
	expect(toLoopRequests()).toHaveLength(14)
})

test("seven independent subject histories share one prefix without compaction", async () => {
	scriptTurns(Array.from({ length: 7 }, toReadAndFinishTurns).flat())
	const findInspectionFindingsResult = await findInspectionFindings({
		readerVersion: 2,
		inspectionKind: "performance",
		snapshotFiles: SNAPSHOT_FILES,
		repository: PRIVATE_REPOSITORY,
		sourceRead: readTestSource(SNAPSHOT_FILES),
		treeEntries: TREE_ENTRIES,
		context: { releases: [], pages: [], costDollars: 0 },
		modulePaths: null,
		reservedCents: 52500,
	})
	// Check that each subject starts a fresh conversation.
	const requests = toLoopRequests()
	const firstSubjectRequests = requests.filter((_request, i) => i % 2 === 0)
	expect(requests).toHaveLength(14)
	expect(new Set(requests.map((modelRequest) => JSON.stringify(modelRequest.system))).size).toBe(1)
	expect(new Set(firstSubjectRequests.map((modelRequest) => JSON.stringify(modelRequest.messages))).size).toBe(7)
	expect(requests.every((modelRequest) => !modelRequest.context_management)).toBe(true)
	expect(findInspectionFindingsResult.usage.compactionCount).toBe(0)
})

for (const inspectionKind of ["performance", "quality", "security"] as const) {
	test(`${inspectionKind} restarts a subject after a refusal and after repeated truncation, and finishes every subject`, async () => {
		// Exercise a refusal and repeated truncation in separate subjects.
		const checkpointStore = createMemoryCheckpointStore()
		const subjects = INSPECTION_KINDS[inspectionKind].subjects
		scriptTurns([
			toStubTextTurn("", "refusal"),
			...toReadAndFinishTurns(),
			toStubTextTurn("", "max_tokens"),
			toStubTextTurn("", "max_tokens"),
			...toReadAndFinishTurns(),
			...subjects.slice(2).flatMap(toReadAndFinishTurns),
		])
		const readInspectionSubjectsResult = await readInspectionSubjects(inspectionKind, checkpointStore)

		// Verify that a restart completes in a fresh context.
		expect(toLoopRequests()).toHaveLength(subjects.length * 2 + 3)
		expect(readLoopRequestList(1, "messages")).toHaveLength(1)
		expect(readLoopRequestList(5, "messages")).toHaveLength(1)
		expect((await checkpointStore.read())?.pass.unfinishedSubjects ?? []).toEqual([])
		expect(readInspectionSubjectsResult.architecture.components).toHaveLength(1)
	})
}

test("each subject session stops at its share of the Budget, and the next subject takes what is left", async () => {
	// Leave one dollar for each of seven subjects after finishing funds.
	const checkpointStore = createMemoryCheckpointStore()
	const subjects = INSPECTION_KINDS.performance.subjects
	scriptTurns([
		toReadFileTurn("apps/api/orders.ts", 25_000),
		toStubTextTurn('{"riskPlaces": []}'),
		...subjects.slice(1).flatMap(toReadAndFinishTurns),
	])
	const findInspectionFindingsResult = await findInspectionFindings({
		inspectionKind: "performance",
		snapshotFiles: SNAPSHOT_FILES,
		repository: PRIVATE_REPOSITORY,
		sourceRead: readTestSource(SNAPSHOT_FILES),
		treeEntries: TREE_ENTRIES,
		context: { releases: [], pages: [], costDollars: 0 },
		modulePaths: null,
		reservedCents: 3700,
		checkpointStore: checkpointStore,
	})

	// Limit the exhausted subject while keeping the next one eligible.
	expect(toLoopRequests()[1]?.tool_choice).toEqual({ type: "none" })
	expect(toLoopRequests()[2]?.tool_choice).toBeUndefined()
	expect((await checkpointStore.read())?.pass.unfinishedSubjects).toEqual(subjects.slice(0, 1))
	expect(findInspectionFindingsResult.passEnding).toBe("partial")
})

test("partial line totals skip guidance and the hidden lines around an unchanged registration", () => {
	const findingPass = toFreshInspectionFindingPass(10)
	initializeSubjectUsage(findingPass, SNAPSHOT_FILES, new Map([["capacityAndDeploys", ["jobs.ts"]]]))
	recordSubjectTurn({
		pass: findingPass,
		subjects: ["capacityAndDeploys"],
		previous: findingPass.usage,
		dollars: 0,
		pages: [{ path: "jobs.ts", start: 1, end: 7 }],
		accepted: [],
		excerpts: new Map([["jobs.ts", "import {Worker} from 'q'\n\n\n\nfunction create(){\n return new Worker()\n}"]]),
	})
	expect(countReadLines(findingPass.readRanges)).toBe(4)
	const guideRanges = [
		{ path: "AGENTS.md", start: 1, end: 3 },
		{ path: "README.md", start: 1, end: 4 },
	]
	expect(countReadLines([...guideRanges, ...(findingPass.readRanges ?? [])], "quality")).toBe(4)
})

test("a combined turn records one receipt, two distinct reads and a merged line interval", () => {
	const findingPass = toFreshInspectionFindingPass(20)
	const subjects = ["cleanup", "structure"] as const
	initializeSubjectUsage(
		findingPass,
		SNAPSHOT_FILES,
		new Map(subjects.map((inspectionSubject) => [inspectionSubject, ["src/query.ts"]])),
	)
	const previousUsage = findingPass.usage
	findingPass.usage = { ...previousUsage, inputTokens: 11, turnCount: 1 }
	recordSubjectTurn({
		pass: findingPass,
		subjects,
		previous: previousUsage,
		dollars: 0.000000003,
		accepted: ["cleanup"],
		pages: [
			{ path: "private", start: 2, end: 4 },
			{ path: "private", start: 3, end: 5 },
		],
	})
	const subjectUsages = Object.values(findingPass.usage.bySubject ?? {})
	expect(subjectUsages.map((subjectUsage) => subjectUsage.inputTokens)).toEqual([6, 5])
	expect(subjectUsages.map((subjectUsage) => subjectUsage.dollars)).toEqual([2e-9, 1e-9])
	expect(subjectUsages.map((subjectUsage) => subjectUsage.filesRead)).toEqual([1, 1])
	expect(subjectUsages.map((subjectUsage) => subjectUsage.findings)).toEqual([1, 0])
	// Count overlapping lines once and keep paths private.
	expect(countReadLines(findingPass.readRanges)).toBe(4)
	expect(JSON.stringify(findingPass.usage)).not.toContain("private")
})

test("shared turns keep participation separate and rotate indivisible costs across the roster", () => {
	const findingPass = toFreshInspectionFindingPass(20)
	const subjects = ["cleanup", "structure", "duplication"] as const
	initializeSubjectUsage(
		findingPass,
		SNAPSHOT_FILES,
		new Map(subjects.map((subjectName) => [subjectName, ["src/query.ts"]])),
	)
	for (let turnIndex = 0; turnIndex < subjects.length; turnIndex++) {
		const previousUsage = findingPass.usage
		findingPass.usage = {
			...previousUsage,
			inputTokens: previousUsage.inputTokens + 10,
			turnCount: previousUsage.turnCount + 1,
		}
		recordSubjectTurn({
			pass: findingPass,
			subjects,
			previous: previousUsage,
			dollars: 0.000000004,
			accepted: [],
			pages: [{ path: "src/query.ts", start: 1, end: 1 }],
		})
	}
	// Each subject participated in three requests and receives exactly one turn of shared credit.
	for (const subjectName of subjects) {
		expect(findingPass.usage.bySubject?.[subjectName]).toMatchObject({
			sharedTurns: 3,
			turnCount: 1,
			dollars: 4e-9,
			inputTokens: 10,
			filesRead: 1,
			coverage: "read",
		})
	}
})

test("uncertain usage takes precedence over a transient transport cause", async () => {
	// Hold the dispatch until settlement even if the SDK attaches a network cause.
	const dispatchFailure = new Error("Inspection outcome unconfirmed", {
		cause: Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }),
	})
	const findingPass = toFreshInspectionFindingPass(30)
	const recovery = inspectionAttempt.run({ durable: true, metrics: {}, rates: {}, deadline: Infinity }, () =>
		handleTurnFailure(dispatchFailure, findingPass, ["aiCalls"], async () => {}),
	)
	await expect(recovery).rejects.toThrow("unconfirmed")
})
