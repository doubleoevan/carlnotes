// streaming a chat turn's reply to the user, then saving its row, the proposal it leaves standing, and its topic draft,
// then marking the reply's end, writing its suggested reply, and storing its sent attachments

import { toChatReplyLineText } from "@carlnotes/contracts/chatTurns"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { TopicDraft } from "@carlnotes/contracts/topicPayloads"
import type { CustomerChat } from "@carlnotes/db/inspectionChat"
import { isBudgetRejection, SPENT_BUDGET_REJECTION } from "@carlnotes/models/models"
import { reserveUserSpend, type SpendReservation } from "@carlnotes/models/spendReservations"
import type { ChatReplyStream } from "@carlnotes/pipeline/chat/index"
import type { PodcastEpisodeChapterContext } from "@carlnotes/pipeline/chat/retrievePodcastEpisodeChapter"
import {
	MAX_SUGGESTED_REPLY_DOLLARS,
	type SuggestedReplyChatTurn,
	writeSuggestedReply,
} from "@carlnotes/pipeline/chat/suggestedReply"
import { reportError } from "@carlnotes/server/monitoring"
import { isSuggestedReplyOn } from "@carlnotes/server/suggestedReplySettings"
import type { Context } from "hono"
import { stream } from "hono/streaming"
import { trackBackgroundWork } from "../backgroundWork"
import type { AnalyticsProperties } from "../currentUser"
import type { ChatTurnToolCalls } from "../tool/chatTools"
import { saveTopicDraft } from "../topic/topicDrafts"
import { storeTopicChatAttachments } from "./attachments"
import type { StorableChatAttachment } from "./chatAttachmentParts"
import { type ChatPage, toChatPageId } from "./chatPages"
import { addChatTurnSpend } from "./chatSpendRows"
import {
	type SavedChatTurn,
	type SaveFinishedChatTurnOptions,
	saveChatSetupSpend,
	saveFinishedChatTurn,
} from "./chatTurnSave"
import { writeReplyStream } from "./replyStream"

// a chat turn's reply once its retrieval returned, and the tokens the agreement check spent before it
export type LoadedChatReply = { chatReply: ChatReplyStream; agreementTokens: number }

// one chat turn whose reply is streaming
export type StreamedChatTurn = {
	chatTurnSignal?: AbortSignal
	chatTurnController?: AbortController
	setupUsage?: { agreementTokens: number; embeddingTokens: number }
	customerChat?: CustomerChat
	// the reply, which loads after the response's headers are sent, or null if the page has nothing to chat about
	loadedChatReply: Promise<LoadedChatReply | null>
	// who asked on which page, and what they sent
	userId: string
	page: ChatPage
	question: string
	attachments: StorableChatAttachment[]
	// whether the gate keeps the text, whether the question was spoken, and what the topic tools did
	isPersisted: boolean
	isSpoken: boolean
	toolCalls: ChatTurnToolCalls
	// the podcast episode chapter that a podcast player question was asked during
	podcastEpisodeChapter?: PodcastEpisodeChapterContext
	// the Topic Post that a question asked from its page was about, and whether the user owns its topic
	topicPostId?: string
	isTopicOwner?: boolean
	// the properties that the analytics event is sent with, and the LiteLLM key for the attachment summaries
	analyticsProperties: AnalyticsProperties
	litellmApiKey: string
	// the new-topic chat's draft as the turn started
	topicDraft?: TopicDraft
	// the turn's reservation against the user's budget, released once the turn's spend row is saved
	reservation: SpendReservation | null
	// the inspection kind of the topic the turn is on. a Security Topic's turn gets no suggested reply
	inspectionKind?: InspectionKind | null
	// the chat turns before this one that the suggested reply reads, oldest first
	recentChatTurns?: SuggestedReplyChatTurn[]
}

// the blank line a reply stream opens with, so its headers reach the client before the retrieval returns
export const OPENING_LINE = "\n"

/**
 * Sends the response's headers, waits for the reply's retrieval, streams the reply to the user, then saves the chat
 * turn whether the stream finished or broke. A failed setup keeps only the reported spend.
 */
export function streamChatTurn(requestContext: Context, chatTurn: StreamedChatTurn): Response {
	// a reply that fails before the stream reads it is read below, never left unhandled
	chatTurn.loadedChatReply.catch(() => {})
	return stream(requestContext, async (chatResponseStream) => {
		// cancel private Topic work as soon as the response closes
		if (chatTurn.chatTurnController) {
			chatResponseStream.onAbort(() => chatTurn.chatTurnController?.abort())
		}
		// send the headers now with a blank line, which a reader skips. Bun sends no header before the first chunk
		await chatResponseStream.write(OPENING_LINE)

		// wait for the reply. one that never starts, or whose page has nothing to chat about, releases the reservation
		// and closes with a failed line
		let loadedChatReply: LoadedChatReply | null = null
		try {
			loadedChatReply = await chatTurn.loadedChatReply
			// a page with nothing to chat about closes with the failed line
			if (!loadedChatReply) {
				await writeClosingLine(chatResponseStream, toChatReplyLineText({ type: "failed" }))
			}
		} catch (replySetupError) {
			await writeClosingLine(chatResponseStream, toClosingLine(chatTurn, replySetupError))
		}

		// save reported setup usage only when there is no completion to bill
		if (!loadedChatReply) {
			await saveChatSetupSpend(chatTurn)
			await chatTurn.reservation?.release()
			return
		}

		// forward the reply, with the tool calls as each tool returns. only a reply that finished leaves a proposal
		let isReplyFinished = false
		try {
			await writeReplyStream(chatResponseStream, loadedChatReply.chatReply, chatTurn.toolCalls)
			isReplyFinished = true
		} catch (replyStreamError) {
			// the stream still spent tokens, so the save below still runs
			await writeClosingLine(chatResponseStream, toClosingLine(chatTurn, replyStreamError))
		}

		// save the turn, release its reservation, mark the reply's end, write its suggested reply, and store its files
		await finishStreamedChatTurn({ writeStream: chatResponseStream, chatTurn, loadedChatReply, isReplyFinished })
	})
}

// the response stream a finished chat turn writes its last lines to: its write, whether the user left, and the call
// that runs once they do
type ChatTurnWriteStream = {
	write: (text: string) => Promise<unknown>
	aborted: boolean
	onAbort: (listener: () => void) => void
}

// the response stream, and the chat turn with its reply
type FinishStreamedChatTurnOptions = SaveFinishedChatTurnOptions & { writeStream: ChatTurnWriteStream }

// what follows the reply: the save, the topic draft, the reservation's release, the saved line, the suggested reply, and the
// sent attachments in the background
async function finishStreamedChatTurn({
	writeStream: chatResponseStream,
	chatTurn,
	loadedChatReply,
	isReplyFinished,
}: FinishStreamedChatTurnOptions): Promise<void> {
	// save the spend whether the stream finished or broke, then the topic draft the chat turn wrote. a chat turn that
	// created the topic already deleted it
	const savedChatTurn = await saveFinishedChatTurn({ chatTurn, loadedChatReply, isReplyFinished })
	if (chatTurn.toolCalls.topicDraft && !chatTurn.toolCalls.createdTopicId) {
		await saveTopicDraft(chatTurn.userId, chatTurn.toolCalls.topicDraft).catch((draftSaveError) => {
			console.error("topic draft save failed", draftSaveError)
			reportError(draftSaveError, "chat")
		})
	}

	// release the turn's reservation, which the saved row now counts, before the reply's end
	await chatTurn.reservation?.release()

	// mark the reply's end, then write the suggested reply under its own reservation and add its spend to the row
	if (isReplyFinished && savedChatTurn) {
		await writeClosingLine(chatResponseStream, toChatReplyLineText({ type: "saved" }))
		await writeSuggestedReplyLine({
			writeStream: chatResponseStream,
			chatTurn,
			savedChatTurn,
			checkAccess: loadedChatReply.chatReply.checkAccess,
		})
	}

	// store attachments only on a Topic and after the turn has settled
	const storedTopicId = chatTurn.page.topicId
	if (storedTopicId === undefined || !chatTurn.attachments.length || chatTurn.chatTurnSignal?.aborted) {
		return
	}
	// recheck after the suggestion wait before storing files or starting paid summaries
	const checkTopicAccess = loadedChatReply.chatReply.checkAccess
	async function canStoreAttachment(): Promise<boolean> {
		if (chatResponseStream.aborted || chatTurn.chatTurnSignal?.aborted) {
			return false
		}
		// stop later files and summaries when the turn ends during a grant check
		const hasAttachmentAccess = !checkTopicAccess || (await checkTopicAccess().catch(() => false))
		return hasAttachmentAccess && !chatResponseStream.aborted && !chatTurn.chatTurnSignal?.aborted
	}
	if (!savedChatTurn || !isReplyFinished || !(await canStoreAttachment())) {
		return
	}
	// Register the entire storage batch before releasing the response stream.
	trackBackgroundWork(
		storeTopicChatAttachments(
			chatTurn.userId,
			storedTopicId,
			savedChatTurn.isPersisted ? savedChatTurn.chatTurnId : null,
			chatTurn.attachments,
			chatTurn.customerChat,
			canStoreAttachment,
		).catch(() => {
			reportError(new Error("Chat attachment batch failed"), "chat", { topicId: storedTopicId })
		}),
	)
}

// the closing line of a reply that failed. a spent budget closes with its text. any other failure is reported and closes with the failed line
function toClosingLine(chatTurn: StreamedChatTurn, error: unknown): string {
	if (!chatTurn.customerChat && isBudgetRejection(error)) {
		return toChatReplyLineText({ type: "text", text: `\n\n${SPENT_BUDGET_REJECTION}` })
	}
	reportError(new Error("Chat reply failed"), "chat", { topicId: toChatPageId(chatTurn.page) })
	return toChatReplyLineText({ type: "failed" })
}

// write the closing line. a user who already left cannot be written to, and that must not skip the save after it
async function writeClosingLine(
	writeStream: { write: (text: string) => Promise<unknown> },
	closingLine: string,
): Promise<void> {
	try {
		await writeStream.write(closingLine)
	} catch (closingError) {
		console.error("chat stream close failed", closingError)
	}
}

// the stream the suggested reply is written to, the chat turn it follows, and that chat turn's saved row
type WriteSuggestedReplyLineOptions = {
	checkAccess?: () => Promise<boolean>
	writeStream: ChatTurnWriteStream
	chatTurn: StreamedChatTurn
	savedChatTurn: SavedChatTurn
}

// write the suggested reply's line and add its spend to the saved row, if the chat turn may have one. a stopped,
// spoken, podcast, or created turn and a chat the setting leaves off get none
async function writeSuggestedReplyLine({
	writeStream: chatResponseStream,
	chatTurn,
	savedChatTurn,
	checkAccess: checkTopicAccess,
}: WriteSuggestedReplyLineOptions): Promise<void> {
	if (!isSuggestedReplyTurn(chatTurn) || chatResponseStream.aborted) {
		return
	}

	// the call reserves its own largest cost, and a spent budget makes no call
	const suggestedReplyReservation = await reserveUserSpend({
		userId: chatTurn.userId,
		kind: "suggestedReply",
		maxDollars: MAX_SUGGESTED_REPLY_DOLLARS,
	})
	if (suggestedReplyReservation === "rejected") {
		return
	}

	// cancel a pending suggestion on disconnect or when the turn reaches its deadline
	const requestAbortController = new AbortController()
	chatResponseStream.onAbort(() => requestAbortController.abort())
	const suggestedReplySignal = chatTurn.chatTurnSignal
		? AbortSignal.any([requestAbortController.signal, chatTurn.chatTurnSignal])
		: requestAbortController.signal
	// recheck access before the call and release its reservation on every exit
	try {
		if (checkTopicAccess && !(await checkTopicAccess().catch(() => false))) {
			return
		}
		// stop after the grant check if the turn ended while it was pending
		if (suggestedReplySignal.aborted) {
			return
		}
		await writeSuggestedReplyAndSpend({
			checkAccess: checkTopicAccess,
			writeStream: chatResponseStream,
			chatTurn,
			savedChatTurn,
			requestAbortSignal: suggestedReplySignal,
		})
	} finally {
		await suggestedReplyReservation.release()
	}
}

// make one call over the recent turns and this one, write its line, and add its tokens to the turn's saved spend
async function writeSuggestedReplyAndSpend({
	writeStream: chatResponseStream,
	chatTurn,
	savedChatTurn,
	requestAbortSignal,
	checkAccess: checkTopicAccess,
}: WriteSuggestedReplyLineOptions & { requestAbortSignal: AbortSignal }): Promise<void> {
	const {
		suggestedReply,
		totalTokens: suggestedReplyTokenCount,
		costDollars,
	} = await writeSuggestedReply({
		chatTurns: [...(chatTurn.recentChatTurns ?? []), { question: chatTurn.question, answer: savedChatTurn.answer }],
		topicDraft: chatTurn.page.newTopic ? (chatTurn.toolCalls.topicDraft ?? chatTurn.topicDraft) : undefined,
		litellmApiKey: chatTurn.litellmApiKey,
		requestAbortSignal,
	})
	if (
		suggestedReply &&
		(!checkTopicAccess || (await checkTopicAccess().catch(() => false))) &&
		!requestAbortSignal.aborted
	) {
		await writeClosingLine(chatResponseStream, toChatReplyLineText({ type: "suggestedReply", suggestedReply }))
	}

	// add the call's tokens to the turn's saved spend, and report a failed add
	if (suggestedReplyTokenCount > 0) {
		await addChatTurnSpend(savedChatTurn.chatTurnId, suggestedReplyTokenCount, costDollars).catch(
			(suggestionSpendError: unknown) => {
				console.error(
					`adding the suggested reply's spend failed for ${toChatPageId(chatTurn.page)}`,
					suggestionSpendError,
				)
				reportError(suggestionSpendError, "chat", { topicId: toChatPageId(chatTurn.page) })
			},
		)
	}
}

// whether a finished chat turn may have a suggested reply: typed, asked from a private chat the setting turns on, not
// from the podcast player, and not the turn that created the topic
function isSuggestedReplyTurn(chatTurn: StreamedChatTurn): boolean {
	// only the platform's ordinary chat model has a suggestion route
	if (chatTurn.customerChat || chatTurn.inspectionKind === "security") {
		return false
	}

	// spoken and player turns have no typed follow-up
	if (chatTurn.isSpoken || chatTurn.podcastEpisodeChapter || chatTurn.toolCalls.createdTopicId) {
		return false
	}
	// the rollout applies only to eligible turns
	return isSuggestedReplyOn({ isNewTopicChat: chatTurn.page.newTopic === true })
}
