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

// let the member edit the room's topic, which has no fixed settings
function stubEditableTopic(): void {
	const editableTopic = { id: "topic-1" } as Extract<
		Awaited<ReturnType<typeof topicTools.loadEditableTopic>>,
		{ status: "ok" }
	>["topic"]
	spyOn(topicTools, "loadEditableTopic").mockResolvedValue({ status: "ok", topic: editableTopic, userId: "maya" })
}

// the member it was shown to says yes, and the preview is applied under that member's rights
test.each(["yes, do it", "Can you apply the daily schedule?", "Please save the daily schedule for us now."])(
	"apply the agreed room preview for its member: %s",
	async (roomProposalReply) => {
		// the member's stored preview, taken back by the delete
		const roomProposalQueries = stubConnectionPool(() => [[encryptChatJson({ frequency: "daily" })]])
		stubEditableTopic()
		spyOn(saveTopicGate, "toTopicEditRejection").mockResolvedValue(null)
		const checkAgreementSpy = spyOn(agreement, "checkAgreement").mockResolvedValue({
			decision: "agree",
			totalTokens: 9,
		})
		const updateTopicFieldsSpy = spyOn(topicTools, "updateTopicFields").mockResolvedValue({
			status: "saved",
			topicName: "Agents",
			defaultTeamName: null,
		})
		const roomToolCalls = toEmptyChatTurnToolCalls()
		const chatProposalResult = await answerChatRoomProposal({
			userId: "maya",
			topicId: "topic-1",
			teamId: "team-1",
			question: `@carl ${roomProposalReply}`,
			toolCalls: roomToolCalls,
		})

		// the delete names this member's row in this team's chat room alone, and the check reads this member's words without
		// the mention
		expect(roomProposalQueries[0]?.text).toStartWith('delete from "chat_proposals"')
		expect(roomProposalQueries[0]?.values).toEqual(["maya", "topic-1", "team-1"])
		expect(checkAgreementSpy.mock.calls[0]?.[0].userWords).toBe(roomProposalReply)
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
	},
)

test.each(["Yes, add web search", "Yes, compare the earlier prices", "What will the change do?"])(
	"keep a question or a different request from approving the room schedule: %s",
	async (roomProposalReply) => {
		// Give the member a pending daily schedule and an overconfident classifier.
		stubConnectionPool(() => [[encryptChatJson({ frequency: "daily" })]])
		const agreementCheck = spyOn(agreement, "checkAgreement").mockResolvedValue({ decision: "agree", totalTokens: 9 })
		const saveTopicFields = spyOn(topicTools, "updateTopicFields")
		const roomProposalResult = await answerChatRoomProposal({
			userId: "maya",
			topicId: "topic-1",
			teamId: "team-1",
			question: `@carl ${roomProposalReply}`,
			toolCalls: toEmptyChatTurnToolCalls(),
		})
		// Reject the unrelated reply before an agreement call can spend or save.
		expect(agreementCheck).not.toHaveBeenCalled()
		expect(saveTopicFields).not.toHaveBeenCalled()
		expect(roomProposalResult.serverToolCalls).toEqual([])
	},
)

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
	stubEditableTopic()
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
