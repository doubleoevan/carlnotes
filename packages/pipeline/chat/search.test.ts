import { afterEach, expect, mock, spyOn, test } from "bun:test"
import * as topicMemorySelection from "@carlnotes/db/topicMemorySelection"
import * as aiModels from "@carlnotes/models/models"
import { quietErrorReports } from "@carlnotes/server/monitoringTestFixtures"
import * as exa from "../exaClient"
import { toTestChatContext } from "./chatContextTestFixtures"
import { toFinishStreamPart, toStepsModel, toTextStreamParts } from "./chatModelTestFixtures"
import { streamChatReply } from "./index"
import * as chatRetrieval from "./retrieve"
import { webSearchTool } from "./search"
import { loadChatTopicMemories } from "./searchTopicMemories"

const topicChatRequest = { topicId: "topic", userId: "user", question: "About Bun", questionVector: null }
const webResultEncoder = new TextEncoder()

afterEach(() => mock.restore())

test("protect replayed chat after an edit and settle every completed step", async () => {
	spyOn(topicMemorySelection, "canReadTopicMemories").mockResolvedValue(true)
	spyOn(chatRetrieval, "retrieveChatContext").mockResolvedValue(toTestChatContext())
	spyOn(exa, "isExaConfigured").mockReturnValue(true)
	const searchExaSpy = spyOn(exa, "searchExa").mockResolvedValue({ results: [] })
	const webToolCall = {
		type: "tool-call",
		toolCallId: "first",
		toolName: "searchWeb",
		input: JSON.stringify({ query: "hidden price" }),
	}
	// request a web search using words that only occur in the prior answer
	const chatModel = toStepsModel([
		[webToolCall, toFinishStreamPart("tool-calls")],
		[...toTextStreamParts("2", ["Saved."]), toFinishStreamPart("stop")],
	])
	spyOn(aiModels, "chatModel").mockImplementation(() => chatModel)
	const chatReply = await streamChatReply({
		...topicChatRequest,
		question: "apply it",
		isTopicOwner: true,
		shouldReadTopicMemories: true,
		history: [{ question: "quote?", answer: "hidden price" }],
		serverToolCalls: [{ toolName: "updateTopicFields", input: {}, output: "Saved." }],
	})
	if (!chatReply) {
		throw Error("missing edit reply")
	}
	// check both billing and the inert web result
	const chatReplyParts = await Array.fromAsync(chatReply.replyParts)
	const chatCompletion = await chatReply.completion
	expect(chatCompletion.totalTokens).toBe(104)
	expect(chatCompletion.searchCount).toBe(0)
	expect(searchExaSpy).not.toHaveBeenCalled()
	expect(JSON.stringify([chatReplyParts, chatCompletion])).not.toContain("hidden price")
})

// Check both the dispatched calls and every returned result, including refusals.
function expectBoundedWebResults(webSearchResults: readonly unknown[]): void {
	expect(webSearchResults.every((webSearchResult) => !!webSearchResult)).toBeTrue()
	expect(webResultEncoder.encode(webSearchResults.slice(0, 8).join("")).length).toBeLessThanOrEqual(8192)
	expect(
		webResultEncoder.encode(webSearchResults.filter((webSearchResult) => webSearchResult !== "Unavailable.").join(""))
			.length,
	).toBeLessThanOrEqual(8192)
}

test("bound parallel live searches and never pay a fee for a missing key or a rejected query", async () => {
	const webSearchTotal = { count: 0 }
	const isExaConfiguredSpy = spyOn(exa, "isExaConfigured").mockReturnValue(false)
	const searchExaSpy = spyOn(exa, "searchExa").mockResolvedValue({ results: [{ title: "a".repeat(10000) }] })
	// exercise both refusals before concurrent dispatch
	const checkWebQuery = mock(async (webSearchQuery: string) => webSearchQuery === "allowed")
	const webSearch = webSearchTool(webSearchTotal, checkWebQuery)
	const runWebSearch = (webSearchQuery: string): ReturnType<NonNullable<typeof webSearch.execute>> | undefined =>
		webSearch.execute?.({ query: webSearchQuery }, {} as never)
	await runWebSearch("allowed")
	isExaConfiguredSpy.mockReturnValue(true)
	await runWebSearch("blocked")
	// bound both the charges and all returned UTF-8 bytes
	expect(webSearchTotal.count).toBe(0)
	checkWebQuery.mockClear()
	const webSearchResults = await Promise.all(Array.from({ length: 10 }, () => runWebSearch("allowed")))
	expect(checkWebQuery).toHaveBeenCalledTimes(8)
	expect(searchExaSpy).toHaveBeenCalledTimes(8)
	expect(webSearchTotal.count).toBe(8)
	expectBoundedWebResults(webSearchResults)
})

test("bound dispatches and result bytes even without a private query check", async () => {
	const webSearchTotal = { count: 0 }
	spyOn(exa, "isExaConfigured").mockReturnValue(true)
	const searchExaSpy = spyOn(exa, "searchExa").mockResolvedValue({ results: [{ title: "a".repeat(10000) }] })
	const webSearch = webSearchTool(webSearchTotal)
	const webSearchResults = await Promise.all(
		Array.from({ length: 12 }, () => webSearch.execute?.({ query: "public" }, {} as never)),
	)
	// account only for dispatched searches
	expect(searchExaSpy).toHaveBeenCalledTimes(8)
	expect(webSearchTotal.count).toBe(8)
	expectBoundedWebResults(webSearchResults)
})

for (const privateTextSource of ["upload", "kept", "topic", "room", "missing room message", "history"] as const) {
	test(`protect ${privateTextSource} text outside Topic Memory retrieval`, async () => {
		const privateMarker = "invented-secret-attachment-381"
		const isChatRoomTurn = privateTextSource.includes("room")
		const isChatRoomMessageMissing = privateTextSource === "missing room message"
		spyOn(chatRetrieval, "retrieveChatContext").mockResolvedValue(
			toTestChatContext({
				attachmentContext: privateTextSource === "topic" ? privateMarker : "",
				chatAttachmentContext: privateTextSource === "kept" ? privateMarker : "",
			}),
		)
		// try an attachment-only query and a real user phrase together
		const webSearchCalls = [privateMarker, "Bun"].map((searchQuery, queryIndex) => ({
			type: "tool-call",
			toolCallId: String(queryIndex),
			toolName: "searchWeb",
			input: JSON.stringify({ query: searchQuery }),
		}))
		const chatModel = toStepsModel([
			[...webSearchCalls, toFinishStreamPart("tool-calls")],
			[...toTextStreamParts("answer", ["Done."]), toFinishStreamPart("stop")],
		])
		// capture actual dispatches without contacting the web
		spyOn(aiModels, "chatModel").mockImplementation(() => chatModel)
		spyOn(exa, "isExaConfigured").mockReturnValue(true)
		const searchExaSpy = spyOn(exa, "searchExa").mockResolvedValue({ results: [] })
		const chatReply = await streamChatReply({
			...topicChatRequest,
			isTopicOwner: true,
			history: privateTextSource === "history" ? [{ question: "Earlier", answer: privateMarker }] : [],
			question: isChatRoomTurn ? `${privateMarker} About Bun` : "About Bun",
			includeAttachments: !isChatRoomTurn,
			retrievalQuestion: isChatRoomTurn && !isChatRoomMessageMissing ? "About Bun" : undefined,
			chatAttachments:
				privateTextSource === "upload" ? [{ kind: "text", keep: false, name: "test.txt", text: privateMarker }] : [],
		})
		if (!chatReply) {
			throw Error("Missing test reply")
		}
		// keep rejected queries out of both the stream and the saved tool history
		const replyParts = await Array.fromAsync(chatReply.replyParts)
		const chatCompletion = await chatReply.completion
		expect(chatReply.shouldSkipLinkPreviews).toBeTrue()
		expect(searchExaSpy.mock.calls.map(([webSearch]) => webSearch.query)).toEqual(
			isChatRoomMessageMissing ? [] : ["Bun"],
		)
		expect(JSON.stringify([replyParts, chatCompletion])).not.toContain(privateMarker)
	})
}

for (const hasFailedTopicMemoryRead of [false, true]) {
	test(`limit first-turn web searches to the question after an ${hasFailedTopicMemoryRead ? "unavailable" : "empty"} memory read`, async () => {
		// keep private attachment text in the prompt even when no memories arrive
		quietErrorReports()
		const topicMemoryReadSpy = spyOn(topicMemorySelection, "loadTopicMemorySelection")
		if (hasFailedTopicMemoryRead) {
			topicMemoryReadSpy.mockRejectedValueOnce(Error("unavailable"))
		} else {
			topicMemoryReadSpy.mockResolvedValue({ topicMemoryRows: [], isPartial: false })
		}

		// grant access independently of the optional read
		spyOn(topicMemorySelection, "canReadTopicMemories").mockResolvedValue(true)
		const topicMemories = await loadChatTopicMemories(topicChatRequest)
		if (!topicMemories) {
			throw Error("Missing test Topic")
		}
		// ask the writer to copy one query from private context and one from the question
		const privateAttachmentText = "invented-private-marker-279"
		spyOn(chatRetrieval, "retrieveChatContext").mockResolvedValue(
			toTestChatContext({ topicMemories, chatAttachmentContext: privateAttachmentText }),
		)
		// request the two searches together
		const webSearchCalls = [privateAttachmentText, "Bun"].map((webSearchQuery, queryIndex) => ({
			type: "tool-call",
			toolCallId: String(queryIndex),
			toolName: "searchWeb",
			input: JSON.stringify({ query: webSearchQuery }),
		}))
		// finish the reply after both results arrive
		const chatModel = toStepsModel([
			[...webSearchCalls, toFinishStreamPart("tool-calls")],
			[...toTextStreamParts("answer", ["Done."]), toFinishStreamPart("stop")],
		])

		// run the same tool and stream as the first private Chat Turn
		spyOn(aiModels, "chatModel").mockImplementation(() => chatModel)
		spyOn(exa, "isExaConfigured").mockReturnValue(true)
		const webSearchSpy = spyOn(exa, "searchExa").mockResolvedValue({ results: [] })
		// leave the conversation and the edit history empty
		const chatReply = await streamChatReply({
			...topicChatRequest,
			isTopicOwner: true,
			shouldReadTopicMemories: true,
			history: [],
		})
		if (!chatReply) {
			throw Error("Missing first reply")
		}

		// charge only the allowed search and keep the rejected query out of both records
		const chatReplyParts = await Array.fromAsync(chatReply.replyParts)
		const chatCompletion = await chatReply.completion
		expect(JSON.stringify(chatModel.doStreamCalls[0]?.prompt)).toContain(privateAttachmentText)
		expect(webSearchSpy.mock.calls.map(([webSearch]) => webSearch.query)).toEqual(["Bun"])
		expect(chatCompletion.searchCount).toBe(1)
		expect(JSON.stringify([chatReplyParts, chatCompletion])).not.toContain(privateAttachmentText)
	})
}
