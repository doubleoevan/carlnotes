// exercise both summary writes for the Team's own chat room, where the Topic id is null
import { db } from "@carlnotes/db"
import { chatRoomAttachments, chatRoomMessages, chatRoomSummaries } from "@carlnotes/db/schema/chat"
import { teams } from "@carlnotes/db/schema/teams"
import { encryptPrivateText } from "@carlnotes/server/privateText"
import { sql } from "drizzle-orm"
import { buildModelRoomQuestion, toModelRoomQuestion } from "../chat/roomQuestion"
import type { toSignedInApp } from "../testSession"
import { assertNoProtectedMarkers, assertStorageCheck } from "./storageCanary"

type VerifyChatRoomSummaryOptions = {
	chatRoomTeamId: string
	firstChatRoomMessage: string
	attachmentText: string
}

/**
 * Checks that the stored summary, cursor and model question agree as messages leave the window.
 */
export async function verifyChatRoomSummary({
	chatRoomTeamId,
	firstChatRoomMessage,
	attachmentText,
}: VerifyChatRoomSummaryOptions): Promise<void> {
	// the marker must reach the question only through the running summary
	const oldestChatRoomMessageText = firstChatRoomMessage + "q".repeat(220)
	const laterChatRoomMessage = {
		teamId: chatRoomTeamId,
		authorUsername: "tester",
		content: encryptPrivateText("later"),
	}
	const insertedChatRoomMessages = await db
		.insert(chatRoomMessages)
		.values([
			{ ...laterChatRoomMessage, content: encryptPrivateText(oldestChatRoomMessageText) },
			...Array.from({ length: 30 }, () => laterChatRoomMessage),
		])
		.returning()
	// keep a shared file on the oldest message as the chat room summary advances
	const oldestChatRoomMessage = insertedChatRoomMessages[0]
	assertStorageCheck(oldestChatRoomMessage, "oldest chat room message")
	await db.insert(chatRoomAttachments).values({
		teamId: chatRoomTeamId,
		messageId: oldestChatRoomMessage.id,
		uploaderUsername: "tester",
		name: "file",
		kind: "text",
		context: attachmentText,
		status: "ready",
	})
	// two cursor positions exercise both insert and conflict update
	for (const summarizedChatRoomMessageCount of [1, 2]) {
		const questionVariables = await db.transaction((chatRoomTransaction) =>
			buildModelRoomQuestion(chatRoomTransaction, null, chatRoomTeamId),
		)
		const chatRoomQuestion = await toModelRoomQuestion(questionVariables)
		const [chatRoomSummary] = await db.select().from(chatRoomSummaries)
		// only the first 200 characters survive in each summary line
		const expectedChatRoomSummary = [`tester: ${oldestChatRoomMessageText.slice(0, 200)}`, "tester: later"]
			.slice(0, summarizedChatRoomMessageCount)
			.join("\n")
		assertStorageCheck(
			chatRoomQuestion.includes(expectedChatRoomSummary) &&
				chatRoomSummary?.summary === expectedChatRoomSummary &&
				chatRoomSummary.summarizedThroughMessageId === insertedChatRoomMessages[summarizedChatRoomMessageCount - 1]?.id,
			"chat room cursor",
		)
		const storedChatRoomSummary = await db.execute<{ summary: string }>(
			sql`select summary from room_summaries where team_id=${chatRoomTeamId}`,
		)
		const encryptedChatRoomSummary = storedChatRoomSummary.rows[0]?.summary
		assertStorageCheck(encryptedChatRoomSummary?.startsWith("enc2:"), "summary ciphertext")
		assertNoProtectedMarkers({
			checkLocation: "summary",
			observedContent: encryptedChatRoomSummary,
			forbiddenMarkers: [firstChatRoomMessage, attachmentText],
		})
		await db.insert(chatRoomMessages).values(laterChatRoomMessage)
	}
}

type VerifyChatRoomClearOptions = {
	topicOwnerApp: ReturnType<typeof toSignedInApp>
	teamChatRoomPath: string
	controlTeamId: string
}

/**
 * Checks that clearing a chat room affects only the selected Team.
 */
export async function verifyChatRoomClear({
	topicOwnerApp,
	teamChatRoomPath,
	controlTeamId,
}: VerifyChatRoomClearOptions): Promise<void> {
	await db.insert(teams).values({ id: controlTeamId, name: "Control" })
	await db
		.insert(chatRoomSummaries)
		.values({ teamId: controlTeamId, summary: "Control", summarizedThroughMessageId: 1 })
	assertStorageCheck(
		(await topicOwnerApp.request(`${teamChatRoomPath}/messages`, { method: "DELETE" })).ok,
		"clear chat room",
	)
	const chatRoomSummariesAfterClear = await db.select().from(chatRoomSummaries)
	assertStorageCheck(
		chatRoomSummariesAfterClear.length === 1 &&
			chatRoomSummariesAfterClear[0]?.teamId === controlTeamId &&
			chatRoomSummariesAfterClear[0].summary === "Control",
		"isolated chat room clear",
	)
}
