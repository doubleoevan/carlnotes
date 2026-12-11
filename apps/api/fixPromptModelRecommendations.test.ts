// the Fix Prompt model recommendations: an admin's add, save, and delete through the console's routes, each refusal
// with the rows unchanged, and the cached read of one fix effort's lines that each write drops, whose first line is the
// lowest position left
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import type { FixPromptModelRecommendationPayload } from "@carlnotes/contracts/fixPrompts"
import * as authorization from "@carlnotes/db/authorization"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { loadFixPromptModelLines } from "@carlnotes/db/fixPromptModelRecommendations"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { adminRoute } from "./admin"
import { toJsonRequest, toSignedInApp } from "./testSession"

// the three seeded Performance rows for large fixes as the cached read selects them: kind, case, fix effort, position,
// agent, model, effort, note
const SEEDED_ROWS = [
	["performance", "default", "large", 0, "Claude Code", "Fable 5.2", "high", null],
	["performance", "default", "large", 1, "Codex", "GPT-6.2 Astra", "high", null],
	["performance", "default", "large", 2, "Claude Code", "Opus 5.5", "high", "without Fable access"],
]

// a valid add of a fourth line
const NEW_ROW_PAYLOAD: FixPromptModelRecommendationPayload = {
	inspectionKind: "performance",
	caseName: "default",
	fixEffort: "large",
	position: 3,
	codingAgent: "Cursor",
	modelName: "Fable 5.2",
	modelEffortName: "high",
	note: null,
}

// the rows the table holds, which a test changes between reads, and the queries the pool was sent
let tableRows: unknown[][]
let sentQueries: SentQuery[]

// an admin, an empty in-memory Redis, and the seeded rows
beforeEach(() => {
	stubRedisClient()
	tableRows = [...SEEDED_ROWS]
	spyOn(authorization, "isAllowed").mockImplementation(async (userId) => userId === "admin-1")

	// the table's reads and writes
	sentQueries = stubConnectionPool(({ text }) => {
		// the cached read, then a write that returns the row's id
		if (text.startsWith('select "inspection_kind"')) {
			return tableRows
		}
		return text.includes('"fix_prompt_model_recommendations"') && text.includes("returning") ? [["row-1"]] : []
	})
})

// put the stores and the spies back
afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
	mock.restore()
})

// a request to a recommendations route as the user, and its status
async function requestRecommendations(userId: string, path: string, init?: RequestInit): Promise<number> {
	const response = await toSignedInApp(adminRoute, userId).request(
		`/admin/fix-prompt-model-recommendations${path}`,
		init,
	)
	return response.status
}

// the writes the pool was sent to the recommendations table
function toRecommendationWrites(): SentQuery[] {
	return sentQueries.filter(({ text }) =>
		/^(insert into|update|delete from) "fix_prompt_model_recommendations"/.test(text),
	)
}

// the Performance default case's lines for large fixes, read through the cache
function loadPerformanceLines(): ReturnType<typeof loadFixPromptModelLines> {
	return loadFixPromptModelLines({ inspectionKind: "performance", caseName: "default", fixEffort: "large" })
}

test("each refused add changes no row", async () => {
	// an unknown kind, a case the kind does not define, an unknown fix effort, a position that is negative or not whole,
	// and an empty label
	const refusedPayloads = [
		{ ...NEW_ROW_PAYLOAD, inspectionKind: "accessibility" },
		{ ...NEW_ROW_PAYLOAD, caseName: "secretRotation" },
		{ ...NEW_ROW_PAYLOAD, fixEffort: "huge" },
		{ ...NEW_ROW_PAYLOAD, position: -1 },
		{ ...NEW_ROW_PAYLOAD, position: 1.5 },
		{ ...NEW_ROW_PAYLOAD, modelName: "   " },
	]

	// each is refused as an add and as a save
	for (const refusedPayload of refusedPayloads) {
		expect(await requestRecommendations("admin-1", "", toJsonRequest(refusedPayload))).toBe(400)
		expect(await requestRecommendations("admin-1", "/row-1", toJsonRequest(refusedPayload, "PUT"))).toBe(400)
	}
	expect(toRecommendationWrites()).toEqual([])
})

test("a kind, case, fix effort, and position that another row holds is a conflict with the rows unchanged", async () => {
	// the unique index refuses the write
	stubConnectionPool(({ text }) => {
		if (text.startsWith('insert into "fix_prompt_model_recommendations"')) {
			throw Object.assign(new Error("duplicate key"), { code: "23505" })
		}
		return []
	})
	expect(await requestRecommendations("admin-1", "", toJsonRequest({ ...NEW_ROW_PAYLOAD, position: 0 }))).toBe(409)
})

test("a non-admin is refused every route before any read or write", async () => {
	expect(await requestRecommendations("user-1", "")).toBe(403)
	expect(await requestRecommendations("user-1", "", toJsonRequest(NEW_ROW_PAYLOAD))).toBe(403)
	expect(await requestRecommendations("user-1", "/row-1", { method: "DELETE" })).toBe(403)
	expect(sentQueries).toEqual([])
})

test("a saved row is in the next read, and the save records the admin", async () => {
	// a read that fills the cache, then the add
	expect(await loadPerformanceLines()).toHaveLength(3)
	expect(await requestRecommendations("admin-1", "", toJsonRequest(NEW_ROW_PAYLOAD))).toBe(200)
	expect(toRecommendationWrites()[0]?.values).toContain("admin-1")

	// the add dropped the cache, so the next read reads the table with the new row last
	tableRows = [...SEEDED_ROWS, ["performance", "default", "large", 3, "Cursor", "Fable 5.2", "high", null]]
	const lines = await loadPerformanceLines()
	expect(lines.at(-1)).toEqual({ codingAgent: "Cursor", modelName: "Fable 5.2", modelEffortName: "high", note: null })
})

test("an edited row shows on the next read with its position kept", async () => {
	// the recommended line read, then its model name saved
	expect((await loadPerformanceLines())[0]?.modelName).toBe("Fable 5.2")
	const editedPayload = { ...NEW_ROW_PAYLOAD, position: 0, codingAgent: "Claude Code", modelName: "Fable 5.3" }
	expect(await requestRecommendations("admin-1", "/row-1", toJsonRequest(editedPayload, "PUT"))).toBe(200)

	// the next read shows the saved name
	tableRows = [
		["performance", "default", "large", 0, "Claude Code", "Fable 5.3", "high", null],
		...SEEDED_ROWS.slice(1),
	]
	expect((await loadPerformanceLines())[0]?.modelName).toBe("Fable 5.3")
})

test("the lowest position left is the recommended line once the position 0 row is deleted", async () => {
	// the delete drops the cache
	expect(await loadPerformanceLines()).toHaveLength(3)
	expect(await requestRecommendations("admin-1", "/row-1", { method: "DELETE" })).toBe(200)

	// the row at position 1 is first, and the row at position 2 follows it
	tableRows = SEEDED_ROWS.slice(1)
	const lines = await loadPerformanceLines()
	expect(lines.map((line) => line.codingAgent)).toEqual(["Codex", "Claude Code"])
})

test("deleting every row is allowed and leaves no line", async () => {
	// three deletes, each allowed
	for (const rowId of ["row-0", "row-1", "row-2"]) {
		expect(await requestRecommendations("admin-1", `/${rowId}`, { method: "DELETE" })).toBe(200)
	}

	// an empty table reads no line, and a missing row is not found
	tableRows = []
	expect(await loadPerformanceLines()).toEqual([])
	stubConnectionPool(() => [])
	expect(await requestRecommendations("admin-1", "/row-9", { method: "DELETE" })).toBe(404)
})

test("a read that fails returns no line and is read again next time", async () => {
	// the first read fails, the second reads the table
	let isTableReadable = false
	stubConnectionPool(() => {
		if (!isTableReadable) {
			throw new Error("connection refused")
		}
		return SEEDED_ROWS
	})

	// the failed read is not stored, so the table is read again
	expect(await loadPerformanceLines()).toEqual([])
	isTableReadable = true
	expect(await loadPerformanceLines()).toHaveLength(3)
})

test("a read of one fix effort keeps out every other fix effort's lines", async () => {
	// a small line beside the large ones
	tableRows = [["performance", "default", "small", 0, "Claude Code", "Haiku 5.5", "low", null], ...SEEDED_ROWS]

	// the large read holds the three large lines, and the small read the one small line
	expect(await loadPerformanceLines()).toHaveLength(3)
	const smallLines = await loadFixPromptModelLines({
		inspectionKind: "performance",
		caseName: "default",
		fixEffort: "small",
	})
	expect(smallLines).toEqual([
		{ codingAgent: "Claude Code", modelName: "Haiku 5.5", modelEffortName: "low", note: null },
	])
})

test("a Security row names Claude Code on Opus, and the read returns Security's lines by fix effort", async () => {
	// a Codex row and a Claude Code row on Fable are refused, with the rows unchanged
	const securityPayload = { ...NEW_ROW_PAYLOAD, inspectionKind: "security" as const }
	for (const refusedPayload of [
		{ ...securityPayload, codingAgent: "Codex", modelName: "GPT-6.2 Astra" },
		{ ...securityPayload, codingAgent: "Claude Code", modelName: "Fable 5.2" },
	]) {
		expect(await requestRecommendations("admin-1", "", toJsonRequest(refusedPayload))).toBe(400)
		expect(await requestRecommendations("admin-1", "/row-1", toJsonRequest(refusedPayload, "PUT"))).toBe(400)
	}
	expect(toRecommendationWrites()).toEqual([])

	// a Claude Code row on Opus is saved
	const allowedPayload = { ...securityPayload, codingAgent: "Claude Code", modelName: "Opus 5.5" }
	expect(await requestRecommendations("admin-1", "", toJsonRequest(allowedPayload))).toBe(200)

	// the seeded Security lines: Opus 5.5 at medium for a small fix and at high for a large one
	tableRows = [
		...SEEDED_ROWS,
		["security", "default", "large", 1, "Claude Code", "Opus 5.5", "high", null],
		["security", "default", "small", 1, "Claude Code", "Opus 5.5", "medium", null],
	]
	const toSecurityLines = (fixEffort: "small" | "large"): ReturnType<typeof loadFixPromptModelLines> =>
		loadFixPromptModelLines({ inspectionKind: "security", caseName: "default", fixEffort })
	expect(await toSecurityLines("small")).toEqual([
		{ codingAgent: "Claude Code", modelName: "Opus 5.5", modelEffortName: "medium", note: null },
	])
	expect(await toSecurityLines("large")).toEqual([
		{ codingAgent: "Claude Code", modelName: "Opus 5.5", modelEffortName: "high", note: null },
	])
})
