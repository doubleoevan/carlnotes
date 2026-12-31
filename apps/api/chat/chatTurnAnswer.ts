// answering an allowed chat turn on any private chat page: the podcast episode chapter it may name, its attachments,
// the proposal it may answer, its tools, and the streamed reply

import { CHAT_ATTACHMENT_ERRORS, type ChatAttachmentRejection } from "@carlnotes/contracts/chat"
import { withAttachmentNote } from "@carlnotes/contracts/chatQuestionNotes"
import type { TopicChatTurnPayload } from "@carlnotes/contracts/payloads"
import { ADMIN_QUOTA } from "@carlnotes/contracts/plans"
import { EMPTY_TOPIC_DRAFT, type TopicDraft, type TopicDraftTeam } from "@carlnotes/contracts/topicPayloads"
import { loadCustomerChat } from "@carlnotes/db/inspectionChat"
import { loadOrProvisionUserLiteLLMKey } from "@carlnotes/models/litellm"
import { readSecurityChatPrices } from "@carlnotes/models/models"
import { reserveUserSpend, toReleaseOnFailure } from "@carlnotes/models/spendReservations"
import type { ChatTurnInput } from "@carlnotes/pipeline/chat/chatMessages"
import { maxChatTurnDollars, toChatTurnMessageChars } from "@carlnotes/pipeline/chat/chatTurnCost"
import { chatWritingTask } from "@carlnotes/pipeline/chat/chatWritingTask"
import { streamChatReply } from "@carlnotes/pipeline/chat/index"
import {
	loadPodcastEpisodeChapterContext,
	type PodcastEpisodeChapterContext,
} from "@carlnotes/pipeline/chat/retrievePodcastEpisodeChapter"
import { loadTopicPostChatContext, type TopicPostChatContext } from "@carlnotes/pipeline/chat/retrieveTopicPost"
import type { Context } from "hono"
import { type AnalyticsProperties, toAnalyticsProperties } from "../currentUser"
import {
	type ChatTurnToolCalls,
	toEmptyChatTurnToolCalls,
	toOpenNewTopicChatTool,
	toTopicEditPreviewTools,
} from "../tool/chatTools"
import {
	toNewTopicChatTools,
	toProposeNewTopicTool,
	toSuggestTopicSourcesTool,
	toTopicDraftOnDefaultTeam,
} from "../tool/newTopicChatTools"
import { loadTopicDraft } from "../topic/topicDrafts"
import { resolveChatAttachments } from "./chatAttachmentParts"
import type { ChatPage } from "./chatPages"
import { answerChatProposal, toStandingChatProposal } from "./chatProposals"
import { type ChatTurnAuthorization, rejectChatTurn } from "./chatTurnAuthorization"
import { type LoadedChatReply, streamChatTurn } from "./chatTurnStream"
import { saveLinkPreviews } from "./linkPreviews"

// the status a chat turn responds with for a file it could not read: a file too large to read in time takes the 413
// the body limit returns for an oversized file, a file that waited behind other files a 503 the browser may send
// again, and a file that cannot be parsed a 422
const ATTACHMENT_REJECTION_STATUSES = {
	attachmentTooLarge: 413,
	attachmentBusy: 503,
	attachmentUnreadable: 422,
} as const

// how long the browser waits before sending a file again that waited behind other files, in seconds
const BUSY_ATTACHMENT_RETRY_AFTER_SECONDS = 30

// an allowed chat turn to answer: its page, the gate's decision, and the question with its attachments
export type AnswerChatTurnOptions = {
	page: ChatPage
	authorization: ChatTurnAuthorization & { status: "allowed" }
	// a topic chat turn may name the podcast episode chapter it was asked from
	chatTurnPayload: TopicChatTurnPayload
}

/**
 * Streams an allowed private turn. Platform turns reserve the user's maximum up front.
 * Customer turns reserve each model dispatch against the inspection owner's allowance.
 */
export async function answerChatTurn(
	requestContext: Context,
	{ page: chatPage, authorization: chatAuthorization, chatTurnPayload }: AnswerChatTurnOptions,
): Promise<Response> {
	// load what the question was asked from, if it names a podcast episode chapter or a Topic Post. one that is not on
	// this topic rejects the chat turn before any model call
	const {
		question: chatQuestion,
		history: chatHistory,
		attachments: chatAttachments,
		isSpoken: isSpokenChatTurn,
	} = chatTurnPayload
	const chatTurnSubject = await loadChatTurnSubject({
		page: chatPage,
		chatTurnPayload,
		userId: chatAuthorization.userId,
	})
	if (!chatTurnSubject) {
		return requestContext.json({ error: "not found" }, 404)
	}
	const { podcastEpisodeChapter, topicPost } = chatTurnSubject

	// read each attached file into its text, and reject the chat turn with why if a file cannot be read
	const resolvedChatAttachments = await resolveChatAttachments(chatAttachments, chatAuthorization.userId)
	if (typeof resolvedChatAttachments === "string") {
		return toAttachmentRejectionResponse(requestContext, resolvedChatAttachments)
	}

	// load the topic draft that the new-topic chat's tools read and write
	const { userId } = chatAuthorization
	const topicDraft = chatPage.newTopic
		? await loadNewTopicChatDraft({
				userId,
				browserTopicDraft: chatTurnPayload.topicDraft,
				leaderTeams: chatAuthorization.leaderTeams,
			})
		: undefined

	// reserve platform turns against the poster's budget. customer calls reserve per attempt at dispatch
	const chatMessageChars = toChatTurnMessageChars({
		question: chatQuestion,
		history: chatHistory,
		chatAttachments: resolvedChatAttachments.chatAttachments,
	})
	const customerChat = await loadCustomerChat(
		chatPage.topicId && chatAuthorization.inspectionOwnerId && chatAuthorization.inspectionKind
			? {
					id: chatPage.topicId,
					ownerId: chatAuthorization.inspectionOwnerId,
					inspectionKind: chatAuthorization.inspectionKind,
				}
			: null,
	)
	const securityChatPrices = customerChat ? null : await readSecurityChatPrices(chatAuthorization.inspectionKind)
	// limit recall to ordinary Topic chat
	const shouldReadTopicMemories =
		!!chatPage.topicId &&
		!chatPage.teamId &&
		!podcastEpisodeChapter &&
		!topicPost &&
		!chatAuthorization.inspectionKind &&
		!customerChat
	// price agreement only when an editor can reconstruct the last preview
	const canCheckAgreement = canAnswerTopicEdit({
		page: chatPage,
		canEditTopic: chatAuthorization.canEditTopic,
		history: chatHistory,
	})
	const chatTurnHoldDollars = maxChatTurnDollars({
		writer: chatWritingTask({ ...chatPage, topicPost, podcastEpisodeChapter }, chatAuthorization.inspectionKind),
		canCheckAgreement,
		shouldReadTopicMemories,
		messageChars: chatMessageChars,
		isPodcastReply: podcastEpisodeChapter !== undefined,
		securityChatPrices,
	})
	const chatTurnReservation = customerChat
		? null
		: await reserveUserSpend({ userId, kind: "chatTurn", maxDollars: chatTurnHoldDollars })
	if (chatTurnReservation === "rejected") {
		return rejectChatTurn(requestContext, { authorization: { status: "budget", userId }, page: chatPage })
	}

	// end metered work a minute before its sixteen-minute reservation expires
	const { chatTurnController, chatTurnSignal } = toChatTurnDeadline(
		shouldReadTopicMemories,
		requestContext.req.raw.signal,
	)

	// release the reservation if the key cannot be loaded. once the response streams, the stream releases it
	const releaseOnFailure = toReleaseOnFailure(chatTurnReservation)

	// only a platform turn provisions a user key
	const litellmApiKey = customerChat ? "" : await loadOrProvisionUserLiteLLMKey(userId).catch(releaseOnFailure)

	// what the tools and the server record, and the request's analytics properties
	const chatToolCalls = toEmptyChatTurnToolCalls()
	const analyticsProperties = toAnalyticsProperties(requestContext)

	// whether the user is an editor on this page's topic, which both the proposals and the preview tools follow
	const isTopicEditor = chatPage.topicId !== undefined && chatAuthorization.canEditTopic

	// take the proposal this message answers and apply it if the message agrees, then start the reply from the page's own
	// material. both run once the response's headers are sent, so a slow retrieval shows as a slow first word.
	// only the new-topic chat and a topic the user may edit hold proposals, and a question asked from the podcast player
	// or from a Topic Post's page answers none
	const isChatToolTurn = !customerChat && !podcastEpisodeChapter && !topicPost
	const isProposalPage = isChatToolTurn && (chatPage.newTopic || isTopicEditor)
	const chatSetupUsage = { agreementTokens: 0, embeddingTokens: 0 }
	const loadChatReply = async (): Promise<LoadedChatReply | null> => {
		const chatProposalResult = isProposalPage
			? await answerChatProposal({
					userId,
					page: chatPage,
					question: chatQuestion,
					history: chatHistory,
					topicDraft,
					toolCalls: chatToolCalls,
					analyticsProperties,
					litellmApiKey,
					deviceTimeZone: chatTurnPayload.scheduledTimeZone,
					chatTurnSignal,
					onAgreementUsage: (agreementTokens) => {
						chatSetupUsage.agreementTokens = agreementTokens
					},
				})
			: undefined

		// record setup usage even when no model stream follows
		chatSetupUsage.agreementTokens = chatProposalResult?.agreementTokens ?? chatSetupUsage.agreementTokens
		chatTurnSignal?.throwIfAborted()
		// stream the reply from one topic, the team's held topics, or the topic draft. a podcast player question takes no
		// tools and ranks findings against its chapter title and its words, and a question asked from a Topic Post's page
		// takes no topic tool
		const chatReply = await streamChatReply({
			chatTurnSignal,
			onQuestionEmbeddingUsage: (questionEmbeddingTokens) => {
				chatSetupUsage.embeddingTokens += questionEmbeddingTokens
			},
			shouldReadTopicMemories,
			customerChat,
			...(!isChatToolTurn
				? {}
				: toChatTurnTools({
						userId,
						page: chatPage,
						isTopicEditor,
						toolCalls: chatToolCalls,
						analyticsProperties,
						topicDraft,
						leaderTeams: chatAuthorization.leaderTeams,
					})),
			podcastEpisodeChapter,
			topicPost,
			retrievalQuestion: podcastEpisodeChapter ? `${podcastEpisodeChapter.chapterTitle}\n${chatQuestion}` : undefined,
			topicId: chatPage.topicId,
			teamId: chatPage.teamId,
			newTopic: chatPage.newTopic,
			topicDraft,
			topicsRemaining: toPromptTopicsRemaining(chatAuthorization.topicsRemaining),
			leaderTeams: chatAuthorization.leaderTeams,
			question: chatQuestion,
			history: chatHistory,
			chatAttachments: resolvedChatAttachments.chatAttachments,
			userId,
			isTopicOwner: chatAuthorization.isTopicOwner,
			isSpoken: isSpokenChatTurn,
			litellmApiKey,
			serverToolCalls: chatProposalResult?.serverToolCalls,
			proposalOutcome: chatProposalResult?.proposalOutcome,
		})
		if (!chatReply) {
			return null
		}

		// fetch the question's first link preview card in the background, never delaying the reply
		if (chatAuthorization.isPersisted) {
			void saveLinkPreviews(chatQuestion).catch((chatPreviewError) =>
				console.error("chat link preview failed", chatPreviewError),
			)
		}
		return { chatReply, agreementTokens: chatSetupUsage.agreementTokens }
	}

	// stream the reply to the user. the stored question names its attachments, and a withheld image is never stored
	return streamChatTurn(requestContext, {
		loadedChatReply: loadChatReply(),
		chatTurnController,
		chatTurnSignal,
		setupUsage: shouldReadTopicMemories ? chatSetupUsage : undefined,
		customerChat,
		userId,
		page: chatPage,
		question: withAttachmentNote(chatQuestion, chatAttachments),
		attachments: resolvedChatAttachments.storableAttachments,
		isPersisted: chatAuthorization.isPersisted,
		isSpoken: isSpokenChatTurn,
		podcastEpisodeChapter,
		topicPostId: topicPost?.topicPostId,
		isTopicOwner: chatAuthorization.isTopicOwner,
		toolCalls: chatToolCalls,
		analyticsProperties,
		litellmApiKey,
		topicDraft,
		reservation: chatTurnReservation,
		inspectionKind: chatAuthorization.inspectionKind,
		// the turns before this one that the suggested reply reads
		recentChatTurns: chatHistory
			.slice(-2)
			.map((chatTurn) => ({ question: chatTurn.question, answer: chatTurn.answer })),
	})
}

// bind the platform Topic reservation to disconnects and leave a minute to settle spend
function toChatTurnDeadline(
	shouldReadTopicMemories: boolean,
	chatRequestSignal: AbortSignal,
): { chatTurnController?: AbortController; chatTurnSignal?: AbortSignal } {
	if (!shouldReadTopicMemories) {
		return {}
	}
	const chatTurnController = new AbortController()
	const chatTurnSignal = AbortSignal.any([
		chatTurnController.signal,
		chatRequestSignal,
		AbortSignal.timeout(15 * 60_000),
	])
	return { chatTurnController, chatTurnSignal }
}

// what a topic chat turn was asked from: the podcast episode chapter that was playing, or the Topic Post whose page
// it was asked from. neither for a question asked from the chat
type ChatTurnSubject = { podcastEpisodeChapter?: PodcastEpisodeChapterContext; topicPost?: TopicPostChatContext }

// check the same last preview that agreement would read
function canAnswerTopicEdit({
	page: chatPage,
	canEditTopic,
	history: chatHistory,
}: {
	page: ChatPage
	canEditTopic: boolean
	history: TopicChatTurnPayload["history"]
}): boolean {
	return (
		!!chatPage.topicId &&
		canEditTopic &&
		!!toStandingChatProposal({ page: chatPage, chatToolCalls: chatHistory.at(-1)?.toolCalls ?? [] })
	)
}

// the page, the chat turn, and who asks
type LoadChatTurnSubjectOptions = { page: ChatPage; chatTurnPayload: TopicChatTurnPayload; userId: string }

// load what a chat turn was asked from. null for a chapter off the topic's published podcast episode, and for a Topic
// Post that is a draft, gone, or on another topic
async function loadChatTurnSubject({
	page,
	chatTurnPayload,
	userId,
}: LoadChatTurnSubjectOptions): Promise<ChatTurnSubject | null> {
	// only a topic's chat names either
	const { topicId } = page
	if (topicId === undefined) {
		return {}
	}

	// the chapter that was playing
	if (chatTurnPayload.podcastEpisodeChapter) {
		const podcastEpisodeChapter = await loadPodcastEpisodeChapterContext({
			topicId,
			...chatTurnPayload.podcastEpisodeChapter,
		})
		return podcastEpisodeChapter && { podcastEpisodeChapter }
	}

	// the post whose page the question came from
	if (chatTurnPayload.topicPostId) {
		const topicPost = await loadTopicPostChatContext({ topicId, topicPostId: chatTurnPayload.topicPostId, userId })
		return topicPost && { topicPost }
	}
	return {}
}

/**
 * Returns the response to a chat turn with a file it could not read, naming the rejection, with a retry time for a
 * busy one.
 */
export function toAttachmentRejectionResponse(context: Context, rejection: ChatAttachmentRejection): Response {
	const retryHeaders =
		rejection === "attachmentBusy" ? { "Retry-After": String(BUSY_ATTACHMENT_RETRY_AFTER_SECONDS) } : undefined
	return context.json(
		{ error: CHAT_ATTACHMENT_ERRORS[rejection] },
		ATTACHMENT_REJECTION_STATUSES[rejection],
		retryHeaders,
	)
}

// load the topic draft that a new-topic chat turn starts from: the stored draft over the browser's copy, with the
// browser's team if it names one the user leads, or else on the default team if it is public or invite
async function loadNewTopicChatDraft({
	userId,
	browserTopicDraft,
	leaderTeams = [],
}: {
	userId: string
	browserTopicDraft?: TopicDraft
	leaderTeams?: TopicDraftTeam[]
}): Promise<TopicDraft> {
	// the saved draft, and the team the browser names if the user leads it
	const storedTopicDraft = await loadTopicDraft(userId)
	const browserLeaderTeam = toLeaderTeam(browserTopicDraft?.team, leaderTeams)
	const topicDraft = storedTopicDraft
		? { ...storedTopicDraft, team: browserLeaderTeam ?? storedTopicDraft.team }
		: { ...(browserTopicDraft ?? EMPTY_TOPIC_DRAFT), team: browserLeaderTeam }
	return toTopicDraftOnDefaultTeam(topicDraft, leaderTeams[0] ?? null)
}

/**
 * Returns the led team a draft names, with its saved name, or null for a team the user does not lead. The name the
 * browser sends is never read.
 */
export function toLeaderTeam(
	team: TopicDraftTeam | null | undefined,
	leaderTeams: TopicDraftTeam[],
): TopicDraftTeam | null {
	return leaderTeams.find((leaderTeam) => leaderTeam.teamId === team?.teamId) ?? null
}

// the tools that a chat turn offers, in the fields that the reply reads them from
type ChatTurnTools = Pick<
	ChatTurnInput,
	| "tools"
	| "openNewTopicChatTool"
	| "proposeTopicEditTool"
	| "cancelTopicEditTool"
	| "suggestSourcesTool"
	| "proposeNewTopicTool"
>

// what one chat turn's tools are bound to
type ToChatTurnToolsOptions = {
	userId: string
	page: ChatPage
	isTopicEditor: boolean
	toolCalls: ChatTurnToolCalls
	analyticsProperties: AnalyticsProperties
	topicDraft?: TopicDraft
	// the teams the user leads, the default team first
	leaderTeams?: TopicDraftTeam[]
}

// pick a chat turn's tools: the draft tools for the new-topic chat, the preview tools for an editor on a topic,
// and the tool that opens the new-topic chat everywhere else
function toChatTurnTools({
	userId,
	page,
	isTopicEditor,
	toolCalls,
	analyticsProperties,
	topicDraft,
	leaderTeams = [],
}: ToChatTurnToolsOptions): ChatTurnTools {
	if (page.newTopic) {
		// copy the empty topic draft. the tools write into this object, and EMPTY_TOPIC_DRAFT is frozen
		const chatTurnTopicDraft = topicDraft ?? { ...EMPTY_TOPIC_DRAFT }
		const newTopicToolBinding = {
			userId,
			toolCalls,
			topicDraft: chatTurnTopicDraft,
			defaultTeam: leaderTeams[0] ?? null,
			analyticsProperties,
		}
		return {
			tools: toNewTopicChatTools(newTopicToolBinding),
			suggestSourcesTool: toSuggestTopicSourcesTool(newTopicToolBinding),
			proposeNewTopicTool: toProposeNewTopicTool(),
		}
	}

	// offer the tool that opens the new-topic chat on every other page
	const openNewTopicChatTool = toOpenNewTopicChatTool({ toolCalls })
	if (!isTopicEditor) {
		return { openNewTopicChatTool }
	}
	// add the tools that show a proposed change on the topic's card and take it back off for an editor on a topic
	return { openNewTopicChatTool, ...toTopicEditPreviewTools({ toolCalls }) }
}

// how many more topics the plan allows, as the prompt states it. an admin's unlimited marker becomes no limit at all
function toPromptTopicsRemaining(remainingTopics: number | undefined): number | undefined {
	return remainingTopics === undefined || remainingTopics >= ADMIN_QUOTA ? undefined : remainingTopics
}
