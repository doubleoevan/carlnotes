// a private chat turn's reservation: a turn is rejected before any model call once the spend and open reservations
// reach the budget, a reply that never starts releases its reservation, and a streamed reply takes the reservation
// along. the headers are sent before the retrieval. a turn with a file that was not read responds with why before
// anything is reserved. a new-topic draft keeps a team only if the user leads it, under the team's saved name

import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { toChatReplyLineText } from "@carlnotes/contracts/chatTurns"
import * as inspectionChat from "@carlnotes/db/inspectionChat"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import * as litellm from "@carlnotes/models/litellm"
import * as models from "@carlnotes/models/models"
import * as spendReservations from "@carlnotes/models/spendReservations"
import { stubReservedUserSpend } from "@carlnotes/models/spendReservationTestFixtures"
import { AttachmentValidationError } from "@carlnotes/pipeline/attachContentType"
import * as attachExtraction from "@carlnotes/pipeline/attachExtraction"
import { maxChatTurnDollars, toChatTurnMessageChars } from "@carlnotes/pipeline/chat/chatTurnCost"
import type { ChatReplyStream } from "@carlnotes/pipeline/chat/index"
import * as chat from "@carlnotes/pipeline/chat/index"
import * as analytics from "@carlnotes/server/analytics"
import { quietErrorReports } from "@carlnotes/server/monitoringTestFixtures"
import { toJsonRequest, toSignedInApp } from "../testSession"
import { toLeaderTeam } from "./chatTurnAnswer"
import * as chatTurnAuthorization from "./chatTurnAuthorization"
import * as chatTurnStream from "./chatTurnStream"
import * as chatTurns from "./chatTurns"
import { privateChatRoute } from "./privateChat"

// user-1 may chat on topic-1 as a persisted chat turn that may not edit the topic, over a fake Redis
beforeEach(() => {
	stubRedisClient()
	spyOn(chatTurnAuthorization, "authorizeChatTurn").mockResolvedValue({
		status: "allowed",
		userId: "user-1",
		isTopicOwner: false,
		isPersisted: true,
		canEditTopic: false,
	})
})

// put the spies and the Redis client back after each test
afterEach(() => {
	mock.restore()
	restoreRedisClient()
})

// post a question to topic-1's chat as user-1, with the attachments given
async function postTopicChatTurn(question: string, attachments: unknown[] = []): Promise<Response> {
	return toSignedInApp(privateChatRoute, "user-1").request(
		"/topics/topic-1/chat",
		toJsonRequest({ question, attachments }),
	)
}

// a user whose spend and open reservations have reached the budget is rejected as a spent budget is, before the key is
// loaded, before any model is called, and with the budget event counted
test("a chat turn is rejected before it posts once the budget is reached", async () => {
	const reserveUserSpendSpy = spyOn(spendReservations, "reserveUserSpend").mockResolvedValue("rejected")
	const loadOrProvisionUserLiteLLMKeySpy = spyOn(litellm, "loadOrProvisionUserLiteLLMKey")
	const streamChatReplySpy = spyOn(chat, "streamChatReply")
	const trackEventSpy = spyOn(analytics, "trackEvent").mockImplementation(() => {})

	// the turn is rejected with the spent budget's status
	const chatTurnResponse = await postTopicChatTurn("what changed this week?")
	expect(chatTurnResponse.status).toBe(402)
	expect(await chatTurnResponse.json()).toEqual({ error: "budget exhausted" })

	// the reservation priced the turn, and nothing after it ran
	expect(reserveUserSpendSpy).toHaveBeenCalledWith({
		userId: "user-1",
		kind: "chatTurn",
		maxDollars: maxChatTurnDollars({
			messageChars: toChatTurnMessageChars({ question: "what changed this week?", history: [], chatAttachments: [] }),
			shouldReadTopicMemories: true,
			canCheckAgreement: false,
		}),
	})
	expect(loadOrProvisionUserLiteLLMKeySpy).not.toHaveBeenCalled()
	expect(streamChatReplySpy).not.toHaveBeenCalled()
	expect(trackEventSpy).toHaveBeenCalledWith(
		"chat_budget_reached",
		"user-1",
		expect.objectContaining({ topicId: "topic-1" }),
	)
})

// a Security Topic's turn reserves at the Security chat alias's prices and tells the stream its kind
test("a Security Topic's chat turn reserves at the Security chat alias's prices", async () => {
	// a Security Topic whose chat CarlNotes pays for, the proxy's Opus prices, and a reply that streams
	const securityChatPrices = {
		inputCostPerToken: 0.000004,
		cacheReadInputTokenCost: 0.0000002,
		cacheCreationInputTokenCost: 0.000005,
		outputCostPerToken: 0.00002,
	}
	spyOn(chatTurnAuthorization, "authorizeChatTurn").mockResolvedValue({
		status: "allowed",
		userId: "user-1",
		isTopicOwner: false,
		isPersisted: true,
		canEditTopic: false,
		inspectionTopic: { id: "topic-1", ownerId: "owner", topicKind: "inspection", inspectionKind: "security" },
	})
	spyOn(inspectionChat, "loadCustomerChat").mockResolvedValue(undefined)
	const readSecurityChatPrices = spyOn(models, "readSecurityChatPrices").mockResolvedValue(securityChatPrices)
	const { reserveUserSpendSpy } = stubReservedUserSpend()
	spyOn(litellm, "loadOrProvisionUserLiteLLMKey").mockResolvedValue("sk-user")
	spyOn(chat, "streamChatReply").mockResolvedValue({} as never)
	const streamChatTurnSpy = spyOn(chatTurnStream, "streamChatTurn").mockReturnValue(new Response("streamed"))
	await postTopicChatTurn("which key leaked?")

	// the reservation priced the turn at the Opus prices, above the chat rate's price for the same words
	const reservedDollars = reserveUserSpendSpy.mock.calls[0]?.[0].maxDollars ?? 0
	expect(readSecurityChatPrices).toHaveBeenCalledWith("security")
	expect(reservedDollars).toBeGreaterThan(maxChatTurnDollars({ messageChars: "which key leaked?".length }))

	// the stream knows the kind, which picks the suggested reply's model
	expect(streamChatTurnSpy.mock.calls[0]?.[1].inspectionKind).toBe("security")
})

// a reply that fails before it streams releases the reservation, and a streamed reply takes it to the stream, which
// releases it once the turn's spend row is saved
test("a reply that never starts releases its reservation, and a streamed reply takes it along", async () => {
	// every turn reserves, under sk-user
	const { reservation } = stubReservedUserSpend()
	spyOn(litellm, "loadOrProvisionUserLiteLLMKey").mockResolvedValue("sk-user")
	spyOn(console, "error").mockImplementation(() => {})
	quietErrorReports()

	// a reply whose context read fails closes its stream with the failed line and releases the reservation
	const streamChatReplySpy = spyOn(chat, "streamChatReply").mockRejectedValue(new Error("retrieval failed"))
	const failedResponse = await postTopicChatTurn("what changed this week?")
	expect(failedResponse.status).toBe(200)
	expect(await failedResponse.text()).toBe(`${chatTurnStream.OPENING_LINE}${toChatReplyLineText({ type: "failed" })}`)
	expect(reservation.release).toHaveBeenCalledTimes(1)

	// a reply that streams hands its reservation to the stream instead of releasing it here
	streamChatReplySpy.mockResolvedValue({} as never)
	const streamChatTurnSpy = spyOn(chatTurnStream, "streamChatTurn").mockReturnValue(new Response("streamed"))
	expect((await postTopicChatTurn("and last week?")).status).toBe(200)
	expect(reservation.release).toHaveBeenCalledTimes(1)
	expect(streamChatTurnSpy.mock.calls[0]?.[1].reservation).toBe(reservation)
})

// a chat turn's headers reach the client before its retrieval returns, so a slow embedding is a slow first word
test("a chat turn sends its headers before retrieval, and streams the reply once retrieval ends", async () => {
	// every turn reserves, and the retrieval waits until the test lets it return
	stubReservedUserSpend()
	spyOn(litellm, "loadOrProvisionUserLiteLLMKey").mockResolvedValue("sk-user")
	spyOn(chatTurns, "saveChatTurn").mockResolvedValue(null)
	let finishRetrieval: (chatReply: ChatReplyStream) => void = () => {}
	spyOn(chat, "streamChatReply").mockReturnValue(
		new Promise<ChatReplyStream>((resolve) => {
			finishRetrieval = resolve
		}),
	)

	// the response arrives while the retrieval is still running
	const response = await postTopicChatTurn("what changed this week?")
	expect(response.status).toBe(200)

	// the reply streams once the retrieval returns
	async function* replyParts(): AsyncGenerator<{ type: "text"; text: string }> {
		yield { type: "text", text: "Two new papers." }
	}
	finishRetrieval({
		replyParts: replyParts(),
		completion: Promise.resolve({ text: "Two new papers.", totalTokens: 5, searchCount: 0, toolCalls: [] }),
	})
	expect(await response.text()).toBe(
		`${chatTurnStream.OPENING_LINE}${toChatReplyLineText({ type: "text", text: "Two new papers." })}`,
	)
})

// a PDF as a chat turn sends it. the read of its text is stubbed, so its bytes are never parsed
const PDF_ATTACHMENT = { kind: "pdf", name: "paper.pdf", dataUrl: "data:application/pdf;base64,AA", keep: false }

// each way the read of a file's text fails, with the status, the error, and the retry time its chat turn responds with.
// a file whose read ran past its deadline or the memory limit is too large to read, a file that waited behind other
// files until its deadline is busy, and a file that cannot be parsed is unreadable
const UNREAD_FILE_RESPONSES = [
	{
		unreadFile: "a file too large to read in time",
		extractionError: new attachExtraction.AttachmentExtractionLimitError("time"),
		status: 413,
		error: "attachment too large",
		retryAfter: null,
	},
	{
		unreadFile: "a file whose read passes the memory limit",
		extractionError: new attachExtraction.AttachmentExtractionLimitError("memory"),
		status: 413,
		error: "attachment too large",
		retryAfter: null,
	},
	{
		unreadFile: "a file that waited behind other files, with a time to send it again",
		extractionError: new attachExtraction.AttachmentExtractionLimitError("wait"),
		status: 503,
		error: "attachment busy",
		retryAfter: "30",
	},
	{
		unreadFile: "a file that cannot be read",
		extractionError: new AttachmentValidationError("the file is not a PDF"),
		status: 422,
		error: "attachment unreadable",
		retryAfter: null,
	},
]

test.each(UNREAD_FILE_RESPONSES)(
	"a chat turn responds $status with $error for $unreadFile",
	async ({ extractionError, status, error, retryAfter }) => {
		// the read of the PDF's text fails, with the console and the error report quiet
		quietErrorReports()
		spyOn(attachExtraction, "extractChatAttachmentText").mockRejectedValue(extractionError)
		const reserveUserSpendSpy = spyOn(spendReservations, "reserveUserSpend")
		const streamChatReplySpy = spyOn(chat, "streamChatReply")

		// the turn is rejected with the file's status, error, and retry time
		const response = await postTopicChatTurn("what does this paper say?", [PDF_ATTACHMENT])
		expect(response.status).toBe(status)
		expect(await response.json()).toEqual({ error })
		expect(response.headers.get("Retry-After")).toBe(retryAfter)

		// nothing was reserved or sent to a model
		expect(reserveUserSpendSpy).not.toHaveBeenCalled()
		expect(streamChatReplySpy).not.toHaveBeenCalled()
	},
)

test("a draft team keeps the name the user leads it by, and a team the user does not lead is dropped", () => {
	const leaderTeams = [{ teamId: "team-1", name: "Roasters" }]
	expect(toLeaderTeam({ teamId: "team-1", name: "Personal" }, leaderTeams)).toEqual({
		teamId: "team-1",
		name: "Roasters",
	})
	expect(toLeaderTeam({ teamId: "team-2", name: "Roasters" }, leaderTeams)).toBeNull()
	expect(toLeaderTeam(null, leaderTeams)).toBeNull()
})

test("a member with no usable owner grant gets the failed line without provisioning a platform key", async () => {
	// the owner pays even though another account asked
	spyOn(chatTurnAuthorization, "authorizeChatTurn").mockResolvedValue({
		status: "allowed",
		userId: "user-1",
		isTopicOwner: false,
		isPersisted: true,
		canEditTopic: false,
		inspectionTopic: { id: "topic-1", ownerId: "owner", topicKind: "inspection", inspectionKind: "performance" },
	})
	const loadCustomerChatSpy = spyOn(inspectionChat, "loadCustomerChat").mockResolvedValue({
		ownerId: "owner",
		topicId: "topic-1",
		logicalCallId: "turn",
		inspectionKind: "performance",
		testedSelection: null,
	})
	const provisionPlatformKeySpy = spyOn(litellm, "loadOrProvisionUserLiteLLMKey")
	const reserveUserSpendSpy = spyOn(spendReservations, "reserveUserSpend")
	const streamChatReplySpy = spyOn(chat, "streamChatReply").mockRejectedValue(new Error("Inspection chat unavailable"))
	const response = await postTopicChatTurn("Why?")
	// the failed line must not trigger a second route
	expect(await response.text()).toContain(toChatReplyLineText({ type: "failed" }).trim())
	expect(loadCustomerChatSpy).toHaveBeenCalledWith(
		expect.objectContaining({ id: "topic-1", ownerId: "owner", inspectionKind: "performance" }),
	)
	expect(streamChatReplySpy.mock.calls[0]?.[0]).toMatchObject({
		userId: "user-1",
		customerChat: { ownerId: "owner", testedSelection: null },
	})
	expect(provisionPlatformKeySpy).not.toHaveBeenCalled()
	expect(reserveUserSpendSpy).not.toHaveBeenCalled()
})
