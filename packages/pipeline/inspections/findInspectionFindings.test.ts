// the finding work over a stubbed model: the loop binds the four tools and the architecture read none, a pass resumes
// at its stored step and Budget, a refusal and the Budget keep the verified findings, a long pass has no step limit, a
// compaction block goes back as returned, a risk place outside the tree is dropped, and a stored checkpoint is the
// Topic's own and charges each row its own calls
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { INSPECTION_KINDS } from "@carlnotes/contracts/inspections"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as store from "@carlnotes/db/store"
import type * as models from "@carlnotes/models/models"
import * as spendReservations from "@carlnotes/models/spendReservations"
import * as monitoring from "@carlnotes/server/monitoring"
import { findInspectionFindings } from "./findInspectionFindings"
import {
	createMemoryCheckpointStore,
	createStoredCheckpointStore,
	type InspectionCheckpoint,
	toFreshInspectionFindingPass,
} from "./inspectionCheckpoint"
import { toArchitectureAndRecheckLimitCents, toInspectionFindingPassBudgetCents } from "./inspectionCost"
import { stubInspectModel, toStubTextTurn, toStubUsage } from "./inspectionModelTestStub"
import * as qualityReader from "./qualityReader"
import { hasCompleteRechecks } from "./recheckInspectionFindings"
import * as securityReader from "./securityReader"

// a snapshot of one file whose loop reads each order's customer, and the commit's tree, which holds one more file
const ORDERS_TEXT = [
	"export async function listOrders(db) {",
	"  for (const order of orders) await db.customer(order)",
	"}",
]
const SNAPSHOT_FILES = new Map([["apps/api/orders.ts", ORDERS_TEXT.join("\n")]])
const TREE_ENTRIES = [
	{ path: "apps/api/orders.ts", size: 90 },
	{ path: "packages/db/customers.ts", size: 400 },
]

// a report the snapshot bears out
const ORDERS_REPORT = {
	filePath: "apps/api/orders.ts",
	symbolName: "listOrders",
	findingType: "nPlusOneQuery",
	startLine: 1,
	endLine: 3,
	focusLine: 2,
	mechanism: "Reads each order's customer in its own query.",
	fix: "Read the customers in one query.",
	impact: "high",
	severity: "critical",
	isOnHotPath: true,
	subject: "databaseQueries",
	fixEffort: "small",
}

// the architecture the stubbed read returns
const ARCHITECTURE_TEXT = JSON.stringify({
	components: [{ name: "api", role: "Serves orders.", filePaths: ["apps/api/orders.ts"] }],
	edges: [],
	groups: [{ name: "Requests", componentNames: ["api"] }],
	riskPlaces: [],
})

// the stubbed turns in order, and each request the stubbed model was sent
let scriptedMessages: Partial<models.Anthropic.Beta.BetaMessage>[]
let sentRequests: Record<string, unknown>[]

// a turn that calls one tool
function toToolTurn(name: string, input: unknown, outputTokens?: number): Partial<models.Anthropic.Beta.BetaMessage> {
	const toolUse = { type: "tool_use", id: `call-${crypto.randomUUID()}`, name, input }
	return { stop_reason: "tool_use", content: [toolUse], usage: toStubUsage(outputTokens) } as never
}

// the stubbed model, which answers each request with the next scripted turn and the architecture read last
beforeEach(() => {
	// no scripted turn and no sent request yet
	scriptedMessages = []
	sentRequests = []

	// the model, and the error reports kept quiet
	stubInspectModel(async (request) => {
		sentRequests.push(request)
		return request.tools ? scriptedMessages.shift() : toStubTextTurn(ARCHITECTURE_TEXT)
	})
	spyOn(monitoring, "reportError").mockImplementation(() => undefined)
	spyOn(monitoring, "reportErrorName").mockImplementation(() => undefined)
})

// put every spy and the pool back
afterEach(() => {
	mock.restore()
	restoreConnectionPool()
})

// the finding work over the test's snapshot with a reservation and a store
function findFixtureInspectionFindings(
	reservedCents = 53_000,
	checkpointStore = createMemoryCheckpointStore(),
): ReturnType<typeof findInspectionFindings> {
	return findInspectionFindings({
		readerVersion: 1,
		inspectionKind: "performance",
		snapshotFiles: SNAPSHOT_FILES,
		treeEntries: TREE_ENTRIES,
		context: { releases: [], pages: [], costDollars: 0 },
		modulePaths: ["apps/api"],
		reservedCents,
		checkpointStore,
	})
}

// the loop's requests, which bind tools, and the architecture read's, which binds none
function toLoopRequests(): Record<string, unknown>[] {
	return sentRequests.filter((request) => request.tools)
}

// a field of the loop's request at an index, or an empty list if there is none
function readLoopRequestList(requestIndex: number, field: string): Record<string, unknown>[] {
	return (toLoopRequests()[requestIndex]?.[field] ?? []) as Record<string, unknown>[]
}

test("the loop binds exactly the four tools and the architecture read binds none", async () => {
	scriptedMessages = [toToolTurn("reportInspectionFinding", ORDERS_REPORT), toStubTextTurn('{"riskPlaces": []}')]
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
	scriptedMessages = [toToolTurn("listFolder", { path: "" }), toStubTextTurn('{"riskPlaces": []}')]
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

test("a pass resumes at its stored step with its stored Budget and spend", async () => {
	// a checkpoint two steps in, with a Budget of $5 of which $4.50 is spent
	const checkpointStore = createMemoryCheckpointStore()
	const storedPass = { ...toFreshInspectionFindingPass(5), step: 2, spentDollars: 4.5 }
	const storedMessages = [{ role: "user" as const, content: "the task" }]
	await checkpointStore.write(
		{ pass: { ...storedPass, messages: storedMessages }, architecture: null, rechecks: null },
		0,
	)

	// a step of a dollar reaches the Budget, so the next step is the last and calls no tool
	scriptedMessages = [toToolTurn("listFolder", { path: "" }, 25_000), toStubTextTurn('{"riskPlaces": []}')]
	const findInspectionFindingsResult = await findFixtureInspectionFindings(53_000, checkpointStore)
	const loopRequests = toLoopRequests()
	expect(readLoopRequestList(0, "messages")[0]).toEqual(storedMessages[0])
	expect(loopRequests[1]?.tool_choice).toEqual({ type: "none" })
	expect(findInspectionFindingsResult.passEnding).toBe("stoppedAtBudget")
	expect((await checkpointStore.read())?.pass.step).toBe(4)
})

test("a smaller reservation caps a resumed finding pass", async () => {
	const store = createMemoryCheckpointStore()
	const pass = {
		...toFreshInspectionFindingPass(500),
		spentDollars: 5,
		step: 2,
		messages: [{ role: "user" as const, content: "the task" }],
	}
	await store.write({ pass, architecture: null, rechecks: null }, 0)
	scriptedMessages = [toStubTextTurn('{"riskPlaces": []}')]
	await findFixtureInspectionFindings(3500, store)
	expect(toLoopRequests()[0]?.tool_choice).toEqual({ type: "none" })
	expect((await store.read())?.pass.budgetDollars).toBe(5)
})

test("a refusal keeps the verified findings and ends the pass as the Budget does", async () => {
	scriptedMessages = [toToolTurn("reportInspectionFinding", ORDERS_REPORT), toStubTextTurn("", "refusal")]
	const findInspectionFindingsResult = await findFixtureInspectionFindings()
	expect(findInspectionFindingsResult.passEnding).toBe("refused")
	expect(findInspectionFindingsResult.inspectionFindings).toHaveLength(1)
	expect(findInspectionFindingsResult.architecture.components).toHaveLength(1)
})

test("a pass stopped at its Budget is still followed by the architecture read", async () => {
	// a reservation of 3,100 cents gives a Budget of 100 cents, which one dollar's step reaches
	scriptedMessages = [toToolTurn("reportInspectionFinding", ORDERS_REPORT, 25_000), toStubTextTurn("{}")]
	const findInspectionFindingsResult = await findFixtureInspectionFindings(3100)
	expect(findInspectionFindingsResult.passEnding).toBe("stoppedAtBudget")
	expect(sentRequests.filter((request) => !request.tools)).toHaveLength(1)
	expect(findInspectionFindingsResult.inspectionFindings).toHaveLength(1)
})

test("a truncated answer costs a turn but cannot finish the inspection", async () => {
	// A complete answer follows the truncated JSON.
	scriptedMessages = [toStubTextTurn('{"riskPlaces": [', "max_tokens"), toStubTextTurn('{"riskPlaces": []}')]
	const findInspectionFindingsResult = await findFixtureInspectionFindings()
	expect(findInspectionFindingsResult.passEnding).toBe("finished")
	expect(findInspectionFindingsResult.usage.turnCount).toBe(2)
	expect(readLoopRequestList(1, "messages")).toEqual(readLoopRequestList(0, "messages"))
})

test("two truncated answers end the pass without replaying it until the budget runs out", async () => {
	scriptedMessages = [toStubTextTurn("{", "max_tokens"), toStubTextTurn("{", "max_tokens")]
	const findInspectionFindingsResult = await findFixtureInspectionFindings()
	expect(findInspectionFindingsResult.passEnding).toBe("stoppedAtBudget")
	expect(findInspectionFindingsResult.usage.turnCount).toBe(2)
})

test("a paid turn missing from storage still counts against the pass budget", async () => {
	const findInspectionFindingsResult = await findInspectionFindings({
		inspectionKind: "performance",
		snapshotFiles: SNAPSHOT_FILES,
		treeEntries: TREE_ENTRIES,
		context: { releases: [], pages: [], costDollars: 0.25 },
		modulePaths: ["apps/api"],
		reservedCents: 2600,
		chargedDollars: 1.25,
		checkpointStore: createMemoryCheckpointStore(),
	})
	expect(findInspectionFindingsResult.passEnding).toBe("stoppedAtBudget")
	expect(toLoopRequests()).toHaveLength(0)
})

test("a smaller reservation caps a saved architecture read without repeating it", async () => {
	// a finished read and its architecture
	const store = createMemoryCheckpointStore()
	scriptedMessages = [toStubTextTurn("{}")]
	await findFixtureInspectionFindings(52500, store)
	const priorCalls = sentRequests.length

	// the saved checkpoint with guidance spend
	const saved = await store.read()
	if (!saved) {
		throw new Error("Missing architecture checkpoint")
	}
	await store.write({ ...saved, guidanceDollars: 0.4, isGuidanceIncomplete: true }, 0)

	// Reuse the read, but leave no allowance for field notes beyond the new reservation.
	await findFixtureInspectionFindings(1, store)
	expect(await store.read()).toMatchObject({
		architecture: { sharedLimitDollars: 0 },
		guidanceDollars: 0.4,
		isGuidanceIncomplete: true,
	})
	expect(sentRequests).toHaveLength(priorCalls)
})

test("a pass of 500 turns is not stopped for its turns", async () => {
	scriptedMessages = [
		...Array.from({ length: 499 }, () => toToolTurn("readFile", { path: "apps/api/orders.ts" })),
		toStubTextTurn('{"riskPlaces": []}'),
	]
	const findInspectionFindingsResult = await findFixtureInspectionFindings()
	expect(findInspectionFindingsResult.passEnding).toBe("finished")
	expect(findInspectionFindingsResult.usage.turnCount).toBe(500)
})

test("a compaction block is sent back as returned and stored on the checkpoint", async () => {
	// a turn that compacted, then called a tool
	const compactionBlock = { type: "compaction", content: "files read: apps/api/orders.ts", encrypted_content: "x1" }
	const compactingTurn = toToolTurn("listFolder", { path: "" })
	compactingTurn.content = [compactionBlock, ...(compactingTurn.content ?? [])] as never
	scriptedMessages = [compactingTurn, toStubTextTurn('{"riskPlaces": []}')]

	// the next turn sends the block back, and the checkpoint holds it
	const checkpointStore = createMemoryCheckpointStore()
	const findInspectionFindingsResult = await findFixtureInspectionFindings(53_000, checkpointStore)
	const secondMessages = readLoopRequestList(1, "messages")
	expect(secondMessages[1]).toEqual({ role: "assistant", content: compactingTurn.content as unknown[] })
	expect(JSON.stringify((await checkpointStore.read())?.pass.messages)).toContain('"encrypted_content":"x1"')
	expect(findInspectionFindingsResult.usage.compactionCount).toBe(1)
})

test("a risk place whose path is not in the tree is dropped before the architecture read", async () => {
	const riskPlaces = [
		{ path: "packages/db/customers.ts", description: "the query the loop calls" },
		{ path: "packages/db/missing.ts", description: "a path the tree does not hold" },
	]
	scriptedMessages = [toStubTextTurn(JSON.stringify({ riskPlaces }))]
	await findFixtureInspectionFindings()
	const architecturePrompt = JSON.stringify(sentRequests.find((request) => !request.tools)?.messages)
	expect(architecturePrompt).toContain("packages/db/customers.ts: the query the loop calls")
	expect(architecturePrompt).not.toContain("packages/db/missing.ts")
})

test("a reservation of 12,000 cents gives a Budget of 9,000 and then a limit of 1,500 cents", () => {
	expect(toInspectionFindingPassBudgetCents("performance", 12_000)).toBe(9000)
	expect(toInspectionFindingPassBudgetCents("performance", 53_000)).toBe(50_000)
	expect(
		toArchitectureAndRecheckLimitCents({ inspectionKind: "performance", reservedCents: 12_000, spentCents: 9000 }),
	).toBe(1500)
})

test("a second Topic on the same commit reads no checkpoint of the first, and a resumed row is charged its own calls", async () => {
	// an object store in memory, the Inspection's cost as the pool returns it, and the reservation
	const storedObjects = new Map<string, Uint8Array>()
	spyOn(store, "attachmentExists").mockImplementation(async (key) => storedObjects.has(key))
	spyOn(store, "getAttachmentBytes").mockImplementation(async (key) => storedObjects.get(key) ?? new Uint8Array())
	spyOn(store, "uploadAttachment").mockImplementation(async (key, bytes) => {
		storedObjects.set(key, bytes)
	})
	const sentQueries = stubConnectionPool(({ text }) => (text.includes("returning") ? [["1.000000"]] : []))
	spyOn(spendReservations, "replaceUserSpendReservation").mockResolvedValue(undefined)

	// the first Topic's checkpoint, written by another row with $40 spent
	const toStore = (topicId: string, inspectionId: string): ReturnType<typeof createStoredCheckpointStore> => {
		const charge = { inspectionId, ownerId: "owner-1", reservedCents: 53_000 }
		return createStoredCheckpointStore({ topicId, commitSha: "abc1234", modulePaths: ["apps/api"], charge })
	}
	const storedPass = { ...toFreshInspectionFindingPass(300), step: 3, spentDollars: 40 }
	const earlierCheckpoint: InspectionCheckpoint = { pass: storedPass, architecture: null, rechecks: null }
	await toStore("topic-1", "inspection-1").write({ ...earlierCheckpoint, pass: { ...storedPass, messages: [] } }, 0)
	expect(await toStore("topic-2", "inspection-9").read()).toBeNull()

	// a new row of the first Topic resumes it, and its cost writes hold its own two calls alone
	scriptedMessages = [toToolTurn("listFolder", { path: "" }), toStubTextTurn('{"riskPlaces": []}')]
	await findFixtureInspectionFindings(53_000, toStore("topic-1", "inspection-2"))
	const costWrites = sentQueries.filter(({ text }) => text.includes('"cost" = "inspections"."cost" + '))
	const chargedDollars = costWrites.reduce((sum, { values }) => sum + Number(values[0]), 0)
	expect(costWrites.every(({ values }) => values.includes("inspection-2"))).toBe(true)
	expect(chargedDollars).toBeGreaterThan(0)
	expect(chargedDollars).toBeLessThan(1)
})

test("one small incremental read covers all five subjects without a compaction or a lower effort", async () => {
	scriptedMessages = [toStubTextTurn('{"riskPlaces":[]}')]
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
	expect(requests).toHaveLength(1)
	expect(requests[0]?.context_management).toBeUndefined()
	expect(JSON.stringify(requests[0]?.messages)).toContain(
		"Database queries, Hot-path I/O, Memory and allocation, Frontend rendering and bundle, Concurrency and jobs",
	)
	expect(JSON.stringify(requests[0]?.messages)).toContain("inspectionFindingCandidates")
	expect(requests[0]?.model).toBe("health-inspection-performance-incremental")
})

test("an incremental read under 64 KiB shares one session, and a larger one reads each subject alone", async () => {
	// a selection of one file of the given size, read incrementally
	const readSizedSelection = async (fileBytes: number) => {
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

	// 40 KiB combines the five subjects, and 70 KiB runs five sessions
	scriptedMessages = [toStubTextTurn('{"riskPlaces":[]}')]
	await readSizedSelection(40 * 1024)
	expect(toLoopRequests()).toHaveLength(1)
	sentRequests.length = 0
	scriptedMessages = Array.from({ length: 5 }, () => toStubTextTurn('{"riskPlaces":[]}'))
	await readSizedSelection(70 * 1024)
	expect(toLoopRequests()).toHaveLength(5)
})

test("five independent subject histories share one prefix without compaction", async () => {
	scriptedMessages = Array.from({ length: 5 }, () => toStubTextTurn('{"riskPlaces":[]}'))
	const findInspectionFindingsResult = await findInspectionFindings({
		readerVersion: 2,
		inspectionKind: "performance",
		snapshotFiles: SNAPSHOT_FILES,
		treeEntries: TREE_ENTRIES,
		context: { releases: [], pages: [], costDollars: 0 },
		modulePaths: null,
		reservedCents: 52500,
	})
	const requests = toLoopRequests()
	expect(requests).toHaveLength(5)
	expect(new Set(requests.map((r) => JSON.stringify(r.system))).size).toBe(1)
	expect(new Set(requests.map((r) => JSON.stringify(r.messages))).size).toBe(5)
	expect(requests.every((r) => !r.context_management)).toBe(true)
	expect(findInspectionFindingsResult.usage.compactionCount).toBe(0)
})

// use the separate subject sessions that new inspections run
function readInspectionSubjects(
	inspectionKind: "quality" | "performance" | "security",
	checkpointStore: ReturnType<typeof createMemoryCheckpointStore>,
	signal?: AbortSignal,
): ReturnType<typeof findInspectionFindings> {
	return findInspectionFindings({
		inspectionKind,
		snapshotFiles: SNAPSHOT_FILES,
		treeEntries: TREE_ENTRIES,
		context: { releases: [], pages: [], costDollars: 0 },
		modulePaths: null,
		reservedCents: 53000,
		checkpointStore,
		signal,
	})
}

for (const inspectionKind of ["performance", "quality", "security"] as const) {
	test(`${inspectionKind} finishes later subjects after a refusal and repeated truncation`, async () => {
		// stop the first two subjects for different reasons
		const store = createMemoryCheckpointStore()
		const subjects = INSPECTION_KINDS[inspectionKind].subjects
		scriptedMessages = [
			toStubTextTurn("", "refusal"),
			toStubTextTurn("", "max_tokens"),
			toStubTextTurn("", "max_tokens"),
			...subjects.slice(2).map(() => toStubTextTurn('{"riskPlaces": []}')),
		]
		const result = await readInspectionSubjects(inspectionKind, store)

		// keep a clean conversation for later subjects and record which work remains
		expect(toLoopRequests()).toHaveLength(subjects.length + 1)
		expect(readLoopRequestList(3, "messages")).toHaveLength(1)
		expect(result.passEnding).toBe("partial")
		expect((await store.read())?.pass.unfinishedSubjects).toEqual(subjects.slice(0, 2))
		expect(result.architecture.components).toHaveLength(1)
	})
}

test("a failed request keeps earlier findings, then reads later subjects", async () => {
	// answer the first report, reject its next turn, then finish the other subjects
	const store = createMemoryCheckpointStore()
	let turns = 0
	stubInspectModel(async (request) => {
		if (!request.tools) {
			return toStubTextTurn(ARCHITECTURE_TEXT)
		}
		turns++

		// the first turn reports, the second fails, and the rest finish
		if (turns === 1) {
			return toToolTurn("reportInspectionFinding", ORDERS_REPORT)
		}
		if (turns === 2) {
			throw Object.assign(new Error("prompt too large"), { status: 413 })
		}
		return toStubTextTurn('{"riskPlaces": []}')
	})

	// resuming a completed partial read never repeats a paid session
	const result = await readInspectionSubjects("performance", store)
	expect(result.inspectionFindings).toHaveLength(1)
	expect(result.passEnding).toBe("partial")
	expect(turns).toBe(INSPECTION_KINDS.performance.subjects.length + 1)
	await readInspectionSubjects("performance", store)
	expect(turns).toBe(INSPECTION_KINDS.performance.subjects.length + 1)
})

test("a failed Quality reader still lets the model inspect the approved files", async () => {
	// omit the unavailable starting hints and leave this read out of the next baseline
	spyOn(qualityReader, "readQualityInspectionFindingCandidates").mockRejectedValue(new Error("reader stopped"))
	scriptedMessages = INSPECTION_KINDS.quality.subjects.map(() => toStubTextTurn('{"riskPlaces": []}'))
	const result = await readInspectionSubjects("quality", createMemoryCheckpointStore())
	expect(result.passEnding).toBe("partial")
	expect(toLoopRequests()).toHaveLength(INSPECTION_KINDS.quality.subjects.length)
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
	scriptedMessages = INSPECTION_KINDS.security.subjects.map(() => toStubTextTurn('{"riskPlaces": []}'))
	await readInspectionSubjects("security", createMemoryCheckpointStore())

	// each subject's first message holds only its own candidate
	const firstMessages = toLoopRequests().map((loopRequest) => JSON.stringify(loopRequest.messages))
	const securitySubjects = INSPECTION_KINDS.security.subjects
	expect(firstMessages[securitySubjects.indexOf("injection")]).toContain("rawQuery")
	expect(firstMessages[securitySubjects.indexOf("injection")]).not.toContain("secretShapedValue")
	expect(firstMessages[securitySubjects.indexOf("secrets")]).toContain("secretShapedValue")
	expect(firstMessages[securitySubjects.indexOf("configuration")]).not.toContain("checkName")
})

test("a complete provider outage or cancellation cannot become a successful empty inspection", async () => {
	// no subject received a usable response
	stubInspectModel(async () => {
		throw Object.assign(new Error("model unavailable"), { status: 503 })
	})
	await expect(readInspectionSubjects("performance", createMemoryCheckpointStore())).rejects.toThrow(
		"model unavailable",
	)

	// cancellation wins even if the server responds with a recoverable error
	const controller = new AbortController()
	stubInspectModel(async () => {
		controller.abort(new Error("cancelled"))
		throw Object.assign(new Error("failed"), { status: 503 })
	})
	await expect(readInspectionSubjects("performance", createMemoryCheckpointStore(), controller.signal)).rejects.toThrow(
		"cancelled",
	)
})

test("a missing architecture response leaves a retryable partial read even when there are no earlier findings", async () => {
	// Only the architecture request fails after a complete finding pass.
	const checkpointStore = createMemoryCheckpointStore()
	stubInspectModel(async (request) => (request.tools ? toStubTextTurn("{}") : toStubTextTurn("invalid")))
	await findFixtureInspectionFindings(53000, checkpointStore)
	expect((await checkpointStore.read())?.architecture?.isArchitectureIncomplete).toBe(true)
	expect(
		await hasCompleteRechecks({
			inspectionKind: "performance",
			storedFindings: [],
			checkpointStore,
			reservedCents: 53000,
			snapshotFiles: SNAPSHOT_FILES,
			treeEntries: TREE_ENTRIES,
		}),
	).toBe(false)
})
