// a streamed chat turn's save: a question asked from the podcast player is stored with its note and its podcast columns,
// and a page with nothing to chat about closes the stream with a failed line
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { toChatReplyLineText } from "@carlnotes/contracts/chatTurns"
import type { PodcastEpisodeSpeaker } from "@carlnotes/contracts/enums"
import type { ChatReplyPart, ChatReplyStream } from "@carlnotes/pipeline/chat/index"
import { PODCAST_EPISODE_CHAPTER } from "@carlnotes/pipeline/chat/podcastEpisodeChapterTestFixtures"
import * as monitoring from "@carlnotes/server/monitoring"
import { Hono } from "hono"
import { TEST_ANALYTICS_PROPERTIES } from "../analyticsTestFixtures"
import { toEmptyChatTurnToolCalls } from "../tool/chatTools"
import { type StreamedChatTurn, streamChatTurn } from "./chatTurnStream"
import * as chatTurns from "./chatTurns"

afterEach(() => mock.restore())

// the order in which the stream saved the chat turn and released its reservation
let savedAndReleasedSteps: string[] = []

// stream a podcast chat turn whose reply names the given speaker, or none, and return what the save was called with
async function streamPodcastChatTurn(
	speaker?: PodcastEpisodeSpeaker,
): Promise<Parameters<typeof chatTurns.saveChatTurn>[0]> {
	savedAndReleasedSteps = []
	const saveChatTurnSpy = spyOn(chatTurns, "saveChatTurn").mockImplementation(async () => {
		savedAndReleasedSteps.push("saved")
		return "turn-1"
	})
	// a reply that already finished
	async function* replyParts(): AsyncGenerator<never> {}
	const chatReply: ChatReplyStream = {
		replyParts: replyParts(),
		completion: Promise.resolve({
			text: "Because you follow it.",
			totalTokens: 10,
			searchCount: 0,
			toolCalls: [],
			speaker,
		}),
	}
	const streamedChatTurn: StreamedChatTurn = {
		loadedChatReply: Promise.resolve({ chatReply, agreementTokens: 0 }),
		userId: "user-1",
		page: { topicId: "topic-1" },
		question: "why does it matter?",
		attachments: [],
		isPersisted: true,
		isSpoken: true,
		toolCalls: toEmptyChatTurnToolCalls(),
		podcastEpisodeChapter: PODCAST_EPISODE_CHAPTER,
		analyticsProperties: TEST_ANALYTICS_PROPERTIES,
		litellmApiKey: "sk-user",
		reservation: {
			release: async () => {
				savedAndReleasedSteps.push("released")
			},
		},
	}

	// read the whole response so the save after the stream runs
	const app = new Hono().post("/", (context) => streamChatTurn(context, streamedChatTurn))
	await (await app.request("/", { method: "POST" })).text()
	const [saveChatTurnOptions] = saveChatTurnSpy.mock.calls[0] ?? []
	if (!saveChatTurnOptions) {
		throw new Error("the chat turn was not saved")
	}
	return saveChatTurnOptions
}

// the stored question ends with the note naming the podcast episode, the chapter, and vienna, and the row is a podcast
// row
test("a podcast chat turn is stored with its note, its chapter, and the speaker who answered", async () => {
	const saveChatTurnOptions = await streamPodcastChatTurn("cohost")
	expect(saveChatTurnOptions.question).toBe(
		'why does it matter?\n\n[asked while listening to "Grinders get quiet", chapter 3, "The burr set"; Vienna answered]',
	)
	expect(saveChatTurnOptions.podcastEpisodeChapter).toMatchObject({ podcastEpisodeId: "episode-1", chapterPosition: 2 })
	expect(saveChatTurnOptions.podcastAnswerSpeaker).toBe("cohost")
})

// a chat turn stopped before its speaker arrived is stored as carl's
test("a podcast chat turn with no speaker is stored as carl's", async () => {
	const saveChatTurnOptions = await streamPodcastChatTurn()
	expect(saveChatTurnOptions.question).toEndWith("; Carl answered]")
	expect(chatTurns.toChatTurnRow(saveChatTurnOptions).podcastAnswerSpeaker).toBe("host")
})

// the reservation is released only after the chat turn's spend row is saved, so the month's spend never dips between
test("a streamed chat turn releases its reservation after its spend row is saved", async () => {
	await streamPodcastChatTurn("host")
	expect(savedAndReleasedSteps).toEqual(["saved", "released"])
})

test("a rejected completion cannot put the provider request into diagnostics or the response", async () => {
	const chatRequestMarker = crypto.randomUUID()
	const consoleErrorSpy = spyOn(console, "error").mockImplementation(() => {})
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})
	const releaseReservationSpy = mock(async () => {})

	// a partial stream and its completion can fail separately with the same private text
	const rejectedCompletion = Promise.reject(new Error(chatRequestMarker))
	rejectedCompletion.catch(() => {})
	async function* replyParts(): AsyncGenerator<ChatReplyPart> {
		yield { type: "text", text: "A partial answer" }
		throw new Error(chatRequestMarker)
	}
	const chatReply = { replyParts: replyParts(), completion: rejectedCompletion }
	const streamedChatTurn: StreamedChatTurn = {
		loadedChatReply: Promise.resolve({ chatReply, agreementTokens: 0 }),
		userId: "user-1",
		page: { topicId: "topic-1" },
		question: chatRequestMarker,
		attachments: [],
		isPersisted: true,
		isSpoken: false,
		toolCalls: toEmptyChatTurnToolCalls(),
		analyticsProperties: TEST_ANALYTICS_PROPERTIES,
		litellmApiKey: "fixture",
		reservation: { release: releaseReservationSpy },
	}

	// both failures report safely and the reservation still closes
	const chatTurnApp = new Hono().post("/", (context) => streamChatTurn(context, streamedChatTurn))
	const chatResponseText = await (await chatTurnApp.request("/", { method: "POST" })).text()
	expect(chatResponseText).toContain(toChatReplyLineText({ type: "failed" }))
	expect(reportErrorSpy).toHaveBeenCalledTimes(2)
	expect(
		Bun.inspect([chatResponseText, consoleErrorSpy.mock.calls, reportErrorSpy.mock.calls]).includes(chatRequestMarker),
	).toBe(false)
	expect(releaseReservationSpy).toHaveBeenCalledTimes(1)
})

// a page with nothing to chat about closes the opened stream with a failed line, releases the reservation, and saves
// nothing
test("a chat turn with nothing to chat about closes with a failed line", async () => {
	// a reply that loads as nothing
	const saveChatTurnSpy = spyOn(chatTurns, "saveChatTurn").mockImplementation(async () => "turn-1")
	let isReleased = false
	const streamedChatTurn: StreamedChatTurn = {
		loadedChatReply: Promise.resolve(null),
		userId: "user-1",
		page: { topicId: "topic-1" },
		question: "why does it matter?",
		attachments: [],
		isPersisted: true,
		isSpoken: false,
		toolCalls: toEmptyChatTurnToolCalls(),
		analyticsProperties: TEST_ANALYTICS_PROPERTIES,
		litellmApiKey: "sk-user",
		reservation: {
			release: async () => {
				isReleased = true
			},
		},
	}

	// the response ends with the failed line, and nothing is saved
	const app = new Hono().post("/", (context) => streamChatTurn(context, streamedChatTurn))
	const responseText = await (await app.request("/", { method: "POST" })).text()
	expect(responseText).toEndWith(toChatReplyLineText({ type: "failed" }))
	expect(isReleased).toBe(true)
	expect(saveChatTurnSpy).not.toHaveBeenCalled()
})
