import { expect, test } from "bun:test"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import {
	createMemoryCheckpointStore,
	type InspectionFindingPassCheckpoint,
	toFreshInspectionFindingPass,
} from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import { recordFinderToolCalls, toReadCoverage } from "./pairedReadCoverage"

// two selected files: one the finder reads whole, one it never opens
const SELECTED_FILES = new Map([
	["src/routes.ts", "a\nb\nc"],
	["src/unopened.ts", "x\ny"],
])

// a saved pass whose session holds one answered readFile call, one answered search, and one call still unanswered
function toPass(subjectIndex: number): InspectionFindingPassCheckpoint {
	return {
		...toFreshInspectionFindingPass(5),
		subjectIndex,
		messages: [
			{
				role: "assistant",
				content: [
					{ type: "tool_use", id: "read-1", name: "readFile", input: { path: "./src/routes.ts" } },
					{ type: "tool_use", id: "search-1", name: "searchText", input: { pattern: "token" } },
					{ type: "tool_use", id: "read-2", name: "readFile", input: { path: "src/unopened.ts" } },
				],
			},
			{
				role: "user",
				content: [
					{ type: "tool_result", tool_use_id: "read-1", content: '{"path":"src/routes.ts"}\n1\ta\n2\tb\n3\tc' },
					{ type: "tool_result", tool_use_id: "search-1", content: "src/routes.ts:2: b" },
				],
			},
		],
	}
}

// a finder attempt for a subject, with its tokens, cost, and measured tool calls
function toAttempt(inspectionSubject: string, tools: InspectionModelAttempt["tools"]): InspectionModelAttempt {
	return {
		id: `attempt-${inspectionSubject}`,
		inspectionId: "inspection-1",
		role: "finder",
		subject: inspectionSubject,
		step: 1,
		logicalCallId: "call-1",
		attempt: 1,
		payer: "platform",
		alias: "health-inspection-security-full",
		effort: "high",
		startedAt: 0,
		durationMs: 1000,
		status: "succeeded",
		receipt: null,
		requestedLifetime: "5m",
		effectiveLifetime: "5m",
		tokens: { input: 2, output: 10, cacheRead: 100, cacheWrite: 50, fiveMinuteWrites: 50, hourWrites: 0 },
		rates: { inputCostPerToken: 0, cacheReadInputTokenCost: 0, cacheCreationInputTokenCost: 0, outputCostPerToken: 0 },
		costDollars: 0.25,
		tools,
	}
}

test("a file's own conversation adds its answered calls", async () => {
	// keep the session under its file, as a judgment that runs beside others does
	const { checkpointStore, toolCalls } = recordFinderToolCalls(createMemoryCheckpointStore(), ["injection"])
	const { messages, ...filePass } = toPass(0)
	const openFileJudgments = { "src/routes.ts": { messages } }
	await checkpointStore.write(
		{ pass: { ...filePass, messages: [], openFileJudgments }, architecture: null, rechecks: null },
		0,
	)
	expect(toolCalls.map((toolCall) => toolCall.name)).toEqual(["readFile", "searchText"])
})

test("a paired read's coverage counts each answered call once, with its subject and the lines it read", async () => {
	// the same session saved twice records its calls once, and the unanswered call not at all
	const { checkpointStore, toolCalls } = recordFinderToolCalls(createMemoryCheckpointStore(), ["injection", "secrets"])
	for (let i = 0; i < 2; i++) {
		await checkpointStore.write({ pass: toPass(1), architecture: null, rechecks: null }, 0)
	}
	expect(toolCalls).toEqual([
		{ subject: "secrets", name: "readFile", path: "src/routes.ts", lines: [1, 2, 3] },
		{ subject: "secrets", name: "searchText", path: null, lines: [] },
	])

	// the read opened one of its two files whole, and its subject's calls match the calls its attempt measured
	const measuredTools = [
		{ name: "readFile", resultBytes: 30 },
		{ name: "searchText", resultBytes: 20 },
	]
	const readCoverage = toReadCoverage(SELECTED_FILES, toolCalls, [toAttempt("secrets", measuredTools)])
	expect(readCoverage.selected).toEqual({ files: 2, lines: 5 })
	expect(readCoverage.read).toEqual({ files: 1, lines: 3, wholeFiles: 1 })
	expect(readCoverage.unopened).toEqual(["src/unopened.ts"])
	expect(readCoverage.subjects).toEqual([
		{
			subject: "secrets",
			recordedCalls: { readFile: 1, searchText: 1 },
			measuredCalls: { readFile: 1, searchText: 1 },
			files: 1,
			lines: 3,
			attempts: 1,
			tokens: { input: 2, cacheRead: 100, cacheWrite: 50, output: 10 },
			toolBytes: 50,
			costDollars: 0.25,
		},
	])
})
