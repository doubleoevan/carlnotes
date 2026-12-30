// the chat's proposals: the change carl previewed in a chat turn, recorded with that chat turn, taken back at the
// user's next message on that page, and applied by the server only if that message agrees to it. a private chat
// records a keyed digest
import { CANCEL_TOPIC_EDIT_TOOL, PROPOSE_NEW_TOPIC_TOOL, toStandingTopicEditCall } from "@carlnotes/contracts/chatTurns"
import type { ChatToolCall, ChatTurnPayload } from "@carlnotes/contracts/payloads"
import { toFrequencyLabel } from "@carlnotes/contracts/scheduleLabels"
import {
	type ProposeTopicEditPayload,
	proposeTopicEditPayload,
	type TopicDraft,
	topicDraftPayload,
} from "@carlnotes/contracts/topicPayloads"
import { db } from "@carlnotes/db"
import { chatProposals } from "@carlnotes/db/schema/chat"
import { checkAgreement } from "@carlnotes/pipeline/chat/agreement"
import { isTopicMemoryHistoryQuestion } from "@carlnotes/pipeline/chat/topicMemoryHistory"
import { isSameSignature, toAuthSecretSignature } from "@carlnotes/server/hmac"
import { and, eq, isNull, type SQL } from "drizzle-orm"
import { toCanonicalJson } from "../canonicalJson"
import type { AnalyticsProperties } from "../currentUser"
import { type ChatTurnToolCalls, TOPIC_EDIT_CANCELLED_TEXT } from "../tool/chatTools"
import { createTopicInChat, toTopicDraftSummary } from "../tool/newTopicChatTools"
import { applyTopicEdit } from "../tool/topicEditSaves"
import type { ChatPage } from "./chatPages"

// what carl previewed: an edit to the page's topic, or the topic draft that the new-topic chat would create
export type ChatProposal =
	| { kind: "topicEdit"; topicEdit: ProposeTopicEditPayload }
	| { kind: "newTopic"; topicDraft: TopicDraft }

// what carl reads about the proposal this message answered, one line for each way it can end
export const PROPOSAL_OUTCOMES = {
	agreed:
		"The reader agreed, and the app applied your preview. Each save is in this turn's tool calls. Tell the reader what was saved. Nothing is left to preview or cancel.",
	declined: "The reader turned your last preview down, so nothing was saved and the preview is off the card.",
	unclear:
		"The reader's message did not clearly agree to your last preview, so nothing was saved and the preview lapsed. If the change still stands, ask plainly and preview it again.",
	unconfirmed:
		"Your last preview could not be confirmed against the one the app recorded, so nothing was saved. If the change still stands, preview it again and ask.",
} as const

// what the server did with the proposal a message answered: the calls it made, the line carl reads, and the tokens
// the agreement check spent. a result with no outcome means no proposal was waiting
export type ChatProposalResult = { serverToolCalls: ChatToolCall[]; proposalOutcome?: string; agreementTokens: number }

// the result if no proposal was waiting: no calls, no outcome, and no agreement tokens
export const NO_PROPOSAL_RESULT: ChatProposalResult = { serverToolCalls: [], agreementTokens: 0 }

/**
 * Takes an unconfirmed proposal's preview off the card and returns the unconfirmed result.
 */
export function cancelUnconfirmedProposal(toolCalls: ChatTurnToolCalls, page: ChatPage): ChatProposalResult {
	cancelProposalPreview(toolCalls, page)
	return { serverToolCalls: [], proposalOutcome: PROPOSAL_OUTCOMES.unconfirmed, agreementTokens: 0 }
}

// take a topic edit's preview off the card. the new-topic chat's draft card has no preview to take off
function cancelProposalPreview(toolCalls: ChatTurnToolCalls, page: ChatPage): void {
	toolCalls.isTopicEditCancelled = !page.newTopic
}

// the unique key a proposal row is upserted on: the user, the topic, and the team
export const CHAT_PROPOSAL_PAGE_TARGET = [chatProposals.userId, chatProposals.topicId, chatProposals.teamId]

// the user, topic, and team a proposal row is stored under. a null topic or team matches only a null column
type ChatProposalPageKey = { userId: string; topicId: string | null; teamId: string | null }

/**
 * Returns the filter for the one proposal row stored under a page key.
 */
export function toChatProposalPageFilter({ userId, topicId, teamId }: ChatProposalPageKey): SQL | undefined {
	return and(
		eq(chatProposals.userId, userId),
		topicId === null ? isNull(chatProposals.topicId) : eq(chatProposals.topicId, topicId),
		teamId === null ? isNull(chatProposals.teamId) : eq(chatProposals.teamId, teamId),
	)
}

// the user and the page a proposal belongs to
type ChatProposalRef = { userId: string; page: ChatPage }

// the turn whose standing proposal is recorded: its row, its tool calls, and the draft it left in the new-topic chat
type RecordChatProposalOptions = ChatProposalRef & {
	chatTurnId: string
	chatToolCalls: ChatToolCall[]
	topicDraft?: TopicDraft
}

/**
 * Records the proposal a finished turn leaves standing as a keyed digest, one per user per page. A turn that leaves
 * none records nothing, so the row taken at the start of the turn stays gone.
 */
export async function recordChatProposal({
	userId,
	page,
	chatTurnId,
	chatToolCalls,
	topicDraft,
}: RecordChatProposalOptions): Promise<void> {
	// find the proposal the turn leaves standing, and record nothing if none stands
	const chatProposal = toStandingChatProposal({ page, chatToolCalls, topicDraft })
	if (!chatProposal) {
		return
	}

	// one row per user per page, replaced by the newest proposal
	const digest = toChatProposalDigest({ userId, page }, chatProposal)
	await db
		.insert(chatProposals)
		.values({ userId, topicId: page.topicId ?? null, chatTurnId, digest })
		.onConflictDoUpdate({
			target: CHAT_PROPOSAL_PAGE_TARGET,
			set: { chatTurnId, digest, createdAt: new Date() },
		})
}

// the turn whose message may answer a proposal, and what the save and create paths take
type AnswerChatProposalOptions = ChatProposalRef & {
	chatTurnSignal?: AbortSignal
	onAgreementUsage?: (agreementTokens: number) => void
	question: string
	history: ChatTurnPayload["history"]
	topicDraft?: TopicDraft
	toolCalls: ChatTurnToolCalls
	analyticsProperties: AnalyticsProperties
	litellmApiKey?: string
	// the time zone of the device that agreed, which a new Topic's schedule or a changed schedule reads in
	deviceTimeZone?: string
}

/**
 * Takes the proposal waiting on this page, so only the next message can answer it, and applies it if the message
 * agrees. The proposal is rebuilt from the history in a topic chat and from the stored draft in the new-topic chat,
 * and nothing applies unless it matches the recorded digest. Only the user's own words reach the agreement check.
 */
export async function answerChatProposal(
	answerChatProposalOptions: AnswerChatProposalOptions,
): Promise<ChatProposalResult> {
	// take the waiting proposal, and stop if none was waiting
	const {
		userId,
		page: chatPage,
		question: proposalReply,
		history: chatHistory,
		topicDraft,
		toolCalls: chatToolCalls,
		litellmApiKey,
	} = answerChatProposalOptions
	const recordedProposalDigest = await takeChatProposalDigest({ userId, page: chatPage })
	if (!recordedProposalDigest) {
		return NO_PROPOSAL_RESULT
	}

	// rebuild the proposal from what the browser sent, and apply nothing unless it matches what was recorded
	const chatProposal = chatPage.newTopic
		? toNewTopicChatProposal(topicDraft)
		: toStandingChatProposal({ page: chatPage, chatToolCalls: chatHistory.at(-1)?.toolCalls ?? [] })
	const rebuiltProposalDigest = chatProposal ? toChatProposalDigest({ userId, page: chatPage }, chatProposal) : ""
	// reject a missing or altered preview before checking consent
	if (
		!chatProposal ||
		!isSameSignature({ expectedSignature: recordedProposalDigest, signature: rebuiltProposalDigest })
	) {
		return cancelUnconfirmedProposal(chatToolCalls, chatPage)
	}

	// read only the user's words against the proposal, then act on the decision
	return resolveChatProposal({
		chatTurnSignal: answerChatProposalOptions.chatTurnSignal,
		onAgreementUsage: answerChatProposalOptions.onAgreementUsage,
		page: chatPage,
		chatProposal,
		question: proposalReply,
		toolCalls: chatToolCalls,
		litellmApiKey,
		applyProposal: (agreedChatProposal) => applyChatProposal(answerChatProposalOptions, agreedChatProposal),
	})
}

// a matched proposal, the message that answers it, the turn's tool call record, the key the check bills, and how an
// agreed proposal is applied
export type ResolveChatProposalOptions = {
	chatTurnSignal?: AbortSignal
	onAgreementUsage?: (agreementTokens: number) => void
	page: ChatPage
	chatProposal: ChatProposal
	question: string
	toolCalls: ChatTurnToolCalls
	litellmApiKey?: string
	applyProposal: (chatProposal: ChatProposal) => Promise<ChatToolCall[]>
}

// send a direct or polite request to the agreement check only for the pending change
function namesPendingEdit(proposalReplyWords: string, chatProposal: ChatProposal): boolean {
	const editRequestMatch =
		/^(?:(?:can|could|would) you |(?:yes|ok|okay|sure)[,.!]?\s+)?(?:please )?(?:(?:apply|save|confirm) (?:it|that|this|(?:the|this|that) ([a-z0-9 ,]+))|(?:add|enable|turn on) (web search))[.!?]?$/i.exec(
			proposalReplyWords.trim(),
		)
	if (!editRequestMatch || chatProposal.kind !== "topicEdit") {
		return false
	}
	// accept references to the full preview without guessing at a particular field
	const requestedEdit = (editRequestMatch[1] ?? editRequestMatch[2])?.toLowerCase()
	if (!requestedEdit || /^(?:change|edit|update|changes|settings)$/.test(requestedEdit)) {
		return true
	}
	// match field names and the displayed frequency against the actual preview
	const proposedEditFields = Object.entries(chatProposal.topicEdit)
		.filter(([editFieldName, editFieldValue]) => {
			if (editFieldName === "addSources" || editFieldName === "removeSourceIds") {
				return Array.isArray(editFieldValue) && editFieldValue.length > 0
			}
			return editFieldValue !== undefined
		})
		.map(([editFieldName]) => editFieldName)
	// require a one-to-one match, including when a reader names several fields
	const requestedEditFields = requestedEdit
		.split(/, (?:and )?| and /)
		.map((editFieldLabel) => editFieldLabel.replace(/^the /, ""))
	if (requestedEditFields.length !== proposedEditFields.length) {
		return false
	}
	// match the reader's labels against the proposed values
	const { frequency: proposedFrequency, addSources: proposedSources } = chatProposal.topicEdit
	return proposedEditFields.every((proposedEditField) => {
		// keep agreement to web search from approving any other Source
		if (proposedEditField === "addSources") {
			return (
				proposedSources?.length === 1 &&
				proposedSources[0]?.sourceOption === "webSearch" &&
				requestedEditFields.includes("web search")
			)
		}
		// match both the saved value and the label shown in the preview
		if (proposedEditField === "frequency" && proposedFrequency) {
			return [
				"frequency",
				"schedule",
				`${proposedFrequency} schedule`,
				`${toFrequencyLabel(proposedFrequency).toLowerCase()} schedule`,
			].some((scheduleLabel) => requestedEditFields.includes(scheduleLabel))
		}
		return requestedEditFields.includes(
			proposedEditField.replace(/[A-Z]/g, (capitalLetter) => ` ${capitalLetter.toLowerCase()}`),
		)
	})
}

/**
 * Runs the agreement check over the user's words alone, then applies an agreed proposal, cancels a declined one, or
 * lets an unclear one lapse, returning the calls made and the line carl reads.
 */
export async function resolveChatProposal({
	chatTurnSignal,
	onAgreementUsage,
	page: chatPage,
	chatProposal,
	question: proposalReply,
	toolCalls: chatToolCalls,
	litellmApiKey,
	applyProposal: applyAgreedProposal,
}: ResolveChatProposalOptions): Promise<ChatProposalResult> {
	// never interpret an information request as consent, even after an opening yes
	const proposalReplyWords = proposalReply
		.trim()
		.replace(/\bas before[.!\s]*$/i, "")
		.replace(/(?:,?\s+(?:please|right now|now|for me|for us)){1,3}(?=[.!?]?$)/i, "")
	// resolve explicit refusals locally, including ones that name a setting
	const hasDeclinedEdit =
		chatProposal.kind === "topicEdit" &&
		/^(?:no[, ]+)?(?:please )?(?:do not|don['’]t|never) (?:apply|save|confirm)\b/i.test(proposalReplyWords)
	// keep a request to read or compare records out of the agreement check
	const isEditRequest = namesPendingEdit(proposalReplyWords, chatProposal)
	if (
		chatProposal.kind === "topicEdit" &&
		!hasDeclinedEdit &&
		!isEditRequest &&
		(isTopicMemoryHistoryQuestion(proposalReplyWords) ||
			/[?？]|\b(search|look up|find|show|tell|check|compare|trace|recall|remember|what|where|when|why|how|who|which|before|did we|can you|could you|would you|do we|(?:apply|save|confirm) (?:the|this|that))\b/i.test(
				proposalReplyWords,
			))
	) {
		cancelProposalPreview(chatToolCalls, chatPage)
		return { serverToolCalls: [], proposalOutcome: PROPOSAL_OUTCOMES.unclear, agreementTokens: 0 }
	}
	const { decision: agreementDecision, totalTokens: agreementTokens } = hasDeclinedEdit
		? { decision: "decline", totalTokens: 0 }
		: await checkAgreement({
				userWords: proposalReply,
				chatTurnSignal,
				proposal: toChatProposalText(chatProposal),
				litellmApiKey,
			})

	// settle the agreement receipt even if the subsequent save fails
	onAgreementUsage?.(agreementTokens)
	chatTurnSignal?.throwIfAborted()
	// apply an agreed proposal through the same paths a save tool takes
	if (agreementDecision === "agree") {
		const serverToolCalls = await applyAgreedProposal(chatProposal)
		return { serverToolCalls, proposalOutcome: PROPOSAL_OUTCOMES.agreed, agreementTokens }
	}

	// a decline or an unclear message takes the preview off the card. carl previewing again in this turn puts it back
	cancelProposalPreview(chatToolCalls, chatPage)

	// a decline records the cancel that cancelTopicEdit makes
	if (agreementDecision === "decline") {
		const serverToolCalls = chatPage.newTopic
			? []
			: [{ toolName: CANCEL_TOPIC_EDIT_TOOL, input: {}, output: TOPIC_EDIT_CANCELLED_TEXT }]
		return { serverToolCalls, proposalOutcome: PROPOSAL_OUTCOMES.declined, agreementTokens }
	}

	// an unclear message lets the preview lapse
	return { serverToolCalls: [], proposalOutcome: PROPOSAL_OUTCOMES.unclear, agreementTokens }
}

/**
 * Returns the proposal a set of tool calls leaves standing: the last preview of a topic edit that no save or cancel closed,
 * or, in the new-topic chat, the draft once proposeNewTopic was called. Null if nothing stands.
 */
export function toStandingChatProposal({
	page,
	chatToolCalls,
	topicDraft,
}: {
	page: ChatPage
	chatToolCalls: ChatToolCall[]
	topicDraft?: TopicDraft
}): ChatProposal | null {
	// the new-topic chat proposes the draft the turn left
	if (page.newTopic) {
		const isNewTopicProposed = chatToolCalls.some((chatToolCall) => chatToolCall.toolName === PROPOSE_NEW_TOPIC_TOOL)
		return isNewTopicProposed ? toNewTopicChatProposal(topicDraft) : null
	}

	// a topic chat proposes the last preview still standing, read by its own schema
	const standingTopicEditCall = toStandingTopicEditCall(chatToolCalls)
	const topicEditResult = proposeTopicEditPayload.safeParse(standingTopicEditCall?.input)
	return standingTopicEditCall && topicEditResult.success
		? { kind: "topicEdit", topicEdit: topicEditResult.data }
		: null
}

/**
 * Returns the keyed digest of a proposal for one user and page, over its canonical json, so the same proposal always matches
 * and no browser can make one the server did not record.
 */
export function toChatProposalDigest({ userId, page }: ChatProposalRef, chatProposal: ChatProposal): string {
	return toAuthSecretSignature({
		value: toCanonicalJson({ userId, topicId: page.topicId ?? null, chatProposal }),
		purpose: "chat proposals",
		encoding: "base64url",
	})
}

/**
 * Returns a proposal as labeled lines, for the agreement check to read what the user's message answers.
 */
function toChatProposalText(chatProposal: ChatProposal): string {
	// the new-topic chat's draft reads the way carl reads it back
	if (chatProposal.kind === "newTopic") {
		return `Create a new topic from this draft: ${toTopicDraftSummary(chatProposal.topicDraft)}`
	}

	// one line per field, with a source to add or remove on its own line
	const { addSources = [], removeSourceIds = [], ...topicFields } = chatProposal.topicEdit
	return [
		"Change the topic as follows.",
		...Object.entries(topicFields)
			.filter(([, editFieldValue]) => editFieldValue !== undefined)
			.map(
				([editFieldName, editFieldValue]) =>
					`${editFieldName}: ${Array.isArray(editFieldValue) ? editFieldValue.join(", ") : String(editFieldValue)}`,
			),
		...addSources.map((topicSource) => `add source: ${topicSource.sourceOption} ${topicSource.value}`.trim()),
		...removeSourceIds.map((topicSourceId) => `remove source: ${topicSourceId}`),
	].join("\n")
}

// take this page's waiting proposal and delete it, returning its digest, or null if none was waiting
async function takeChatProposalDigest({ userId, page }: ChatProposalRef): Promise<string | null> {
	const [takenChatProposal] = await db
		.delete(chatProposals)
		.where(toChatProposalPageFilter({ userId, topicId: page.topicId ?? null, teamId: null }))
		.returning({ digest: chatProposals.digest })
	return takenChatProposal?.digest ?? null
}

// the new-topic proposal for a draft read by its own schema, or null for a draft that is not there
function toNewTopicChatProposal(topicDraft?: TopicDraft): ChatProposal | null {
	const topicDraftResult = topicDraftPayload.safeParse(topicDraft)
	return topicDraftResult.success ? { kind: "newTopic", topicDraft: topicDraftResult.data } : null
}

// apply an agreed proposal, and return each save as a call of the tool it went through
async function applyChatProposal(
	{ userId, page, toolCalls, analyticsProperties, deviceTimeZone }: AnswerChatProposalOptions,
	chatProposal: ChatProposal,
): Promise<ChatToolCall[]> {
	// the new-topic chat creates the topic from the agreed draft
	if (chatProposal.kind === "newTopic") {
		const createTopicText = await createTopicInChat({
			userId,
			toolCalls,
			topicDraft: {
				...chatProposal.topicDraft,
				scheduledTimeZone: chatProposal.topicDraft.scheduledTimeZone ?? deviceTimeZone,
			},
			analyticsProperties,
		})
		return [{ toolName: "createTopic", input: {}, output: createTopicText }]
	}

	// apply the topic edit's saves
	return applyTopicEdit(
		{ userId, topicId: page.topicId ?? "", origin: "chat", toolCalls, analyticsProperties, deviceTimeZone },
		chatProposal.topicEdit,
	)
}
