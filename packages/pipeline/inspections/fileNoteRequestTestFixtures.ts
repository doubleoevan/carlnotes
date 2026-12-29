import { expect, spyOn } from "bun:test"
import * as proxy from "@carlnotes/models/litellmProxy"
import { findInspectionFindings } from "./findInspectionFindings"
import { ARCHITECTURE_TEXT } from "./findInspectionFindingsTestFixtures"
import { createMemoryCheckpointStore } from "./inspectionCheckpoint"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import { PRIVATE_REPOSITORY } from "./packageRepositoryTestFixtures"
import { PRIVATE_FEED_PATTERN } from "./privateFeedTestFixtures"
import { readSnapshotSource } from "./readAvailableSource"

// Keep the note independent of the private feed address.
function replyWithOrders(data: string): ReturnType<typeof toStubTextTurn> {
	const files = JSON.parse(data) as { id: number; declarations: number[]; source: string }[]
	return toStubTextTurn(
		JSON.stringify(
			files.map(({ id, declarations, source }) => ({
				id,
				facts: declarations.map((line) => ({
					line,
					purpose: "List orders",
					operations: [],
					flows: [],
					packages: [],
				})),
				leads: source.includes("db.query")
					? [
							{
								kind: "performance",
								findingType: "synchronousIoOnHotPath",
								subject: "hotPathIo",
								reason: "Read on request path",
								strength: "strong",
								line: 1,
							},
						]
					: [],
			})),
		),
	)
}

// Complete the tool session without introducing any new source in the verdict.
function rejectAfterRead(body: string): ReturnType<typeof toStubTextTurn> {
	expect(body).not.toMatch(PRIVATE_FEED_PATTERN)
	expect(body).toContain("stands for a private package server")
	const lines = [{ path: "src/orders.ts", line: 1 }]
	const reason = "The callback schedules a query. There is no synchronous filesystem operation."
	return toStubTextTurn(JSON.stringify([{ id: 0, lines, reason }]))
}

// Ask for the range once and let the ordinary finder make the cited decision.
function replyToOrdersLead(first: string, body: string, tools: unknown): ReturnType<typeof toStubTextTurn> {
	if (tools) {
		return rejectAfterRead(body)
	}
	// Require the first two turns to run without tools.
	expect(tools).toBeUndefined()
	if (first.includes('"followUp":')) {
		return toStubTextTurn("[]")
	}
	return toStubTextTurn(JSON.stringify([{ id: 0, read: [{ path: "nuget.config", startLine: 1, endLine: 70 }] }]))
}

// Exercise both file discovery and the judgment on the masked source.
export async function sendFileRequests(stage: "read" | "analysis", feed: string): Promise<string[]> {
	spyOn(proxy, "configuredModelId").mockReturnValue("claude-fable-5-2")
	const snapshotFiles = new Map([
		["src/orders.ts", "export const orders = list.map(order=>db.query(order))"],
		["nuget.config", feed],
	])
	const requests: string[] = []
	stubInspectModel(async (request) => {
		const body = JSON.stringify(request)
		const first = (request.messages as { content: string }[])[0]?.content
		// Exercise both the exact range and the fallback conversation.
		if (typeof first === "string" && first.includes('{"leads":')) {
			if (stage === "analysis" && !request.tools) {
				requests.push(body)
			}
			return replyToOrdersLead(first, body, request.tools)
		}
		// Match only a fenced batch of files.
		const data =
			typeof first === "string"
				? first.split("\n").find((line) => line.startsWith('[{"id":') && line.includes('"declarations"'))
				: undefined
		if (!data) {
			return toStubTextTurn(ARCHITECTURE_TEXT)
		}
		// Keep the requests separate for each assertion.
		if (stage === "read") {
			requests.push(body)
		}
		return replyWithOrders(data)
	})
	// Exercise the production mask on the initial and follow-up requests.
	await findInspectionFindings({
		useFileNotes: true,
		inspectionKind: "performance",
		snapshotFiles,
		repository: PRIVATE_REPOSITORY,
		sourceRead: await readSnapshotSource({ snapshotFiles, inspectionKind: "performance" }),
		treeEntries: [...snapshotFiles].map(([path, text]) => ({ path, size: text.length })),
		context: { releases: [], pages: [], costDollars: 0 },
		modulePaths: null,
		reservedCents: 53000,
		checkpointStore: createMemoryCheckpointStore(),
	})
	return requests
}
