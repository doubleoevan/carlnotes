// a topic's team chat room proposals: a preview is stored for the member it was shown to, and only that member's own
// words can agree to it
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { toWordsWithoutModelMention } from "@carlnotes/contracts/chatMentions"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as agreement from "@carlnotes/pipeline/chat/agreement"
import { decryptChatText } from "@carlnotes/server/privateText"
import { toEmptyChatTurnToolCalls } from "../tool/chatTools"
import * as topicTools from "../tool/topicTools"
import * as saveTopicGate from "../topic/saveTopicGate"
import { decryptChatJson, encryptChatJson } from "./encryption"
import { answerChatRoomProposal, recordChatRoomProposal } from "./roomProposals"

// the connection pool's own query, put back after each test along with the spies
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// a chat room turn's standing preview is stored encrypted under the member, the topic, and the team
test("a chat room turn's standing preview is stored encrypted for the member it was shown to", async () => {
	const sentQueries = stubConnectionPool(() => [])
	await recordChatRoomProposal({
		userId: "maya",
		topicId: "topic-1",
		teamId: "team-1",
		chatTurnId: "turn-1",
		chatToolCalls: [{ toolName: "proposeTopicEdit", input: { frequency: "daily" }, output: "previewed" }],
	})
	expect(sentQueries[0]?.text).toStartWith('insert into "chat_proposals"')
	const storedProposal = sentQueries[0]?.values.find(
		(value) => typeof value === "string" && decryptChatText(value)?.includes("daily"),
	)
	expect(decryptChatJson(storedProposal as string)).toEqual({ frequency: "daily" })
	expect(sentQueries[0]?.values).toEqual(expect.arrayContaining(["maya", "topic-1", "team-1", "turn-1"]))
})

// the member it was shown to says yes, and the preview is applied under that member's rights
test("the member a chat room preview was shown to agrees, and the edit is applied for them", async () => {
	// the member's stored preview, taken back by the delete
	const sentQueries = stubConnectionPool(() => [[encryptChatJson({ frequency: "daily" })]])
	spyOn(saveTopicGate, "toTopicEditRejection").mockResolvedValue(null)
	const checkAgreementSpy = spyOn(agreement, "checkAgreement").mockResolvedValue({ decision: "agree", totalTokens: 9 })
	const updateTopicFieldsSpy = spyOn(topicTools, "updateTopicFields").mockResolvedValue({
		status: "saved",
		topicName: "Agents",
		defaultTeamName: null,
	})
	const toolCalls = toEmptyChatTurnToolCalls()
	const chatProposalResult = await answerChatRoomProposal({
		userId: "maya",
		topicId: "topic-1",
		teamId: "team-1",
		question: "@carl yes, do it",
		toolCalls,
	})

	// the delete names this member's row in this team's chat room alone, and the check reads this member's words without
	// the mention
	expect(sentQueries[0]?.text).toStartWith('delete from "chat_proposals"')
	expect(sentQueries[0]?.values).toEqual(["maya", "topic-1", "team-1"])
	expect(checkAgreementSpy.mock.calls[0]?.[0].userWords).toBe("yes, do it")
	expect(updateTopicFieldsSpy).toHaveBeenCalledWith(
		expect.objectContaining({
			userId: "maya",
			topicId: "topic-1",
			topicFields: { frequency: "daily" },
			promptVersionOrigin: "chat",
		}),
	)
	expect(chatProposalResult.agreementTokens).toBe(9)
	expect(chatProposalResult.serverToolCalls.map((serverToolCall) => serverToolCall.toolName)).toEqual([
		"updateTopicFields",
	])
})

// another member's yes finds no preview of their own, so nothing is checked or saved, and the first member's row is
// never touched
test("another member's yes answers no preview and saves nothing", async () => {
	const sentQueries = stubConnectionPool(() => [])
	const checkAgreementSpy = spyOn(agreement, "checkAgreement")
	const updateTopicFieldsSpy = spyOn(topicTools, "updateTopicFields")
	const chatProposalResult = await answerChatRoomProposal({
		userId: "devon",
		topicId: "topic-1",
		teamId: "team-1",
		question: "@carl yes, save it",
		toolCalls: toEmptyChatTurnToolCalls(),
	})
	expect(sentQueries[0]?.values).toEqual(["devon", "topic-1", "team-1"])
	expect(checkAgreementSpy).not.toHaveBeenCalled()
	expect(updateTopicFieldsSpy).not.toHaveBeenCalled()
	expect(chatProposalResult).toEqual({ serverToolCalls: [], agreementTokens: 0 })
})

// a carl mention is dropped from a chat room message's words, and an email address, a longer username like carl-bot, or
// another word is kept
test("toWordsWithoutModelMention drops the carl mention and nothing else", () => {
	expect(toWordsWithoutModelMention("@carl yes, do it")).toBe("yes, do it")
	expect(toWordsWithoutModelMention("yes @Carl please")).toBe("yes please")
	expect(toWordsWithoutModelMention("mail me at maya@carl.dev")).toBe("mail me at maya@carl.dev")
	expect(toWordsWithoutModelMention("@carl-bot yes")).toBe("@carl-bot yes")
})

// an agreed preview whose name the topic editor rejects saves nothing, and the rejection is listed for the toast
test("an agreed chat room edit with an objectionable name saves nothing", async () => {
	stubConnectionPool(() => [[encryptChatJson({ name: "a rude name" })]])
	spyOn(saveTopicGate, "toTopicEditRejection").mockResolvedValue({ status: "objectionable", category: "harassment" })
	spyOn(agreement, "checkAgreement").mockResolvedValue({ decision: "agree", totalTokens: 9 })
	const updateTopicFieldsSpy = spyOn(topicTools, "updateTopicFields")
	const toolCalls = toEmptyChatTurnToolCalls()
	await answerChatRoomProposal({
		userId: "maya",
		topicId: "topic-1",
		teamId: "team-1",
		question: "@carl yes, do it",
		toolCalls,
	})
	expect(updateTopicFieldsSpy).not.toHaveBeenCalled()
	expect(toolCalls.topicSaveRejections[0]).toContain("name, prompt, and tags")
})
