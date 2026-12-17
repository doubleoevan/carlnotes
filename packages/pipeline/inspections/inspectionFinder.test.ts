// the finding pass's turn loop over a stubbed model: the loop binds the four tools, caches its prefix, and sends a
// compaction block back, a session keeps reading until it has read its whole scope, a refused, failed, or truncated
// turn starts its session again, each subject stops at its share of the Budget, and each subject gets its own
// possible issues
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import { INSPECTION_KINDS } from "@carlnotes/contracts/inspections"
import * as models from "@carlnotes/models/models"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { findInspectionFindings } from "./findInspectionFindings"
import {
	ARCHITECTURE_TEXT,
	findFixtureInspectionFindings,
	hasReadFile,
	ORDERS_REPORT,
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
	toToolTurn,
} from "./findInspectionFindingsTestFixtures"
import { createMemoryCheckpointStore, toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import { InspectionOutage } from "./inspectionFinder"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import * as qualityReader from "./qualityReader"
import * as securityReader from "./securityReader"

// the stubbed model, which answers each loop request with the next scripted turn and the architecture read last
beforeEach(stubInspectionFindingModel)

// put every spy and the pool back
afterEach(restoreInspectionFindingModel)

test("the loop binds exactly the four tools and the architecture read binds none", async () => {
	scriptTurns([toToolTurn("reportInspectionFinding", ORDERS_REPORT), ...toReadAndFinishTurns()])
	const findInspectionFindingsResult = await findFixtureInspectionFindings()

	// the four tools on every turn, and none on the architecture read
	const toolNames = readLoopRequestList(0, "tools").map((tool) => tool.name)
	expect(toolNames).toEqual(["listFolder", "readFile", "searchText", "reportInspectionFinding"])
	const architectureRequest = sentRequests.find((request) => !request.tools)
	expect(architectureRequest).toMatchObject({ output_config: { format: { type: "json_schema" } } })
	expect(architectureRequest?.tool_choice).toBeUndefined()

	// the verified finding, and the architecture read
	expect(
		findInspectionFindingsResult.inspectionFindings.map((inspectionFinding) => inspectionFinding.symbolName),
	).toEqual(["listOrders"])
	expect(findInspectionFindingsResult.passEnding).toBe("finished")
	expect(findInspectionFindingsResult.architecture.components.map((component) => component.name)).toEqual(["api"])
})

test("a legacy single-session pass caches the system prompt and the context and asks for compaction at 300,000 tokens", async () => {
	scriptTurns([toToolTurn("listFolder", { path: "" }), toStubTextTurn('{"riskPlaces": []}')])
	await findFixtureInspectionFindings()
	const [firstRequest] = toLoopRequests()
	expect(firstRequest).toMatchObject({
		cache_control: { type: "ephemeral" },
		context_management: { edits: [{ type: "compact_20260112", trigger: { value: 300_000 } }] },
	})
	expect(readLoopRequestList(0, "system").at(-1)?.cache_control).toEqual({ type: "ephemeral" })
})

test("GPT reads keep the system text and omit Claude cache and compaction options", async () => {
	// Record the same Messages request the proxy receives for a GPT route.
	stubInspectModel(async (request) => {
		sentRequests.push(request)
		return toStubTextTurn(request.tools ? '{"riskPlaces":[]}' : ARCHITECTURE_TEXT)
	}, false)
	await findFixtureInspectionFindings()

	// The context stays in the two system blocks.
	const [first] = toLoopRequests()
	expect(first?.cache_control).toBeUndefined()
	expect(first?.context_management).toBeUndefined()
	expect(first?.betas).toBeUndefined()

	// each system block holds text and no cache option
	const blocks = readLoopRequestList(0, "system")
	expect(blocks).toHaveLength(2)
	for (const block of blocks) {
		expect(block.text).toBeTruthy()
		expect(block.cache_control).toBeUndefined()
	}
})

test("a refusal keeps the verified findings and starts the session again in a fresh conversation", async () => {
	// a report, a refusal, then the restarted session reads the file and finishes
	scriptTurns([
		toToolTurn("reportInspectionFinding", ORDERS_REPORT),
		toStubTextTurn("", "refusal"),
		...toReadAndFinishTurns(),
	])
	const findInspectionFindingsResult = await findFixtureInspectionFindings()

	// the restart sends only the task, and the finding and the architecture read are kept
	expect(readLoopRequestList(2, "messages")).toHaveLength(1)
	expect(findInspectionFindingsResult.passEnding).toBe("finished")
	expect(findInspectionFindingsResult.inspectionFindings).toHaveLength(1)
	expect(findInspectionFindingsResult.architecture.components).toHaveLength(1)
})

test("a truncated answer costs a turn but cannot finish the inspection", async () => {
	// a read, then a complete answer follows the truncated JSON
	scriptTurns([
		toReadFileTurn(),
		toStubTextTurn('{"riskPlaces": [', "max_tokens"),
		toStubTextTurn('{"riskPlaces": []}'),
	])
	const findInspectionFindingsResult = await findFixtureInspectionFindings()
	expect(findInspectionFindingsResult.passEnding).toBe("finished")
	expect(findInspectionFindingsResult.usage.turnCount).toBe(3)
	expect(readLoopRequestList(2, "messages")).toEqual(readLoopRequestList(1, "messages"))
})

test("two truncated answers start the session again in a fresh conversation", async () => {
	scriptTurns([toStubTextTurn("{", "max_tokens"), toStubTextTurn("{", "max_tokens"), ...toReadAndFinishTurns()])
	const findInspectionFindingsResult = await findFixtureInspectionFindings()
	expect(readLoopRequestList(2, "messages")).toHaveLength(1)
	expect(findInspectionFindingsResult.passEnding).toBe("finished")
	expect(findInspectionFindingsResult.usage.turnCount).toBe(4)
})

test("a final message with files unread is answered with the files to read, and a read starts the count again", async () => {
	// a final message before any read, then a read and a final message after the reminder
	scriptTurns([toStubTextTurn('{"riskPlaces": []}'), ...toReadAndFinishTurns()])
	const findInspectionFindingsResult = await findFixtureInspectionFindings()

	// the second turn's last message is the reminder, which names the unread file
	const reminder = JSON.stringify(readLoopRequestList(1, "messages").at(-1))
	expect(reminder).toContain("1 of the 1 files in scope are still unread")
	expect(reminder).toContain("apps/api/orders.ts")
	expect(findInspectionFindingsResult.passEnding).toBe("finished")
})

test("three final messages in a row without a read end the session as unfinished", async () => {
	scriptTurns(Array.from({ length: 4 }, () => toStubTextTurn('{"riskPlaces": []}')))
	const findInspectionFindingsResult = await findFixtureInspectionFindings()
	expect(toLoopRequests()).toHaveLength(3)
	expect(findInspectionFindingsResult.passEnding).toBe("partial")
})

test("a pass of 500 turns is not stopped for its turns", async () => {
	scriptTurns([
		...Array.from({ length: 499 }, () => toToolTurn("readFile", { path: "apps/api/orders.ts" })),
		toStubTextTurn('{"riskPlaces": []}'),
	])
	const findInspectionFindingsResult = await findFixtureInspectionFindings()
	expect(findInspectionFindingsResult.passEnding).toBe("finished")
	expect(findInspectionFindingsResult.usage.turnCount).toBe(500)
})

test("a compaction block is sent back as returned and stored on the checkpoint", async () => {
	// a turn that compacted, then called a tool
	const compactionBlock = { type: "compaction", content: "files read: apps/api/orders.ts", encrypted_content: "x1" }
	const compactingTurn = toToolTurn("listFolder", { path: "" })
	compactingTurn.content = [compactionBlock, ...(compactingTurn.content ?? [])] as never
	scriptTurns([compactingTurn, ...toReadAndFinishTurns()])

	// the next turn sends the block back, and the checkpoint holds it
	const checkpointStore = createMemoryCheckpointStore()
	const findInspectionFindingsResult = await findFixtureInspectionFindings(53_000, checkpointStore)
	const secondMessages = readLoopRequestList(1, "messages")
	expect(secondMessages[1]).toEqual({ role: "assistant", content: compactingTurn.content as unknown[] })
	expect(JSON.stringify((await checkpointStore.read())?.pass.messages)).toContain('"encrypted_content":"x1"')
	expect(findInspectionFindingsResult.usage.compactionCount).toBe(1)
})

test("one small incremental read covers all seven subjects without a compaction or a lower effort", async () => {
	scriptTurns(toReadAndFinishTurns())
	await findInspectionFindings({
		readerVersion: 2,
		readMode: "incremental",
		inspectionKind: "performance",
		snapshotFiles: SNAPSHOT_FILES,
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
	const turns = INSPECTION_KINDS.performance.subjects.flatMap(() => toReadAndFinishTurns())
	stubInspectModel(async (request) => {
		if (!request.tools) {
			return toStubTextTurn(ARCHITECTURE_TEXT)
		}
		// reject the first combined turn before switching to individual replies
		sentRequests.push(request)
		if (sentRequests.length === 1) {
			throw Object.assign(new Error("unavailable"), { status: 503 })
		}
		return turns.shift() ?? toStubTextTurn('{"riskPlaces":[]}')
	})
	// Compare the actual prompts sent before and after the fallback.
	await inspectionAttempt.run({ durable: true, deadline: Infinity, rates: {}, metrics: {} }, () =>
		findInspectionFindings({
			readerVersion: 2,
			readMode: "incremental",
			inspectionKind: "performance",
			snapshotFiles: SNAPSHOT_FILES,
			treeEntries: TREE_ENTRIES,
			context: { releases: [], pages: [], costDollars: 0 },
			modulePaths: null,
			reservedCents: 53000,
		}),
	)
	const [combined, first] = toLoopRequests()
	expect(JSON.stringify(combined?.messages)).toContain("Database queries, Hot-path I/O")
	expect(JSON.stringify(first?.messages)).toContain("Database queries")
	expect(JSON.stringify(first?.messages)).not.toContain("Database queries, Hot-path I/O")
})

test("an incremental read under 64 KiB shares one session, and a larger one reads each subject alone", async () => {
	// a selection of one file of the given size, read incrementally
	const readSizedSelection = async (fileBytes: number): Promise<void> => {
		const fileText = `export const padding = "${"x".repeat(fileBytes - 32)}"\n`
		await findInspectionFindings({
			readerVersion: 2,
			readMode: "incremental",
			inspectionKind: "performance",
			snapshotFiles: new Map([["apps/api/padding.ts", fileText]]),
			treeEntries: [{ path: "apps/api/padding.ts", size: fileText.length }],
			context: { releases: [], pages: [], costDollars: 0 },
			modulePaths: null,
			reservedCents: 53000,
		})
	}

	// each session reads the padding file, then sends a final message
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
		treeEntries: TREE_ENTRIES,
		context: { releases: [], pages: [], costDollars: 0 },
		modulePaths: null,
		reservedCents: 52500,
	})
	// two requests a subject, each subject's first request a conversation of its own
	const requests = toLoopRequests()
	const firstSubjectRequests = requests.filter((_request, i) => i % 2 === 0)
	expect(requests).toHaveLength(14)
	expect(new Set(requests.map((r) => JSON.stringify(r.system))).size).toBe(1)
	expect(new Set(firstSubjectRequests.map((r) => JSON.stringify(r.messages))).size).toBe(7)
	expect(requests.every((r) => !r.context_management)).toBe(true)
	expect(findInspectionFindingsResult.usage.compactionCount).toBe(0)
})

for (const inspectionKind of ["performance", "quality", "security"] as const) {
	test(`${inspectionKind} restarts a subject after a refusal and after repeated truncation, and finishes every subject`, async () => {
		// the first subject is refused once and the second truncated twice, and each then reads the file and finishes
		const store = createMemoryCheckpointStore()
		const subjects = INSPECTION_KINDS[inspectionKind].subjects
		scriptTurns([
			toStubTextTurn("", "refusal"),
			...toReadAndFinishTurns(),
			toStubTextTurn("", "max_tokens"),
			toStubTextTurn("", "max_tokens"),
			...toReadAndFinishTurns(),
			...subjects.slice(2).flatMap(toReadAndFinishTurns),
		])
		const result = await readInspectionSubjects(inspectionKind, store)

		// each restart sends a fresh conversation, and no subject is left unfinished
		expect(toLoopRequests()).toHaveLength(subjects.length * 2 + 3)
		expect(readLoopRequestList(1, "messages")).toHaveLength(1)
		expect(readLoopRequestList(5, "messages")).toHaveLength(1)
		expect((await store.read())?.pass.unfinishedSubjects ?? []).toEqual([])
		expect(result.architecture.components).toHaveLength(1)
	})
}

test("each subject session stops at its share of the Budget, and the next subject takes what is left", async () => {
	// a reservation of 3,700 cents gives a Budget of $7, so each of the seven subjects starts with a $1 share
	const store = createMemoryCheckpointStore()
	const subjects = INSPECTION_KINDS.performance.subjects
	scriptTurns([
		toReadFileTurn("apps/api/orders.ts", 25_000),
		toStubTextTurn('{"riskPlaces": []}'),
		...subjects.slice(1).flatMap(toReadAndFinishTurns),
	])
	const result = await findInspectionFindings({
		inspectionKind: "performance",
		snapshotFiles: SNAPSHOT_FILES,
		treeEntries: TREE_ENTRIES,
		context: { releases: [], pages: [], costDollars: 0 },
		modulePaths: null,
		reservedCents: 3700,
		checkpointStore: store,
	})

	// the first subject calls no tool once its dollar is spent, and the second subject may call tools again
	expect(toLoopRequests()[1]?.tool_choice).toEqual({ type: "none" })
	expect(toLoopRequests()[2]?.tool_choice).toBeUndefined()
	expect((await store.read())?.pass.unfinishedSubjects).toEqual(subjects.slice(0, 1))
	expect(result.passEnding).toBe("partial")
})

test("a failed request keeps earlier findings and starts its subject again", async () => {
	// answer the first report, reject its next turn, then finish every subject
	const store = createMemoryCheckpointStore()
	let turns = 0
	stubInspectModel(async (request) => {
		if (!request.tools) {
			return toStubTextTurn(ARCHITECTURE_TEXT)
		}
		turns++

		// the first turn reports, the second fails, and each session then reads the file and finishes
		if (turns === 1) {
			return toToolTurn("reportInspectionFinding", ORDERS_REPORT)
		}
		if (turns === 2) {
			throw Object.assign(new Error("prompt too large"), { status: 413 })
		}
		return hasReadFile(request) ? toStubTextTurn('{"riskPlaces": []}') : toReadFileTurn()
	})

	// the failed session starts again and finishes, and resuming the ended read never repeats a paid session
	const subjectCount = INSPECTION_KINDS.performance.subjects.length
	const result = await readInspectionSubjects("performance", store)
	expect(result.inspectionFindings).toHaveLength(1)
	expect(result.passEnding).toBe("finished")
	expect(turns).toBe(subjectCount * 2 + 2)
	await readInspectionSubjects("performance", store)
	expect(turns).toBe(subjectCount * 2 + 2)
})

test("a failed Quality reader still lets the model inspect the approved files", async () => {
	// omit the unavailable starting hints and leave this read out of the next baseline
	spyOn(qualityReader, "readQualityInspectionFindingCandidates").mockRejectedValue(new Error("reader stopped"))
	scriptTurns(INSPECTION_KINDS.quality.subjects.flatMap(toReadAndFinishTurns))
	const result = await readInspectionSubjects("quality", createMemoryCheckpointStore())
	expect(result.passEnding).toBe("partial")
	expect(toLoopRequests()).toHaveLength(INSPECTION_KINDS.quality.subjects.length * 2)
})

test("a Security read gives each subject its own candidates from the isolated reader", async () => {
	// one candidate of Injection and one of Secrets
	spyOn(securityReader, "readSecurityInspectionFindingCandidates").mockResolvedValue([
		{ subject: "injection", path: "apps/api/orders.ts", line: 2, checkName: "rawQuery", checkObservation: "db.query" },
		{
			subject: "secrets",
			path: "apps/api/orders.ts",
			line: 1,
			checkName: "secretShapedValue",
			checkObservation: "••••",
		},
	])
	scriptTurns(INSPECTION_KINDS.security.subjects.flatMap(toReadAndFinishTurns))
	await readInspectionSubjects("security", createMemoryCheckpointStore())

	// each subject's first message holds only its own candidate
	const firstRequests = toLoopRequests().filter((_loopRequest, i) => i % 2 === 0)
	const firstMessages = firstRequests.map((loopRequest) => JSON.stringify(loopRequest.messages))
	const securitySubjects = INSPECTION_KINDS.security.subjects
	expect(firstMessages[securitySubjects.indexOf("injection")]).toContain("rawQuery")
	expect(firstMessages[securitySubjects.indexOf("injection")]).not.toContain("secretShapedValue")
	expect(firstMessages[securitySubjects.indexOf("secrets")]).toContain("secretShapedValue")
	expect(firstMessages[securitySubjects.indexOf("configuration")]).not.toContain("checkName")
})

test("the AI guardrails and Worker reliability sessions receive their own pre-pass candidates", async () => {
	// The same source contains two operations. Each session gets its own starting point.
	const source = "new Worker('jobs', async () => {\nreturn generateText(options)\n})"
	scriptTurns(INSPECTION_KINDS.performance.subjects.flatMap(() => toReadAndFinishTurns()))
	const result = await findInspectionFindings({
		readerVersion: 2,
		inspectionKind: "performance",
		snapshotFiles: new Map([["apps/api/orders.ts", source]]),
		treeEntries: TREE_ENTRIES,
		context: { releases: [], pages: [], costDollars: 0 },
		modulePaths: null,
		reservedCents: 52500,
	})
	expect(result.passEnding).toBe("finished")

	// verify that the finder and the reporting tool agree on the required explanation
	expect(JSON.stringify(sentRequests[0]?.system)).toContain("controlCheckExplanation")
	expect(JSON.stringify(readLoopRequestList(0, "tools"))).toContain("controlCheckExplanation")

	// each session takes a read turn and a finish turn
	const aiCallsMessages = JSON.stringify(readLoopRequestList(10, "messages"))
	const capacityAndDeploysMessages = JSON.stringify(readLoopRequestList(12, "messages"))
	expect(aiCallsMessages).toContain("modelCall")
	expect(aiCallsMessages).not.toContain("workerQueue")
	expect(capacityAndDeploysMessages).toContain("workerQueue")
	expect(capacityAndDeploysMessages).not.toContain("modelCall")
})

for (const status of [429, 503]) {
	test(`three exhausted ${status} steps suspend, preserve prior findings and resume on the next real call`, async () => {
		const store = createMemoryCheckpointStore()
		const context = { durable: true, deadline: Infinity, metrics: {}, rates: {} }
		let attemptCount = 0
		// simulate a confirmed finding followed by rejected calls.
		stubInspectModel(async (request) => {
			if (!request.tools) {
				return toStubTextTurn(ARCHITECTURE_TEXT)
			}
			// return the first report before the route goes down.
			attemptCount++
			if (attemptCount === 1) {
				return toToolTurn("reportInspectionFinding", ORDERS_REPORT)
			}
			throw Object.assign(new Error("Inspection model unavailable"), { status })
		})
		// Suspend once after the failure streak, independent of the committed turn.
		const run = (): ReturnType<typeof readInspectionSubjects> =>
			inspectionAttempt.run(context, () => readInspectionSubjects("performance", store))
		await expect(run()).rejects.toBeInstanceOf(InspectionOutage)
		expect(attemptCount).toBe(4)
		const paused = await store.read()
		expect(paused?.pass.outageFailures).toBe(3)
		expect(paused?.pass.findings).toHaveLength(1)
		expect(paused?.pass.outagePausedAt).toBeGreaterThan(0)
		// Reset the streak only when a real request succeeds.
		stubInspectModel(async (request) => {
			if (!request.tools) {
				return toStubTextTurn(ARCHITECTURE_TEXT)
			}
			return hasReadFile(request) ? toStubTextTurn('{"riskPlaces": []}') : toReadFileTurn()
		})
		// check recovery without losing the prior finding.
		const findingPassResult = await run()
		expect(findingPassResult.passEnding).toBe("finished")
		expect(findingPassResult.inspectionFindings).toHaveLength(1)
		expect((await store.read())?.pass.outageFailures).toBe(0)
	})
}

test("a paid pass at its Budget issues no model probe even when an outage was pending", async () => {
	const store = createMemoryCheckpointStore()
	const findingPass = toFreshInspectionFindingPass(2)
	await store.write(
		{ pass: { ...findingPass, spentDollars: 2, outageFailures: 3 }, architecture: null, rechecks: null },
		0,
	)
	const findingPassResult = await inspectionAttempt.run(
		{ durable: true, metrics: {}, rates: {}, deadline: Infinity },
		() => readInspectionSubjects("performance", store),
	)
	expect(findingPassResult.passEnding).toBe("stoppedAtBudget")
	expect(toLoopRequests()).toEqual([])
})

test("an unavailable model price route suspends the pass before any paid call", async () => {
	// let the price lookup fail before the first model request
	const inspectionStore = createMemoryCheckpointStore()
	const priceRead = spyOn(models, "readInspectionModelPrices").mockRejectedValue(
		Object.assign(new Error("price service unavailable"), { status: 503 }),
	)
	const read = inspectionAttempt.run({ durable: true, deadline: Infinity, metrics: {}, rates: {} }, () =>
		readInspectionSubjects("performance", inspectionStore),
	)
	await expect(read).rejects.toBeInstanceOf(InspectionOutage)
	expect(priceRead).toHaveBeenCalledTimes(3)
	expect((await inspectionStore.read())?.pass.spentDollars).toBe(0)
})
