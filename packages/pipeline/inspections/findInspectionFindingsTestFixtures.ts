// the finding work's shared test fixtures: a snapshot of one file and its commit's tree, a report the snapshot bears
// out, the architecture the stubbed read returns, and the stubbed model that answers each loop request with the next
// scripted turn
import { mock, spyOn } from "bun:test"
import { restoreConnectionPool } from "@carlnotes/db/connectionPoolStub"
import type * as models from "@carlnotes/models/models"
import * as monitoring from "@carlnotes/server/monitoring"
import { findInspectionFindings } from "./findInspectionFindings"
import { createMemoryCheckpointStore } from "./inspectionCheckpoint"
import { stubInspectModel, toStubTextTurn, toStubUsage } from "./inspectionModelTestStub"
import { PRIVATE_REPOSITORY } from "./packageRepositoryTestFixtures"
import { readTestSource } from "./sourceReadTestFixtures"

// a scripted turn of the stubbed model
type ScriptedTurn = Partial<models.Anthropic.Beta.BetaMessage>

// a snapshot of one file whose loop reads each order's customer, and the commit's tree, which holds one more file
const ORDERS_TEXT = [
	"export async function listOrders(db) {",
	"  for (const order of orders) await db.customer(order)",
	"}",
]
export const SNAPSHOT_FILES = new Map([["apps/api/orders.ts", ORDERS_TEXT.join("\n")]])
export const TREE_ENTRIES = [
	{ path: "apps/api/orders.ts", size: 90 },
	{ path: "packages/db/customers.ts", size: 400 },
]

// a report the snapshot bears out
export const ORDERS_REPORT = {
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
export const ARCHITECTURE_TEXT = JSON.stringify({
	components: [{ name: "api", role: "Serves orders.", filePaths: ["apps/api/orders.ts"] }],
	edges: [],
	groups: [{ name: "Requests", componentNames: ["api"] }],
	riskPlaces: [],
})

// the stubbed turns in order, and each request the stubbed model was sent
const scriptedMessages: ScriptedTurn[] = []
export const sentRequests: Record<string, unknown>[] = []

/**
 * Stubs the model to answer each loop request with the next scripted turn and the architecture read with the fixture's
 * architecture, and keeps the error reports quiet.
 */
export function stubInspectionFindingModel(): void {
	// no scripted turn and no sent request yet
	scriptedMessages.length = 0
	sentRequests.length = 0

	// the model, and the error reports kept quiet
	stubInspectModel(async (request) => {
		sentRequests.push(request)
		return request.tools ? scriptedMessages.shift() : toStubTextTurn(ARCHITECTURE_TEXT)
	})
	spyOn(monitoring, "reportError").mockImplementation(() => undefined)
	spyOn(monitoring, "reportErrorName").mockImplementation(() => undefined)
}

/**
 * Puts every spy and the connection pool back.
 */
export function restoreInspectionFindingModel(): void {
	mock.restore()
	restoreConnectionPool()
}

/**
 * Replaces the turns the stubbed model answers the loop's requests with, in order.
 */
export function scriptTurns(turns: ScriptedTurn[]): void {
	scriptedMessages.splice(0, scriptedMessages.length, ...turns)
}

/**
 * Returns a turn that calls one tool.
 */
export function toToolTurn(name: string, input: unknown, outputTokens?: number): ScriptedTurn {
	const toolUse = { type: "tool_use", id: `call-${crypto.randomUUID()}`, name, input }
	return { stop_reason: "tool_use", content: [toolUse], usage: toStubUsage(outputTokens) } as never
}

/**
 * Returns a turn that reads a file of the snapshot, the orders file unless another is named.
 */
export function toReadFileTurn(path = "apps/api/orders.ts", outputTokens?: number): ScriptedTurn {
	return toToolTurn("readFile", { path }, outputTokens)
}

/**
 * Returns a session's turns: one read of the orders file, then a final message with no risk places.
 */
export function toReadAndFinishTurns(): ScriptedTurn[] {
	return [toReadFileTurn(), toStubTextTurn('{"riskPlaces": []}')]
}

/**
 * Returns whether a request's conversation has read a file already, so a stub can read once and then finish.
 */
export function hasReadFile(request: Record<string, unknown>): boolean {
	const messages = (request.messages ?? []) as { role: string; content: unknown }[]
	return messages.some(
		(message) =>
			message.role === "assistant" &&
			Array.isArray(message.content) &&
			message.content.some((block) => block.type === "tool_use" && block.name === "readFile"),
	)
}

/**
 * Runs the legacy single-session finding work over the fixture's snapshot with a reservation and a store.
 */
export function findFixtureInspectionFindings(
	reservedCents = 53_000,
	checkpointStore = createMemoryCheckpointStore(),
): ReturnType<typeof findInspectionFindings> {
	return findInspectionFindings({
		readerVersion: 1,
		inspectionKind: "performance",
		snapshotFiles: SNAPSHOT_FILES,
		repository: PRIVATE_REPOSITORY,
		sourceRead: readTestSource(SNAPSHOT_FILES),
		treeEntries: TREE_ENTRIES,
		context: { releases: [], pages: [], costDollars: 0 },
		modulePaths: ["apps/api"],
		reservedCents,
		checkpointStore,
	})
}

/**
 * Runs the finding work over the fixture's snapshot in the separate subject sessions that new inspections run.
 */
export function readInspectionSubjects(
	inspectionKind: "quality" | "performance" | "security",
	checkpointStore: ReturnType<typeof createMemoryCheckpointStore>,
	signal?: AbortSignal,
): ReturnType<typeof findInspectionFindings> {
	return findInspectionFindings({
		inspectionKind,
		snapshotFiles: SNAPSHOT_FILES,
		repository: PRIVATE_REPOSITORY,
		sourceRead: readTestSource(SNAPSHOT_FILES, inspectionKind),
		treeEntries: TREE_ENTRIES,
		context: { releases: [], pages: [], costDollars: 0 },
		modulePaths: null,
		reservedCents: 53000,
		checkpointStore,
		signal,
	})
}

/**
 * Returns the loop's requests, which bind tools, and leaves out the architecture read's, which binds none.
 */
export function toLoopRequests(): Record<string, unknown>[] {
	return sentRequests.filter((request) => request.tools)
}

/**
 * Returns a field of the loop's request at an index, or an empty list if there is none.
 */
export function readLoopRequestList(requestIndex: number, field: string): Record<string, unknown>[] {
	return (toLoopRequests()[requestIndex]?.[field] ?? []) as Record<string, unknown>[]
}
