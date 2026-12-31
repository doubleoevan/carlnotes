// the chat_turns rows of a private conversation: saving one for every private chat turn, and reading or clearing a
// user's conversation

import type { ChatTurnRow, ChatTurnTopicPost } from "@carlnotes/contracts/chat"
import { CHAT_HISTORY_TURNS } from "@carlnotes/contracts/chatTurns"
import { type ChatTurnKind, conversationChatTurnKinds, type PodcastEpisodeSpeaker } from "@carlnotes/contracts/enums"
import type { ChatToolCall, PodcastEpisodeChapterRef } from "@carlnotes/contracts/payloads"
import { toTopicPostPath } from "@carlnotes/contracts/seo"
import { db } from "@carlnotes/db"
import { chatTurns } from "@carlnotes/db/schema/chat"
import { topicPosts } from "@carlnotes/db/schema/topicPosts"
import { topics } from "@carlnotes/db/schema/topics"
import { trackEvent } from "@carlnotes/server/analytics"
import { decryptChatText } from "@carlnotes/server/privateText"
import { and, desc, eq, inArray, isNotNull, isNull, type SQL, sql } from "drizzle-orm"
import { isAllowed } from "../authorization"
import type { AnalyticsProperties } from "../currentUser"
import { deleteChatAttachments } from "./attachments"
import { loadTopicChatTurnAttachments } from "./chatAttachmentReads"
import { type ChatPage, toChatKind, toChatPageId } from "./chatPages"
import { type ChatTurnSpend, toChatTurnCost, toSpendColumns } from "./chatSpendRows"
import { decryptChatJson, encryptChatJson, encryptChatText } from "./encryption"
import { loadChatLinkPreviews } from "./linkPreviews"

// what one private chat turn spent and said
export type ToChatTurnRowOptions = ChatTurnSpend & {
	userId: string
	page: ChatPage
	// whether the gate keeps the chat turn's text, and the text itself
	isPersisted: boolean
	question: string
	answer: string
	toolCalls: ChatToolCall[]
	// whether the question was spoken and the reply read aloud
	isSpoken: boolean
	// a podcast chat turn's podcast episode and chapter, and the speaker who answered it
	podcastEpisodeChapter?: PodcastEpisodeChapterRef
	podcastAnswerSpeaker?: PodcastEpisodeSpeaker
	// the Topic Post that a chat turn asked from its page was about
	topicPostId?: string
}

// a chat turn to save, the properties that its analytics event is sent with, and whether the user owns the page's
// topic
type SaveChatTurnOptions = ToChatTurnRowOptions & { analyticsProperties: AnalyticsProperties; isTopicOwner?: boolean }

/**
 * Saves a finished chat turn's row, with its text only if the gate persists it, and returns the row's id.
 */
export async function saveChatTurn({
	analyticsProperties,
	isTopicOwner = false,
	...chatTurnRowOptions
}: SaveChatTurnOptions): Promise<string | null> {
	// build the row and insert it
	const chatTurnRow = toChatTurnRow(chatTurnRowOptions)
	const [savedChatTurnRow] = await db.insert(chatTurns).values(chatTurnRow).returning({ id: chatTurns.id })

	// a question asked from a Topic Post's page is counted by its post and its topic, with no text
	const { userId, page: chatPage, isSpoken: isSpokenChatTurn, topicPostId } = chatTurnRowOptions
	if (topicPostId) {
		trackEvent("social_topic_post_chat", userId, {
			...analyticsProperties,
			objectId: topicPostId,
			topicId: toChatPageId(chatPage),
			isOwner: isTopicOwner,
		})
	}

	// count the chat turn exactly when its row is saved. a podcast chat turn names who answered it
	trackEvent("chat_turn_sent", userId, {
		...chatTurnRowOptions.topicMemoryUsage,
		...analyticsProperties,
		topicId: toChatPageId(chatPage),
		chatKind: toChatKind(chatPage),
		chatTurnKind: chatTurnRow.kind,
		...(chatTurnRow.podcastAnswerSpeaker ? { speaker: chatTurnRow.podcastAnswerSpeaker } : {}),
		isSpoken: isSpokenChatTurn,
	})
	return savedChatTurnRow?.id ?? null
}

/**
 * Returns the row that one finished private chat turn writes.
 */
export function toChatTurnRow({
	userId,
	page: chatPage,
	totalTokens: chatModelTokenCount,
	securityChatSpend,
	writerSpend,
	topicMemoryUsage,
	isCustomerPaid,
	searchCount: webSearchCount,
	isPersisted: isChatTurnPersisted,
	question: chatQuestion,
	answer: chatAnswer,
	toolCalls: chatToolCalls,
	isSpoken: isSpokenChatTurn,
	podcastEpisodeChapter,
	podcastAnswerSpeaker,
	topicPostId,
}: ToChatTurnRowOptions): typeof chatTurns.$inferInsert {
	// return the row. a chat turn that does not persist stores null text and only its spend.
	// a podcast chat turn also names its podcast episode, its chapter, and who answered it, and a Topic Post chat turn
	// names its post
	return {
		kind: toPrivateChatTurnKind({ podcastEpisodeChapter, topicPostId }),
		userId,
		topicId: chatPage.topicId ?? null,
		teamId: chatPage.teamId ?? null,
		...toSpendColumns({
			totalTokens: chatModelTokenCount + (topicMemoryUsage?.embeddingTokens ?? 0),
			cost: toChatTurnCost({
				totalTokens: chatModelTokenCount,
				securityChatSpend,
				writerSpend,
				searchCount: webSearchCount,
				isCustomerPaid,
				topicMemoryUsage,
			}),
		}),
		question: isChatTurnPersisted ? encryptChatText(chatQuestion) : null,
		answer: isChatTurnPersisted ? encryptChatText(chatAnswer) : null,
		// the tool calls as encrypted json
		toolCalls: isChatTurnPersisted && chatToolCalls.length > 0 ? encryptChatJson(chatToolCalls) : null,
		isSpoken: isSpokenChatTurn,
		podcastEpisodeId: podcastEpisodeChapter?.podcastEpisodeId ?? null,
		chapterPosition: podcastEpisodeChapter?.chapterPosition ?? null,
		podcastAnswerSpeaker: podcastEpisodeChapter ? (podcastAnswerSpeaker ?? "host") : null,
		topicPostId: topicPostId ?? null,
	}
}

// the kind of a private chat turn's row: asked from the podcast player, from a Topic Post's page, or from the chat
function toPrivateChatTurnKind({
	podcastEpisodeChapter,
	topicPostId,
}: Pick<ToChatTurnRowOptions, "podcastEpisodeChapter" | "topicPostId">): ChatTurnKind {
	if (podcastEpisodeChapter) {
		return "podcast"
	}
	return topicPostId ? "topic_post" : "private"
}

/**
 * Loads a conversation in reading order. Every read is bounded before decryption.
 */
export async function loadChatTurns(
	userId: string | null,
	page: ChatPage,
	history?: { before?: string; chatHistoryCursor?: string },
): Promise<ChatTurnRow[]> {
	// return nothing for a visitor, or for a user whose chat text the gate does not keep
	if (!userId || !(await isAllowed(userId, "chat:persist"))) {
		return []
	}

	// read the page's conversation rows that kept their text newest first, and the attachments sent with them.
	// an unpersisted or cleared chat turn has no text. only a topic conversation stores attachments
	const before = history?.before
	const chatTurnQuery = db
		.select({
			id: chatTurns.id,
			question: chatTurns.question,
			answer: chatTurns.answer,
			toolCalls: chatTurns.toolCalls,
			isSpoken: chatTurns.isSpoken,
			podcastEpisodeId: chatTurns.podcastEpisodeId,
			chapterPosition: chatTurns.chapterPosition,
			podcastAnswerSpeaker: chatTurns.podcastAnswerSpeaker,
			createdAt: chatTurns.createdAt,
			// a Topic Post chat turn's kind, and its post's title and topic while the post exists
			kind: chatTurns.kind,
			topicPostId: topicPosts.id,
			topicPostTitle: topicPosts.title,
			topicPostTopicId: topics.id,
			topicPostTopicName: topics.name,
		})
		.from(chatTurns)
		.leftJoin(topicPosts, eq(topicPosts.id, chatTurns.topicPostId))
		.leftJoin(topics, eq(topics.id, topicPosts.topicId))
		.where(
			and(
				eq(chatTurns.userId, userId),
				toPageFilter(page),
				before
					? sql`(${chatTurns.createdAt}, ${chatTurns.id}) < (select ${chatTurns.createdAt}, ${chatTurns.id} from ${chatTurns} where ${eq(chatTurns.id, before)} and ${eq(chatTurns.userId, userId)} and ${toPageFilter(page)})`
					: undefined,
				isNotNull(chatTurns.question),
				isNotNull(chatTurns.answer),
			),
		)
		.orderBy(desc(chatTurns.createdAt), desc(chatTurns.id))
	const chatTurnRows = await chatTurnQuery.limit(history ? CHAT_HISTORY_TURNS + 1 : CHAT_HISTORY_TURNS)

	// Page on the raw rows so failed decryptions cannot stop the reader from reaching earlier turns.
	if (history && chatTurnRows.length > CHAT_HISTORY_TURNS) {
		chatTurnRows.pop()
		history.chatHistoryCursor = chatTurnRows.at(-1)?.id
	}
	const attachmentsByChatTurnId =
		page.topicId && chatTurnRows.length
			? await loadTopicChatTurnAttachments(
					userId,
					page.topicId,
					chatTurnRows.map((row) => row.id),
				)
			: new Map<string, never[]>()

	// decrypt each stored pair in reading order, dropping any text that fails to verify. the null check narrows the
	// row's type, the query already kept the text
	const decryptedChatTurns = chatTurnRows.reverse().flatMap((chatTurnRow) => {
		if (chatTurnRow.question === null || chatTurnRow.answer === null) {
			return []
		}

		// keep a pair only if both sides decrypt
		const question = decryptChatText(chatTurnRow.question)
		const answer = decryptChatText(chatTurnRow.answer)
		if (question === null || answer === null) {
			return []
		}

		// add the attachments sent with this question
		const attachments = attachmentsByChatTurnId.get(chatTurnRow.id) ?? []
		return [
			{
				question,
				answer,
				toolCalls: toChatToolCalls(chatTurnRow.toolCalls),
				at: chatTurnRow.createdAt.toISOString(),
				isSpoken: chatTurnRow.isSpoken,
				...toChatTurnRowPodcastFields(chatTurnRow),
				topicPost: toChatTurnTopicPost(chatTurnRow),
				attachments,
			},
		]
	})

	// look up every question's and answer's first link preview in one query.
	// even indexes key the questions and odd ones the answers
	const linkPreviewEntries: [number, string][] = decryptedChatTurns.flatMap((chatTurn, index) => [
		[index * 2, chatTurn.question],
		[index * 2 + 1, chatTurn.answer],
	])
	const linkPreviewsByIndex = await loadChatLinkPreviews(new Map(linkPreviewEntries))
	return decryptedChatTurns.map((chatTurn, index) => ({
		...chatTurn,
		linkPreviews: linkPreviewsByIndex.get(index * 2) ?? [],
		answerLinkPreviews: linkPreviewsByIndex.get(index * 2 + 1) ?? [],
	}))
}

// a stored row's speaker and podcast episode chapter: a podcast chat turn's own, or host and no chapter for a private
// chat turn
function toChatTurnRowPodcastFields({
	podcastEpisodeId,
	chapterPosition,
	podcastAnswerSpeaker,
}: Pick<typeof chatTurns.$inferSelect, "podcastEpisodeId" | "chapterPosition" | "podcastAnswerSpeaker">): Pick<
	ChatTurnRow,
	"speaker" | "podcastEpisodeChapter"
> {
	return {
		speaker: podcastAnswerSpeaker ?? "host",
		podcastEpisodeChapter:
			podcastEpisodeId !== null && chapterPosition !== null ? { podcastEpisodeId, chapterPosition } : null,
	}
}

// what a stored row's Topic Post reads as: null for a turn not asked from a post's page, the post's title and page
// while the post exists, and neither once it is deleted
function toChatTurnTopicPost(chatTurnRow: {
	kind: ChatTurnKind
	topicPostId: string | null
	topicPostTitle: string | null
	topicPostTopicId: string | null
	topicPostTopicName: string | null
}): ChatTurnTopicPost | null {
	// a turn asked from the chat or the podcast player names no post
	if (chatTurnRow.kind !== "topic_post") {
		return null
	}

	// a deleted post leaves the turn its kind alone
	const { topicPostId, topicPostTitle, topicPostTopicId, topicPostTopicName } = chatTurnRow
	if (topicPostId === null || topicPostTitle === null || topicPostTopicId === null || topicPostTopicName === null) {
		return { title: null, path: null }
	}
	return {
		title: topicPostTitle,
		path: toTopicPostPath(
			{ id: topicPostTopicId, name: topicPostTopicName },
			{ id: topicPostId, title: topicPostTitle },
		),
	}
}

// the filter for a page's conversation rows: a topic's private, podcast, and Topic Post chat turns, a team's own
// private chat turns with no topic, or the new-topic chat's private chat turns with neither
function toPageFilter(page: ChatPage): SQL | undefined {
	if (page.topicId !== undefined) {
		return and(eq(chatTurns.topicId, page.topicId), inArray(chatTurns.kind, conversationChatTurnKinds))
	}
	// filter to the user's chat turns with no topic and no team for the new-topic chat
	if (page.teamId === undefined) {
		return and(isNull(chatTurns.topicId), isNull(chatTurns.teamId), eq(chatTurns.kind, "private"))
	}
	return and(eq(chatTurns.teamId, page.teamId), isNull(chatTurns.topicId), eq(chatTurns.kind, "private"))
}

// the tool calls that a stored chat turn made, empty if the row has none or its text does not decrypt or parse
function toChatToolCalls(storedToolCalls: string | null): ChatToolCall[] {
	return (decryptChatJson(storedToolCalls) as ChatToolCall[] | null) ?? []
}

/**
 * Clears the user's conversation on one page, and a topic's kept attachments with it.
 * The rows stay, so a clear never resets the month's spend.
 */
export async function clearChatTurns(userId: string, page: ChatPage): Promise<void> {
	// null the text and keep the rows
	await db
		.update(chatTurns)
		.set({ question: null, answer: null, toolCalls: null })
		.where(and(eq(chatTurns.userId, userId), toPageFilter(page)))

	// delete a topic's kept attachments. only a topic conversation stores any
	if (page.topicId) {
		await deleteChatAttachments(page.topicId, userId)
	}
}
