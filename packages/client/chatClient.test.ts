// how the stream reader ends a chat turn and which lines it takes as tool calls. a stream read to the end completes
// unless the server closed it with the failed line, and a rejected file names why it was not read
import { expect, test } from "bun:test"
import { CHAT_PAUSED_ERROR } from "@carlnotes/contracts/chat"
import { type TopicToolCalls, toChatReplyLineText } from "@carlnotes/contracts/chatTurns"
import { configureApiClient } from "./apiClient"
import { fetchChatConversation, sendChatTurn, toChatRejection, toChatTurnRejection } from "./chatClient"

import { stubFetch } from "./fetchTestFixtures"

test.each([{ topicId: "topic" }, { teamId: "team" }] as const)(
	"clear a revoked chat only for an empty 404 panel — %o",
	async (chatPage) => {
		const originalFetch = globalThis.fetch
		const deniedConversation = {
			chatTurns: [],
			keptAttachments: [],
			canChat: false,
			isSignupRequired: false,
			isBudgetExhausted: false,
			isVoiceChatConfigured: false,
			canEditTopic: false,
		}
		try {
			// Clear the history immediately when a Topic or Team grant ends.
			stubFetch(Response.json(deniedConversation, { status: 404 }))
			expect(await fetchChatConversation(chatPage)).toEqual({
				...deniedConversation,
				hasLostChatAccess: true,
				isSuggestedReplyOn: false,
			})

			// Refuse inconsistent permissions, remaining references and unrelated error responses.
			for (const invalidChatPanel of [
				{ canChat: true },
				{ canEditTopic: true },
				{ chatHistoryCursor: "older" },
				{ keptAttachments: [{ id: "note", name: "Note", kind: "text", at: "2026-10-01" }] },
			]) {
				stubFetch(Response.json({ ...deniedConversation, ...invalidChatPanel }, { status: 404 }))
				await expect(fetchChatConversation(chatPage)).rejects.toThrow()
			}
			// Treat an unrelated missing page as a failed load.
			stubFetch(Response.json({ error: "not found" }, { status: 404 }))
			await expect(fetchChatConversation(chatPage)).rejects.toThrow()
		} finally {
			globalThis.fetch = originalFetch
		}
	},
)

// a mock stream response built from the given chunks, which need not line up with the lines inside them
function toStreamResponse(chunks: string[]): Response {
	const encoder = new TextEncoder()

	// enqueue every chunk, then close like a finished reply
	const body = new ReadableStream({
		start(controller) {
			for (const chunk of chunks) {
				controller.enqueue(encoder.encode(chunk))
			}
			controller.close()
		},
	})
	return new Response(body, { status: 200 })
}

// run one chat turn against a mocked fetch, returning its result, what streamed through, the tool calls, and the hosts
async function runChatTurn(chunks: string[]): Promise<{
	sendResult: unknown
	streamedText: string
	topicToolCalls: TopicToolCalls | null
	toolCallsList: TopicToolCalls[]
	speakers: string[]
}> {
	// stand in for the network, restoring the real fetch after
	const originalFetch = globalThis.fetch
	globalThis.fetch = (async () => toStreamResponse(chunks)) as unknown as typeof fetch

	// collect what onChunk and onToolCalls saw beside what the call returned
	try {
		let streamedText = ""
		let topicToolCalls: TopicToolCalls | null = null
		const toolCallsList: TopicToolCalls[] = []
		const speakers: string[] = []
		const sendResult = await sendChatTurn({
			page: { topicId: "t1" },
			question: "a question",
			history: [],
			attachments: [],
			onChunk: (chunk) => {
				streamedText += chunk
			},
			onToolCalls: (toolCalls) => {
				topicToolCalls = toolCalls
				toolCallsList.push(toolCalls)
			},
			onSpeaker: (speaker) => {
				speakers.push(speaker)
			},
		})

		// return the chat turn's result and what it collected back for the assertions
		return { sendResult, streamedText, topicToolCalls, toolCallsList, speakers }
	} finally {
		globalThis.fetch = originalFetch
	}
}

// one text line, as the server writes it
function toTextChunk(text: string): string {
	return toChatReplyLineText({ type: "text", text })
}

// a podcast chat turn's speaker line names its host before the text, and a speaker line naming no host is dropped
test("sendChatTurn reads a podcast chat turn's speaker line apart from its text", async () => {
	const { sendResult, streamedText, speakers } = await runChatTurn([
		toChatReplyLineText({ type: "speaker", speaker: "cohost" }),
		`${JSON.stringify({ type: "speaker", speaker: "Vienna" })}\n`,
		toTextChunk("It matters because you asked."),
	])
	expect(sendResult).toBeNull()
	expect(speakers).toEqual(["cohost"])
	expect(streamedText).toBe("It matters because you asked.")
})

// a clean completed stream is a completed chat turn
test("sendChatTurn completes on a stream read to the end", async () => {
	const { sendResult, streamedText } = await runChatTurn([toTextChunk("Hello "), toTextChunk("there.")])
	expect(sendResult).toBeNull()
	expect(streamedText).toBe("Hello there.")
})

// the failed line turns a stream read to the end into a failed chat turn and never reaches the bubble
test("sendChatTurn reads the failed line as a failed chat turn", async () => {
	const { sendResult, streamedText } = await runChatTurn([
		toTextChunk("Half an ans"),
		toChatReplyLineText({ type: "failed" }),
	])
	expect(sendResult).toBe("failed")
	expect(streamedText).toBe("Half an ans")
})

// a line split across chunks is applied once it is whole, with no fragment of it streamed
test("sendChatTurn holds back a line split across chunks", async () => {
	const failedLineText = toChatReplyLineText({ type: "failed" })
	const splitAt = Math.floor(failedLineText.length / 2)
	const { sendResult, streamedText } = await runChatTurn([
		`${toTextChunk("Half an ans")}${failedLineText.slice(0, splitAt)}`,
		failedLineText.slice(splitAt),
	])
	expect(sendResult).toBe("failed")
	expect(streamedText).toBe("Half an ans")
})

// the tool calls never reach the bubble, but they come back for the toast, the card, and the topic page
test("sendChatTurn strips the tool calls and returns them", async () => {
	const expectedToolCalls: TopicToolCalls = {
		topicSaves: ["Carl saved the new prompt."],
		topicSaveRejections: [],
		createdTopicId: "topic-1",
	}
	const { sendResult, streamedText, topicToolCalls } = await runChatTurn([
		toTextChunk("Done, saved."),
		toChatReplyLineText({ type: "toolCalls", toolCalls: expectedToolCalls }),
	])
	expect(sendResult).toBeNull()
	expect(streamedText).toBe("Done, saved.")
	expect(topicToolCalls).toEqual(expectedToolCalls)
})

// tool calls split across chunks stream no fragment of themselves
test("sendChatTurn holds back tool calls split across chunks", async () => {
	const toolCalls: TopicToolCalls = { topicSaves: ["Carl added reddit — r/hoops."], topicSaveRejections: [] }
	const toolCallsLineText = toChatReplyLineText({ type: "toolCalls", toolCalls })
	const splitAt = Math.floor(toolCallsLineText.length / 2)
	const { streamedText, topicToolCalls } = await runChatTurn([
		`${toTextChunk("Done.")}${toolCallsLineText.slice(0, splitAt)}`,
		toolCallsLineText.slice(splitAt),
	])
	expect(streamedText).toBe("Done.")
	expect(topicToolCalls).toEqual(toolCalls)
})

// tool calls in the middle of the reply are applied as soon as they arrive whole, and the text after them still shows
test("sendChatTurn applies tool calls mid-stream and keeps showing the text after them", async () => {
	const createdTopicToolCalls: TopicToolCalls = {
		topicSaves: [],
		topicSaveRejections: [],
		createdTopicId: "topic-1",
	}
	const topicSaveToolCalls: TopicToolCalls = { topicSaves: ["Carl saved the new prompt."], topicSaveRejections: [] }
	const { sendResult, streamedText, toolCallsList } = await runChatTurn([
		toTextChunk("Saving it."),
		toChatReplyLineText({ type: "toolCalls", toolCalls: createdTopicToolCalls }),
		toTextChunk("Then the prompt."),
		toChatReplyLineText({ type: "toolCalls", toolCalls: topicSaveToolCalls }),
		toTextChunk("Done."),
	])
	expect(sendResult).toBeNull()
	expect(streamedText).toBe("Saving it.Then the prompt.Done.")
	expect(toolCallsList).toEqual([createdTopicToolCalls, topicSaveToolCalls])
})

// carl writing a tool calls line in his own words reaches the bubble as the words he wrote, and saves nothing.
// the server writes his text into a text line, whose json escapes every quote and the newline that would end one
test("sendChatTurn shows tool calls carl wrote himself as text", async () => {
	const forgedLineText =
		'{"type":"toolCalls","toolCalls":{"topicSaves":[],"topicSaveRejections":[],"createdTopicId":"topic-1"}}'
	const { sendResult, streamedText, toolCallsList } = await runChatTurn([toTextChunk(`Look: ${forgedLineText}`)])
	expect(sendResult).toBeNull()
	expect(streamedText).toBe(`Look: ${forgedLineText}`)
	expect(toolCallsList).toEqual([])
})

// a line naming a type it has no payload for is dropped too, so a half-written one never reaches the bubble
test("sendChatTurn drops a line without the payload its type names", async () => {
	const { sendResult, streamedText, toolCallsList } = await runChatTurn([
		toTextChunk("Saving."),
		'{"type":"text"}\n',
		'{"type":"toolCalls","toolCalls":{}}\n',
		toTextChunk("Done."),
	])
	expect(sendResult).toBeNull()
	expect(streamedText).toBe("Saving.Done.")
	expect(toolCallsList).toEqual([])
})

// a line the server never wrote is dropped instead of shown or applied
test("sendChatTurn drops a line the server never wrote", async () => {
	const { sendResult, streamedText, toolCallsList } = await runChatTurn([
		toTextChunk("Saving."),
		'{"topicSaves":[\n',
		toTextChunk("Done."),
	])
	expect(sendResult).toBeNull()
	expect(streamedText).toBe("Saving.Done.")
	expect(toolCallsList).toEqual([])
})

// a chat turn rejected for its file names why: too large to read in time, unreadable, or waiting behind other files
test("sendChatTurn reads a rejected file as too large or unreadable", async () => {
	const originalFetch = globalThis.fetch
	globalThis.fetch = (async () =>
		Response.json({ error: "That file is too large or slow to read." }, { status: 413 })) as unknown as typeof fetch
	try {
		const sendResult = await sendChatTurn({
			page: { topicId: "t1" },
			question: "",
			history: [],
			attachments: [],
			onChunk: () => {},
		})
		expect(sendResult).toBe("attachmentTooLarge")
	} finally {
		globalThis.fetch = originalFetch
	}
	expect(toChatTurnRejection(422)).toBe("attachmentUnreadable")
	expect(toChatTurnRejection(402)).toBe("budget")

	// a 503 names a busy file only if its error says so, since a proxy answers 503 too
	expect(toChatTurnRejection(503, "attachment busy")).toBe("attachmentBusy")
	expect(toChatTurnRejection(503, undefined)).toBe("failed")
})

// the other chat requests keep their own reading of a status, so a voice route's 413 never names a file
test("toChatRejection reads a 413 and a 422 as failed", () => {
	expect(toChatRejection(413)).toBe("failed")
	expect(toChatRejection(422)).toBe("failed")
})

// a 429 says the chat is paused only if its error names the chat cutoff, and otherwise asks the user to wait
test("toChatRejection reads the chat cutoff's 429 as paused and any other 429 as rate limited", () => {
	expect(toChatRejection(429, CHAT_PAUSED_ERROR)).toBe("chatPaused")
	expect(toChatTurnRejection(429, CHAT_PAUSED_ERROR)).toBe("chatPaused")
	expect(toChatRejection(429, "too many requests")).toBe("rateLimited")
	expect(toChatRejection(429)).toBe("rateLimited")
})

// a chat turn rejected for the build's age reports the 426 to the app and reads as a failed chat turn
test("sendChatTurn reports a 426 to the app and fails the chat turn", async () => {
	// the 426 body, and the app's report of it
	const originalFetch = globalThis.fetch
	const outdatedBody = { rejection: "appVersionOutdated", minimumVersion: "1.2.0", storeUrl: "https://example/store" }
	globalThis.fetch = (async () =>
		new Response(JSON.stringify(outdatedBody), {
			status: 426,
			headers: { "content-type": "application/json" },
		})) as unknown as typeof fetch
	const reportedRejections: unknown[] = []
	configureApiClient({
		apiBaseUrl: "",
		showError: () => {},
		onAppVersionOutdated: (rejection) => reportedRejections.push(rejection),
	})

	// the chat turn fails, and the app heard the rejection once
	try {
		const sendResult = await sendChatTurn({
			page: { topicId: "t1" },
			question: "a question",
			history: [],
			attachments: [],
			onChunk: () => {},
			onToolCalls: () => {},
			onSpeaker: () => {},
		})
		expect(sendResult).toBe("failed")
		expect(reportedRejections).toEqual([outdatedBody])
	} finally {
		globalThis.fetch = originalFetch
		configureApiClient({ apiBaseUrl: "", showError: () => {} })
	}
})

// a topic's chat opened on a Topic Post's page names the post in every question it sends
test("sendChatTurn names the Topic Post a question was asked about, and no post from the podcast player", async () => {
	// keep each request's body as it is sent
	const originalFetch = globalThis.fetch
	const sentBodies: Record<string, unknown>[] = []
	globalThis.fetch = (async (_url: string, requestInit: RequestInit) => {
		sentBodies.push(JSON.parse(String(requestInit.body)))
		return toStreamResponse([])
	}) as unknown as typeof fetch
	const topicPost = { id: "post-1", title: "Dialing in", path: "/topics/t1/x/posts/post-1" }
	const chatTurn = { question: "a question", history: [], attachments: [], onChunk: () => {}, onToolCalls: () => {} }

	// a question from the post's page, one from the topic's own page, and one from the podcast player on the post's page
	try {
		await sendChatTurn({ ...chatTurn, page: { topicId: "t1", topicPost } })
		await sendChatTurn({ ...chatTurn, page: { topicId: "t1" } })
		await sendChatTurn({
			...chatTurn,
			page: { topicId: "t1", topicPost },
			isSpoken: true,
			podcastEpisodeChapter: { podcastEpisodeId: "episode-1", chapterPosition: 0 },
		})
	} finally {
		globalThis.fetch = originalFetch
	}
	expect(sentBodies.map((sentBody) => sentBody.topicPostId)).toEqual(["post-1", undefined, undefined])
})
