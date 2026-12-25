// carl's question for one chat room turn, written from the chat window, the running summary it rolls,
// and the room's shared files

import { CHAT_ATTACHMENT_TEXT_CHARS, CHAT_ROOM_ATTACHMENT_LIMIT } from "@carlnotes/contracts/chat"
import { type DbTransaction, db } from "@carlnotes/db"
import { chatRoomAttachments, chatRoomMessages, chatRoomSummaries } from "@carlnotes/db/schema/chat"
import { fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { decryptChatText } from "@carlnotes/server/privateText"
import { and, asc, desc, eq, gt, inArray, lt, lte, sql } from "drizzle-orm"
import { toDecryptedLengthSql } from "./encryption"
import { toTopicFilter } from "./roomAccess"

// how many chat messages the window includes before the summary takes over
const CHAT_ROOM_WINDOW_MESSAGES = 30

// how much of each rolled-out chat message the running summary keeps
const SUMMARY_MESSAGE_CHARS = 200
const SUMMARY_MAX_CHARS = 8000

// the characters a turn question holds beside its chat messages and shared files: the template and the running summary
const MAX_ROOM_QUESTION_TEMPLATE_CHARS = 4000 + SUMMARY_MAX_CHARS

// the characters each transcript line and each shared file adds beside its own words: an author, a quoted line it
// answers, and a file's name and uploader
const ROOM_LINE_LABEL_CHARS = 200

// the most shared files that a turn question includes, newest first, and the most characters they add. the character
// limit is one member's file limit times the longest file
const MAX_QUESTION_FILES = 100
const MAX_QUESTION_FILE_CHARS = CHAT_ROOM_ATTACHMENT_LIMIT * (CHAT_ATTACHMENT_TEXT_CHARS + ROOM_LINE_LABEL_CHARS)

// what the template's summary slot says for a chat room with no running summary yet
export const EMPTY_CHAT_ROOM_SUMMARY = "Nothing yet."

// what the template's attachments slot says for a chat room with nothing shared
export const EMPTY_CHAT_ROOM_ATTACHMENTS_BLOCK = "None yet."

// one chat message as the transcript names it: the author, what they wrote, and the chat message it answers, if any
export type ChatRoomTranscriptMessage = {
	authorUsername: string
	content: string
	repliedTo?: { authorUsername: string; content: string }
}

/** Builds carl's question for one chat room turn: the summary, the room's shared files, and the window's transcript. */
export async function buildModelRoomQuestion(
	transaction: DbTransaction,
	topicId: string | null,
	teamId: string,
): Promise<string> {
	// the window reads newest first under its limit, so a chat turn never loads the entire history
	const newestWindowChatMessages = await transaction
		.select()
		.from(chatRoomMessages)
		.where(and(toTopicFilter(chatRoomMessages.topicId, topicId), eq(chatRoomMessages.teamId, teamId)))
		.orderBy(desc(chatRoomMessages.id))
		.limit(CHAT_ROOM_WINDOW_MESSAGES)
	const windowChatMessages = newestWindowChatMessages.reverse()

	// everything older than the window joins the running summary before the chat turn reads it
	await addChatRoomSummary(transaction, topicId, teamId, windowChatMessages[0]?.id ?? 0)
	const [summaryRow] = await transaction
		.select({ summary: chatRoomSummaries.summary })
		.from(chatRoomSummaries)
		.where(and(toTopicFilter(chatRoomSummaries.topicId, topicId), eq(chatRoomSummaries.teamId, teamId)))

	// the chat messages and the chat room's attachments, in the shapes that the template reads
	const chatMessages = await toChatRoomMessages(transaction, topicId, teamId, windowChatMessages)
	const chatRoomAttachmentsBlock = await toChatRoomAttachmentsBlock(transaction, topicId, teamId)

	// one question through the versioned template: the summary, the attachments, and the chat messages
	return toModelRoomQuestion({
		summary: summaryRow?.summary ?? EMPTY_CHAT_ROOM_SUMMARY,
		chatRoomAttachmentsBlock,
		chatMessages,
	})
}

/**
 * Returns the most characters carl's question for the chat room's next turn holds, from what the chat room stores now:
 * the window's chat messages, the chat room's shared files, and the template and summary around them. The lengths are
 * summed in the database, so no stored text is read or decrypted.
 */
export async function loadModelRoomQuestionChars(topicId: string | null, teamId: string): Promise<number> {
	// the window's chat messages, newest first under the window's limit, each with its line's label
	const windowChatMessages = db
		.select({
			lineChars: sql<number>`${toDecryptedLengthSql(chatRoomMessages.content)} + ${ROOM_LINE_LABEL_CHARS}`.as(
				"line_chars",
			),
		})
		.from(chatRoomMessages)
		.where(and(toTopicFilter(chatRoomMessages.topicId, topicId), eq(chatRoomMessages.teamId, teamId)))
		.orderBy(desc(chatRoomMessages.id))
		.limit(CHAT_ROOM_WINDOW_MESSAGES)
		.as("window_chat_messages")

	// sum the window's lines and the shared files that the question includes
	const questionFiles = toQuestionFilesQuery(topicId, teamId)
	const [[windowRow], [attachmentsRow]] = await Promise.all([
		db.select({ chars: sql<string>`coalesce(sum(${windowChatMessages.lineChars}), 0)` }).from(windowChatMessages),
		db
			.select({ chars: sql<string>`coalesce(max(${questionFiles.totalFileChars}), 0)` })
			.from(questionFiles)
			.where(lte(questionFiles.totalFileChars, MAX_QUESTION_FILE_CHARS)),
	])
	return MAX_ROOM_QUESTION_TEMPLATE_CHARS + Number(windowRow?.chars ?? 0) + Number(attachmentsRow?.chars ?? 0)
}

// the template variables of a room turn's question, with the running summary, the room's shared files, and the transcript
type ModelRoomQuestionVariables = { summary: string; chatRoomAttachmentsBlock: string; chatMessages: string }

/**
 * Writes a room turn's question from the chat-room-turn template, with everything the members wrote fenced as data.
 */
export async function toModelRoomQuestion(modelRoomQuestionVariables: ModelRoomQuestionVariables): Promise<string> {
	const { template } = await fetchPromptTemplate("chat-room-turn")
	return writePrompt(template, modelRoomQuestionVariables)
}

/**
 * Returns one transcript line: the author, a clipped quote of the chat message they answered, if any, and what they
 * wrote.
 */
export function toChatRoomTranscriptLine({ authorUsername, content, repliedTo }: ChatRoomTranscriptMessage): string {
	// the answered chat message's author and opening, then the author and what they wrote
	const replyMessageDetails = repliedTo
		? ` (replying to ${repliedTo.authorUsername}: "${toClippedLine(repliedTo.content)}")`
		: ""
	return `${authorUsername}${replyMessageDetails}: ${content}`
}

// the chat messages put each author's username into the content which tells carl who asked what
async function toChatRoomMessages(
	transaction: DbTransaction,
	topicId: string | null,
	teamId: string,
	windowChatMessages: (typeof chatRoomMessages.$inferSelect)[],
): Promise<string> {
	// the replied-to ids the window itself does not include
	const messageRowByMessageId = new Map(windowChatMessages.map((chatMessageRow) => [chatMessageRow.id, chatMessageRow]))
	const answeredMessageIds = windowChatMessages
		.map((chatMessageRow) => chatMessageRow.replyToMessageId)
		.filter(
			(chatMessageId): chatMessageId is number => chatMessageId !== null && !messageRowByMessageId.has(chatMessageId),
		)

	// a reply may answer a line older than the window, so those rows are read by id in one batch, within this room's team
	const answeredMessageRows =
		answeredMessageIds.length === 0
			? []
			: await transaction
					.select()
					.from(chatRoomMessages)
					.where(
						and(
							toTopicFilter(chatRoomMessages.topicId, topicId),
							eq(chatRoomMessages.teamId, teamId),
							inArray(chatRoomMessages.id, answeredMessageIds),
						),
					)

	// the fetched rows join the window's map, so every reference resolves the same way
	for (const answeredChatMessageRow of answeredMessageRows) {
		messageRowByMessageId.set(answeredChatMessageRow.id, answeredChatMessageRow)
	}

	// each line names its author, then quotes whichever earlier line it answers
	return windowChatMessages
		.map((chatMessageRow) => {
			// the answered chatMessageRow still names itself when it sits past newer chatter or before the window
			const answeredChatMessageRow = chatMessageRow.replyToMessageId
				? messageRowByMessageId.get(chatMessageRow.replyToMessageId)
				: undefined
			// one transcript line: the author, who they answered, and what they said
			return toChatRoomTranscriptLine({
				authorUsername: chatMessageRow.authorUsername,
				content: decryptChatText(chatMessageRow.content) ?? "",
				repliedTo: answeredChatMessageRow
					? {
							authorUsername: answeredChatMessageRow.authorUsername,
							content: decryptChatText(answeredChatMessageRow.content) ?? "",
						}
					: undefined,
			})
		})
		.join("\n")
}

// the chat room's newest ready files, each with the most characters that it and every newer file add to the question.
// the lengths come from the encrypted text's length, without decrypting it
function toQuestionFilesQuery(topicId: string | null, teamId: string) {
	// the newest files, each with its own label
	const newestFiles = db
		.select({
			id: chatRoomAttachments.id,
			createdAt: chatRoomAttachments.createdAt,
			fileChars: sql<number>`${toDecryptedLengthSql(chatRoomAttachments.context)} + ${ROOM_LINE_LABEL_CHARS}`.as(
				"file_chars",
			),
		})
		.from(chatRoomAttachments)
		.where(
			and(
				toTopicFilter(chatRoomAttachments.topicId, topicId),
				eq(chatRoomAttachments.teamId, teamId),
				eq(chatRoomAttachments.status, "ready"),
			),
		)
		.orderBy(desc(chatRoomAttachments.createdAt), desc(chatRoomAttachments.id))
		.limit(MAX_QUESTION_FILES)
		.as("newest_files")

	// the running total from the newest file back
	return db
		.select({
			id: newestFiles.id,
			totalFileChars:
				sql<number>`sum(${newestFiles.fileChars}) over (order by ${newestFiles.createdAt} desc, ${newestFiles.id} desc)`.as(
					"total_file_chars",
				),
		})
		.from(newestFiles)
		.as("question_files")
}

// the chat room's newest attachments within the question's limits, oldest first, each with the words or description
// carl reads them by
async function toChatRoomAttachmentsBlock(
	transaction: DbTransaction,
	topicId: string | null,
	teamId: string,
): Promise<string> {
	const questionFiles = toQuestionFilesQuery(topicId, teamId)
	const chatRoomAttachmentRows = await transaction
		.select({
			name: chatRoomAttachments.name,
			uploaderUsername: chatRoomAttachments.uploaderUsername,
			context: chatRoomAttachments.context,
		})
		.from(chatRoomAttachments)
		.innerJoin(questionFiles, eq(questionFiles.id, chatRoomAttachments.id))
		.where(lte(questionFiles.totalFileChars, MAX_QUESTION_FILE_CHARS))
		.orderBy(asc(chatRoomAttachments.createdAt), asc(chatRoomAttachments.id))

	// a chat room with nothing shared says so in the template's slot
	if (chatRoomAttachmentRows.length === 0) {
		return EMPTY_CHAT_ROOM_ATTACHMENTS_BLOCK
	}

	// each file leads with its name and uploader
	return chatRoomAttachmentRows
		.map((chatRoomAttachmentRow) => {
			// an image whose description has not arrived yet still names itself
			const attachmentFileContext = chatRoomAttachmentRow.context
			return `### ${chatRoomAttachmentRow.name} (shared by ${chatRoomAttachmentRow.uploaderUsername})\n${attachmentFileContext || "An image with no description yet."}`
		})
		.join("\n\n")
}

// the first stretch of a replied-to line, enough to recognize it without repeating it whole
function toClippedLine(content: string): string {
	const singleLine = content.replaceAll("\n", " ")
	return singleLine.length > 100 ? `${singleLine.slice(0, 100)}…` : singleLine
}

// add the chat messages that left the window to the running summary, each clipped, the whole limited
async function addChatRoomSummary(
	transaction: DbTransaction,
	topicId: string | null,
	teamId: string,
	endMessageId: number,
): Promise<void> {
	// an empty chat room has nothing before the window to roll
	if (endMessageId === 0) {
		return
	}

	// only what the stored summary does not already cover
	const [storedSummaryRows] = await transaction
		.select()
		.from(chatRoomSummaries)
		.where(and(toTopicFilter(chatRoomSummaries.topicId, topicId), eq(chatRoomSummaries.teamId, teamId)))
	const startMessageId = storedSummaryRows?.summarizedThroughMessageId ?? 0

	// Read backwards until older messages cannot change the retained suffix.
	const summaryLines: string[] = []
	let summaryChars = 0
	let beforeMessageId = endMessageId
	let summarizedThroughChatMessageId = startMessageId
	while (summaryChars < SUMMARY_MAX_CHARS) {
		// A short page exhausts the uncovered range, including gaps from deleted messages.
		const rows = await transaction
			.select({
				id: chatRoomMessages.id,
				authorUsername: chatRoomMessages.authorUsername,
				content: chatRoomMessages.content,
			})
			.from(chatRoomMessages)
			.where(
				and(
					toTopicFilter(chatRoomMessages.topicId, topicId),
					eq(chatRoomMessages.teamId, teamId),
					gt(chatRoomMessages.id, startMessageId),
					lt(chatRoomMessages.id, beforeMessageId),
				),
			)
			.orderBy(desc(chatRoomMessages.id))
			.limit(64)
		for (const row of rows) {
			// Count the separator only between lines already present.
			const line = `${row.authorUsername}: ${(decryptChatText(row.content) ?? "").slice(0, SUMMARY_MESSAGE_CHARS)}`
			summaryChars += line.length + Number(summaryLines.length > 0)
			summaryLines.push(line)
			summarizedThroughChatMessageId = Math.max(summarizedThroughChatMessageId, row.id)
			beforeMessageId = row.id

			// stop once the summary reaches SUMMARY_MAX_CHARS
			if (summaryChars >= SUMMARY_MAX_CHARS) {
				break
			}
		}

		// a short page is the last one
		if (rows.length < 64) {
			break
		}
	}
	if (!summaryLines.length) {
		return
	}

	// Restore chronological order before clipping the first line.
	const prefix = storedSummaryRows?.summary ? `${storedSummaryRows.summary}\n` : ""
	const summary = (prefix + summaryLines.reverse().join("\n")).slice(-SUMMARY_MAX_CHARS)

	// save one row per chat room summary, moved forward with what the chat window covers
	await transaction
		.insert(chatRoomSummaries)
		.values({ topicId, teamId, summary, summarizedThroughMessageId: summarizedThroughChatMessageId })
		.onConflictDoUpdate({
			target: [chatRoomSummaries.topicId, chatRoomSummaries.teamId],
			set: { summary, summarizedThroughMessageId: summarizedThroughChatMessageId },
		})
}
