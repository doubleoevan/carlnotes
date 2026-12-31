import { withPodcastEpisodeNote } from "@carlnotes/contracts/chatQuestionNotes"
import type { PodcastEpisodeSpeaker } from "@carlnotes/contracts/enums"
import type { ChatToolCall } from "@carlnotes/contracts/payloads"
import type { ChatReplyCompletion } from "@carlnotes/pipeline/chat/index"
import { reportError } from "@carlnotes/server/monitoring"
import { toChatPageId } from "./chatPages"
import { recordChatProposal } from "./chatProposals"
import type { LoadedChatReply, StreamedChatTurn } from "./chatTurnStream"
import { saveChatTurn } from "./chatTurns"
import { saveLinkPreviews } from "./linkPreviews"

type ToSetupEmbeddingUsageOptions = {
	chatSetupUsage: StreamedChatTurn["setupUsage"]
	isSetupFailure?: boolean
}

// retain the question embedding for a resolved edit or an interrupted setup
function toSetupEmbeddingUsage({
	chatSetupUsage,
	isSetupFailure = false,
}: ToSetupEmbeddingUsageOptions): ChatReplyCompletion["topicMemoryUsage"] {
	if (!chatSetupUsage || (!chatSetupUsage.embeddingTokens && !isSetupFailure)) {
		return
	}
	return {
		embeddingTokens: chatSetupUsage.embeddingTokens,
		topicMemorySearchCount: 0,
		topicMemoryCount: 0,
		isTopicMemoryReadUnavailable: isSetupFailure,
		topicMemoryReadMs: 0,
	}
}

/**
 * Records reported setup usage when a turn ends before the writer starts.
 */
export async function saveChatSetupSpend({
	setupUsage: chatSetupUsage,
	userId,
	page: chatPage,
	isSpoken: isSpokenChatTurn,
	analyticsProperties,
}: StreamedChatTurn): Promise<void> {
	if (!chatSetupUsage || (!chatSetupUsage.embeddingTokens && !chatSetupUsage.agreementTokens)) {
		return
	}
	await saveChatTurn({
		userId,
		page: chatPage,
		isSpoken: isSpokenChatTurn,
		analyticsProperties,
		isPersisted: false,
		question: "",
		answer: "",
		toolCalls: [],
		// keep model and embedding usage at their respective prices
		totalTokens: chatSetupUsage.agreementTokens,
		searchCount: 0,
		topicMemoryUsage: toSetupEmbeddingUsage({ chatSetupUsage, isSetupFailure: true }),
	}).catch(() => reportError(new Error("Chat setup spend save failed"), "chat"))
}

// include the episode, chapter and speaker for podcast questions
function toStoredQuestion(chatTurn: StreamedChatTurn, podcastSpeaker: PodcastEpisodeSpeaker | undefined): string {
	const { podcastEpisodeChapter } = chatTurn
	return podcastEpisodeChapter
		? withPodcastEpisodeNote(chatTurn.question, { ...podcastEpisodeChapter, speaker: podcastSpeaker ?? "host" })
		: chatTurn.question
}

// the streamed chat turn, its loaded reply, and whether the reply finished
export type SaveFinishedChatTurnOptions = {
	chatTurn: StreamedChatTurn
	loadedChatReply: LoadedChatReply
	isReplyFinished: boolean
}

// a saved chat turn: its row's id, whether the row kept its text, and what carl answered and called
export type SavedChatTurn = { chatTurnId: string; isPersisted: boolean; answer: string; chatToolCalls: ChatToolCall[] }

// require a finished reply and live access on guarded Topic turns
async function canSaveReplyContent({
	chatTurn,
	loadedChatReply,
	isReplyFinished,
	isReplyIncomplete,
}: SaveFinishedChatTurnOptions & { isReplyIncomplete?: boolean }): Promise<boolean> {
	if (isReplyIncomplete || chatTurn.chatTurnSignal?.aborted) {
		return false
	}
	const { checkAccess: checkTopicAccess } = loadedChatReply.chatReply
	if (!checkTopicAccess) {
		return true
	}
	// catch a disconnect that arrived during the live grant check
	const hasLiveTopicAccess = isReplyFinished && (await checkTopicAccess().catch(() => false))
	return hasLiveTopicAccess && !chatTurn.chatTurnSignal?.aborted
}

/**
 * Saves a reply and its proposal while access holds. Retains only spend after a denial.
 */
export async function saveFinishedChatTurn({
	chatTurn,
	loadedChatReply,
	isReplyFinished,
}: SaveFinishedChatTurnOptions): Promise<SavedChatTurn | null> {
	// settle known setup usage separately only when the writer never supplied a completion
	const chatCompletion = await loadedChatReply.chatReply.completion.catch(() => null)
	if (!chatCompletion) {
		reportError(new Error("Chat turn completion failed"), "chat", { topicId: toChatPageId(chatTurn.page) })
		await saveChatSetupSpend(chatTurn)
		return null
	}
	try {
		// read the completed reply and charge its actual usage
		const {
			text: chatReplyText,
			hasCheckedTopicReply,
			totalTokens: chatReplyTokenCount,
			searchCount: webSearchCount,
			toolCalls: completedToolCalls,
			speaker: podcastSpeaker,
			securityChatSpend,
			writerSpend,
			topicMemoryUsage,
		} = chatCompletion
		// keep a partial draft out of history even when the stream closed without an error
		const canSaveChatContent = await canSaveReplyContent({
			chatTurn,
			loadedChatReply,
			isReplyFinished,
			isReplyIncomplete: chatCompletion.isReplyIncomplete,
		})
		const isChatTurnPersisted = canSaveChatContent && (chatTurn.isPersisted || chatTurn.toolCalls.count > 0)
		const savedChatTurnId = await saveChatTurn({
			userId: chatTurn.userId,
			page: chatTurn.page,
			totalTokens: chatReplyTokenCount + loadedChatReply.agreementTokens,
			topicMemoryUsage: topicMemoryUsage ?? toSetupEmbeddingUsage({ chatSetupUsage: chatTurn.setupUsage }),
			searchCount: webSearchCount,
			securityChatSpend,
			writerSpend,
			isCustomerPaid: !!chatTurn.customerChat,
			isPersisted: isChatTurnPersisted,
			// discard the revoked payload before constructing even a spend-only row
			question: canSaveChatContent ? toStoredQuestion(chatTurn, podcastSpeaker) : "",
			answer: canSaveChatContent ? chatReplyText : "",
			toolCalls: canSaveChatContent ? completedToolCalls : [],
			isSpoken: chatTurn.isSpoken,
			podcastEpisodeChapter: chatTurn.podcastEpisodeChapter,
			podcastAnswerSpeaker: podcastSpeaker,
			topicPostId: chatTurn.topicPostId,
			isTopicOwner: chatTurn.isTopicOwner,
			analyticsProperties: chatTurn.analyticsProperties,
		})

		if (!canSaveChatContent) {
			return null
		}
		// record the proposal the turn leaves standing. a failed record is reported and the save goes on
		if (isReplyFinished && savedChatTurnId) {
			await recordChatProposal({
				userId: chatTurn.userId,
				page: chatTurn.page,
				chatTurnId: savedChatTurnId,
				chatToolCalls: completedToolCalls,
				topicDraft: chatTurn.toolCalls.topicDraft ?? chatTurn.topicDraft,
			}).catch((proposalSaveError: unknown) => {
				console.error(`recording the proposal failed for ${toChatPageId(chatTurn.page)}`, proposalSaveError)
				reportError(proposalSaveError, "chat", { topicId: toChatPageId(chatTurn.page) })
			})
		}

		// protect links replayed from earlier private answers even on a turn with no matches
		if (
			isChatTurnPersisted &&
			!hasCheckedTopicReply &&
			!loadedChatReply.chatReply.shouldSkipLinkPreviews &&
			!loadedChatReply.chatReply.checkAccess &&
			!topicMemoryUsage?.topicMemoryCount
		) {
			void saveLinkPreviews(chatReplyText).catch((linkPreviewError) =>
				console.error("chat link preview failed", linkPreviewError),
			)
		}

		// return the row's id, whether it kept its text, and what carl answered and called
		return savedChatTurnId
			? {
					chatTurnId: savedChatTurnId,
					isPersisted: isChatTurnPersisted,
					answer: chatReplyText,
					chatToolCalls: completedToolCalls,
				}
			: null
	} catch {
		// keep the request out of storage failure diagnostics
		reportError(new Error("Chat turn save failed"), "chat", { topicId: toChatPageId(chatTurn.page) })
		return null
	}
}
