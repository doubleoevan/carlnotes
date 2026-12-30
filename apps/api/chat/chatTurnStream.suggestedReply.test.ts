// a streamed chat turn's suggested reply: the saved line follows the save and the proposal, the suggestion follows it,
// its spend joins the saved row before the reservation is released, and a turn that may not have one gets no call
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import type { ChatReplyLine } from "@carlnotes/contracts/chatTurns"
import type { ChatToolCall } from "@carlnotes/contracts/payloads"
import { EMPTY_TOPIC_DRAFT, type TopicDraft } from "@carlnotes/contracts/topicPayloads"
import * as spendReservations from "@carlnotes/models/spendReservations"
import type { ChatReplyStream } from "@carlnotes/pipeline/chat/index"
import { PODCAST_EPISODE_CHAPTER } from "@carlnotes/pipeline/chat/podcastEpisodeChapterTestFixtures"
import * as suggestedReplyModule from "@carlnotes/pipeline/chat/suggestedReply"
import * as monitoring from "@carlnotes/server/monitoring"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { Hono } from "hono"
import { TEST_ANALYTICS_PROPERTIES } from "../analyticsTestFixtures"
import { toEmptyChatTurnToolCalls } from "../tool/chatTools"
import * as chatProposals from "./chatProposals"
import * as chatSpendRows from "./chatSpendRows"
import { type StreamedChatTurn, streamChatTurn } from "./chatTurnStream"
import * as chatTurns from "./chatTurns"

// the rollout setting, put back after each test
const restoreEnvSettings = saveEnvSettings(["SUGGESTED_REPLY_CHATS"])

// the steps the stream took, in order
let suggestedReplySteps: string[] = []

// spy on the save, the proposal's record, the call, its reservation, and the spend's add, each logging its step
beforeEach(() => {
	// start each test with the default rollout
	suggestedReplySteps = []
	delete Bun.env.SUGGESTED_REPLY_CHATS
	spyOn(chatTurns, "saveChatTurn").mockImplementation(async () => {
		suggestedReplySteps.push("saved")
		return "turn-1"
	})
	// track the proposal write and spend update
	spyOn(chatProposals, "recordChatProposal").mockImplementation(async () => {
		suggestedReplySteps.push("proposal recorded")
	})
	spyOn(chatSpendRows, "addChatTurnSpend").mockImplementation(async (_chatTurnId, suggestedReplyTokenCount) => {
		suggestedReplySteps.push(`spend added ${suggestedReplyTokenCount}`)
	})
	// grant a separate hold for the suggestion by default
	spyOn(spendReservations, "reserveUserSpend").mockImplementation(async () => {
		suggestedReplySteps.push("suggestion reserved")
		return { release: async () => void suggestedReplySteps.push("suggestion released") }
	})
	stubSuggestedReply({ suggestedReply: "Weekly is fine", totalTokens: 300 })
})

// put back the setting and every spy
afterEach(() => {
	restoreEnvSettings()
	mock.restore()
})

// make the call return the given result, logging its step
function stubSuggestedReply(
	suggestedReplyResult: suggestedReplyModule.SuggestedReplyResult,
): ReturnType<typeof spyOn<typeof suggestedReplyModule, "writeSuggestedReply">> {
	return spyOn(suggestedReplyModule, "writeSuggestedReply").mockImplementation(async () => {
		suggestedReplySteps.push("suggestion")
		return suggestedReplyResult
	})
}

// a new-topic chat turn whose reply asks one question and calls the given tools, or the reply that throws
function toStreamedChatTurn(
	chatTurnOverrides: Partial<StreamedChatTurn> = {},
	{
		chatToolCalls = [],
		isChatReplyBroken = false,
	}: { chatToolCalls?: ChatToolCall[]; isChatReplyBroken?: boolean } = {},
): StreamedChatTurn {
	// simulate a failure before the first reply chunk
	async function* chatReplyParts(): AsyncGenerator<{ type: "text"; text: string }> {
		if (isChatReplyBroken) {
			throw new Error("the model stream broke")
		}
		yield { type: "text", text: "How often should I look?" }
	}
	const chatReply: ChatReplyStream = {
		replyParts: chatReplyParts(),
		completion: Promise.resolve({
			text: "How often should I look?",
			totalTokens: 4000,
			searchCount: 0,
			toolCalls: chatToolCalls,
		}),
	}
	// start with a saved, typed New Topic turn
	return {
		loadedChatReply: Promise.resolve({ chatReply, agreementTokens: 0 }),
		userId: "user-1",
		page: { newTopic: true },
		question: "espresso machines",
		attachments: [],
		isPersisted: true,
		isSpoken: false,
		toolCalls: toEmptyChatTurnToolCalls(),
		analyticsProperties: TEST_ANALYTICS_PROPERTIES,
		litellmApiKey: "sk-user",
		// include one prior turn and track the current hold
		recentChatTurns: [{ question: "hi", answer: "What should I watch for you?" }],
		reservation: {
			release: async () => {
				suggestedReplySteps.push("turn released")
			},
		},
		...chatTurnOverrides,
	}
}

// stream one chat turn to its end and return the lines it wrote
async function streamChatReplyLines(streamedChatTurn: StreamedChatTurn): Promise<ChatReplyLine[]> {
	const chatApp = new Hono().post("/", (chatRequestContext) => streamChatTurn(chatRequestContext, streamedChatTurn))
	const chatReplyText = await (await chatApp.request("/", { method: "POST" })).text()
	return chatReplyText
		.split("\n")
		.filter((replyLineText) => replyLineText !== "")
		.map((replyLineText) => JSON.parse(replyLineText) as ChatReplyLine)
}

// a proposal of the new topic, standing over the given draft
function toProposedNewTopicTurn(topicDraft: TopicDraft): StreamedChatTurn {
	return toStreamedChatTurn(
		{ topicDraft },
		{ chatToolCalls: [{ toolName: "proposeNewTopic", input: {}, output: "proposed" }] },
	)
}

test("the saved line follows the save and the proposal, and the suggestion follows it", async () => {
	const writeSuggestedReplySpy = stubSuggestedReply({ suggestedReply: "Weekly is fine", totalTokens: 300 })
	const replyLines = await streamChatReplyLines(toProposedNewTopicTurn({ ...EMPTY_TOPIC_DRAFT, name: "Espresso" }))

	// check the delivery order and the spend update before release
	expect(replyLines.map((replyLine) => replyLine.type)).toEqual(["text", "saved", "suggestedReply"])
	expect(replyLines[2]).toEqual({ type: "suggestedReply", suggestedReply: "Weekly is fine" })
	expect(suggestedReplySteps).toEqual([
		"saved",
		"proposal recorded",
		"turn released",
		"suggestion reserved",
		"suggestion",
		"spend added 300",
		"suggestion released",
	])

	// check both turns and the draft sent to the suggestion model
	const [writeSuggestedReplyOptions] = writeSuggestedReplySpy.mock.calls[0] ?? []
	expect(writeSuggestedReplyOptions?.chatTurns).toEqual([
		{ question: "hi", answer: "What should I watch for you?" },
		{ question: "espresso machines", answer: "How often should I look?" },
	])
	expect(writeSuggestedReplyOptions?.topicDraft?.name).toBe("Espresso")
})

test("no suggestion writes no line but still adds the tokens it spent", async () => {
	stubSuggestedReply({ suggestedReply: null, totalTokens: 250 })
	const replyLines = await streamChatReplyLines(toStreamedChatTurn())
	expect(replyLines.map((replyLine) => replyLine.type)).toEqual(["text", "saved"])
	expect(suggestedReplySteps).toEqual([
		"saved",
		"proposal recorded",
		"turn released",
		"suggestion reserved",
		"suggestion",
		"spend added 250",
		"suggestion released",
	])
})

test("a spent budget writes no line and adds no spend", async () => {
	stubSuggestedReply({ suggestedReply: null, totalTokens: 0 })
	const replyLines = await streamChatReplyLines(toStreamedChatTurn())
	expect(replyLines.map((replyLine) => replyLine.type)).toEqual(["text", "saved"])
	expect(suggestedReplySteps).toEqual([
		"saved",
		"proposal recorded",
		"turn released",
		"suggestion reserved",
		"suggestion",
		"suggestion released",
	])
})

test("a budget with no room for the suggestion makes no call", async () => {
	spyOn(spendReservations, "reserveUserSpend").mockResolvedValue("rejected")
	const replyLines = await streamChatReplyLines(toStreamedChatTurn())
	expect(replyLines.map((replyLine) => replyLine.type)).toEqual(["text", "saved"])
	expect(suggestedReplySteps).toEqual(["saved", "proposal recorded", "turn released"])
})

test("a failed spend add is reported and the reservation is still released", async () => {
	// capture the failed spend update
	spyOn(chatSpendRows, "addChatTurnSpend").mockRejectedValue(new Error("the database is gone"))
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})
	const replyLines = await streamChatReplyLines(toStreamedChatTurn())
	expect(replyLines.map((replyLine) => replyLine.type)).toEqual(["text", "saved", "suggestedReply"])
	expect(suggestedReplySteps).toEqual([
		"saved",
		"proposal recorded",
		"turn released",
		"suggestion reserved",
		"suggestion",
		"suggestion released",
	])
	expect(reportErrorSpy).toHaveBeenCalledTimes(1)
})

test("a broken reply writes no saved line and makes no call", async () => {
	spyOn(monitoring, "reportError").mockImplementation(() => {})
	const replyLines = await streamChatReplyLines(toStreamedChatTurn({}, { isChatReplyBroken: true }))
	expect(replyLines.map((replyLine) => replyLine.type)).toEqual(["failed"])
	expect(suggestedReplySteps).toEqual(["saved", "turn released"])
})

test("a spoken, podcast, or created turn gets the saved line and no call", async () => {
	// a created turn
	const createdTopicToolCalls = { ...toEmptyChatTurnToolCalls(), createdTopicId: "topic-9" }
	for (const streamedChatTurn of [
		toStreamedChatTurn({ isSpoken: true }),
		toStreamedChatTurn({ page: { topicId: "topic-1" }, podcastEpisodeChapter: PODCAST_EPISODE_CHAPTER }),
		toStreamedChatTurn({ toolCalls: createdTopicToolCalls }),
	]) {
		suggestedReplySteps = []
		const replyLineTypes = (await streamChatReplyLines(streamedChatTurn)).map((replyLine) => replyLine.type)
		expect(replyLineTypes.at(-1)).toBe("saved")
		expect(replyLineTypes).not.toContain("suggestedReply")
		expect(suggestedReplySteps).not.toContain("suggestion")
	}
})

test("every proposal gets the call: public, with invites, and on a team", async () => {
	const topicTeam = { teamId: "team-1", name: "Quiet Coffee Club" }
	for (const topicDraft of [
		{ ...EMPTY_TOPIC_DRAFT, name: "Espresso", visibility: "public" as const, team: topicTeam },
		{
			...EMPTY_TOPIC_DRAFT,
			name: "Espresso",
			visibility: "invite" as const,
			inviteEmails: ["sam@example.com"],
			team: topicTeam,
		},
		{ ...EMPTY_TOPIC_DRAFT, name: "Espresso" },
	]) {
		suggestedReplySteps = []
		await streamChatReplyLines(toProposedNewTopicTurn(topicDraft))
		expect(suggestedReplySteps).toContain("suggestion")
	}
})

test("the setting decides which private chats make the call", async () => {
	// unset turns on a Topic's, a team's, and a Topic Post's private chat
	const privateChatTurns: Partial<StreamedChatTurn>[] = [
		{ page: { topicId: "topic-1" } },
		{ page: { teamId: "team-1" } },
		{ page: { topicId: "topic-1" }, topicPostId: "post-1" },
	]
	for (const privateChatTurn of privateChatTurns) {
		suggestedReplySteps = []
		await streamChatReplyLines(toStreamedChatTurn(privateChatTurn))
		expect(suggestedReplySteps).toContain("suggestion")
	}

	// new-topic leaves them off and keeps the new-topic chat, and off turns every chat off
	Bun.env.SUGGESTED_REPLY_CHATS = "new-topic"
	for (const privateChatTurn of privateChatTurns) {
		suggestedReplySteps = []
		await streamChatReplyLines(toStreamedChatTurn(privateChatTurn))
		expect(suggestedReplySteps).not.toContain("suggestion")
	}
	// while the new-topic chat keeps its call
	suggestedReplySteps = []
	await streamChatReplyLines(toStreamedChatTurn())
	expect(suggestedReplySteps).toContain("suggestion")
	// off turns the new-topic chat off too
	Bun.env.SUGGESTED_REPLY_CHATS = "off"
	suggestedReplySteps = []
	await streamChatReplyLines(toStreamedChatTurn())
	expect(suggestedReplySteps).not.toContain("suggestion")
})

test("a Topic chat deadline stops a pending suggestion and still counts reported spend", async () => {
	// end the turn while the suggestion is pending and simulate a late model response
	const turnDeadlineController = new AbortController()
	spyOn(suggestedReplyModule, "writeSuggestedReply").mockImplementation(async ({ requestAbortSignal }) => {
		turnDeadlineController.abort()
		expect(requestAbortSignal?.aborted).toBeTrue()
		return { suggestedReply: "Never send this", totalTokens: 17 }
	})

	// keep the saved answer and settle the late call without sending its suggestion
	const topicChatTurn = toStreamedChatTurn({
		page: { topicId: "topic-1" },
		chatTurnSignal: turnDeadlineController.signal,
	})
	const replyLines = await streamChatReplyLines(topicChatTurn)
	expect(replyLines.map((replyLine) => replyLine.type)).toEqual(["text", "saved"])
	expect(suggestedReplySteps.slice(-3)).toEqual(["suggestion reserved", "spend added 17", "suggestion released"])
})

test("the saved line waits until the proposal is recorded", async () => {
	// hold the proposal write until the test releases it
	let finishRecordingProposal = (): void => {}
	spyOn(chatProposals, "recordChatProposal").mockImplementation(
		() =>
			new Promise<void>((resolveProposalWrite) => {
				finishRecordingProposal = resolveProposalWrite
			}),
	)
	// read the reply as the server sends it
	const chatApp = new Hono().post("/", (chatRequestContext) => streamChatTurn(chatRequestContext, toStreamedChatTurn()))
	const chatReplyReader = (await chatApp.request("/", { method: "POST" })).body?.getReader()
	if (!chatReplyReader) {
		throw new Error("the stream has no body")
	}

	// read up to the reply's text, then see that nothing more arrives while the record waits
	const chatReplyDecoder = new TextDecoder()
	let receivedReplyText = ""
	while (!receivedReplyText.includes('"text"')) {
		receivedReplyText += chatReplyDecoder.decode((await chatReplyReader.read()).value)
	}
	// check that the saved line waits for the proposal
	const nextReplyChunk = chatReplyReader.read()
	const replyReadStatus = await Promise.race([nextReplyChunk.then(() => "line"), Bun.sleep(50).then(() => "waiting")])
	expect(replyReadStatus).toBe("waiting")
	expect(receivedReplyText).not.toContain('{"type":"saved"}')

	// release the proposal write and read the saved line
	finishRecordingProposal()
	receivedReplyText += chatReplyDecoder.decode((await nextReplyChunk).value)
	while (!receivedReplyText.includes('{"type":"saved"}')) {
		receivedReplyText += chatReplyDecoder.decode((await chatReplyReader.read()).value)
	}
	expect(receivedReplyText).toContain('{"type":"saved"}')

	// check that the next question can use the released budget
	expect(suggestedReplySteps).toContain("turn released")
})

test("a Security Topic's turn gets no suggested reply and makes no call", async () => {
	// a finished turn on a Security Topic
	const writeSuggestedReplySpy = stubSuggestedReply({ suggestedReply: "Which file?", totalTokens: 300 })
	const replyLines = await streamChatReplyLines(
		toStreamedChatTurn({ page: { topicId: "topic-1" }, inspectionKind: "security" }),
	)

	// check that the reply ends without a suggestion or hold
	expect(replyLines.map((replyLine) => replyLine.type)).toEqual(["text", "saved"])
	expect(suggestedReplySteps).not.toContain("suggestion reserved")
	expect(writeSuggestedReplySpy).not.toHaveBeenCalled()
})

test("a customer-paid turn skips the enabled suggestion and keeps the reader's zero-cost turn", async () => {
	Bun.env.SUGGESTED_REPLY_CHATS = "all"
	const customerChat = {
		ownerId: "owner",
		topicId: "topic-1",
		logicalCallId: "turn",
		inspectionKind: "performance" as const,
		testedSelection: null,
	}
	const suggestedReplySpy = stubSuggestedReply({ suggestedReply: "More?", totalTokens: 10 })
	const replyLines = await streamChatReplyLines({
		...toStreamedChatTurn({ page: { topicId: "topic-1" } }),
		customerChat,
	})
	expect(replyLines.map((replyLine) => replyLine.type)).toEqual(["text", "saved"])
	expect(suggestedReplySteps).not.toContain("suggestion reserved")
	expect(suggestedReplySpy).not.toHaveBeenCalled()
	expect(chatTurns.saveChatTurn).toHaveBeenCalledWith(expect.objectContaining({ isCustomerPaid: true }))
})
