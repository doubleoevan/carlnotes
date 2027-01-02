// the read side of topic chat

import { CHAT_ATTACHMENT_KEEP_LIMIT } from "@carlnotes/contracts/chat"
import type { InspectionKind, TopicKind } from "@carlnotes/contracts/enums"
import { toSourceSummary } from "@carlnotes/contracts/sources"
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import { MAX_ATTACHMENT_CONTEXT_CHARS } from "@carlnotes/contracts/topics"
import { db } from "@carlnotes/db"
import { isReadySharedSource, toActivatedScanFilter } from "@carlnotes/db/contentFilters"
import { topicScheduleColumns } from "@carlnotes/db/scheduleChanges"
import { chatAttachments } from "@carlnotes/db/schema/chat"
import { scans } from "@carlnotes/db/schema/scans"
import { attachments, sources, topics } from "@carlnotes/db/schema/topics"
import { and, desc, eq, isNotNull } from "drizzle-orm"
import { embedRetrievalQuery, readDocsBlock } from "./retrieveDocs"
import { type RetrievedFinding, retrieveFindings } from "./retrieveFindings"
import { retrieveInspectionContext } from "./retrieveInspection"
import { type ChatTopicMemories, loadChatTopicMemories } from "./searchTopicMemories"

// how many recent scan summaries a chat turn includes, newest first
export const MAX_SCAN_SUMMARIES = 3

export {
	type RetrievedFinding,
	readResourceText,
	retrieveFindings,
	searchTopicFindings,
	toRankTopicFindingsQuery,
	toRelevanceThenRecencyOrder,
} from "./retrieveFindings"

// the settings a topic is scanned and shown with, so the chat can know and edit them
export type TopicSettings = Pick<
	typeof topics.$inferSelect,
	| "frequency"
	| "scheduledTime"
	| "scheduledDayOfWeek"
	| "scheduledWeekOfMonth"
	| "scheduledTimeZone"
	// who sees it, and how it reads
	| "visibility"
	| "tags"
	| "maxTopicFindings"
>

// everything one chat turn puts in front of the model, assembled from what the topic already holds
export type ChatContext = {
	topicMemories?: ChatTopicMemories
	topicName: string
	topicPrompt: string
	topicSettings: TopicSettings
	findings: RetrievedFinding[]
	// the Topic's kind, and which Inspection an inspection Topic runs. both pick the chat model
	topicKind?: TopicKind
	inspectionKind?: InspectionKind | null
	isCustomerPaid?: boolean
	// An inspection has a report and issues in place of scan findings.
	inspectionBlock?: string
	// the places this topic reads, one display line each
	sources: string[]
	scanSummaries: string[]
	attachmentContext: string
	// this user's own kept chat attachments for this topic. scoped to the chat use
	chatAttachmentContext: string
	// the docs sections close enough to the question to quote, empty for an ordinary topic question
	docsBlock: string
}

// the key that embeds the question, whether the read includes attachments, and whether a chat turn reads the context
type RetrieveChatContextOptions = {
	chatTurnSignal?: AbortSignal
	onQuestionEmbeddingUsage?: (questionEmbeddingTokens: number) => void
	shouldReadTopicMemories?: boolean
	isCustomerPaid?: boolean
	litellmApiKey?: string
	shouldIncludeAttachments?: boolean
	// a read outside a chat turn skips the user's chat attachments and the docs
	isChatTurn?: boolean
}

/**
 * Assembles one chat turn's context from what the topic holds, or null if the topic does not exist.
 */
export async function retrieveChatContext(
	topicId: string,
	chatQuestion: string,
	userId: string,
	isTopicOwner: boolean,
	{
		isCustomerPaid,
		litellmApiKey,
		shouldIncludeAttachments = true,
		isChatTurn = true,
		shouldReadTopicMemories = false,
		chatTurnSignal,
		onQuestionEmbeddingUsage,
	}: RetrieveChatContextOptions = {},
): Promise<ChatContext | null> {
	// a missing topic has nothing to chat about
	const [chatTopic] = await db
		.select({
			name: topics.name,
			prompt: topics.prompt,
			...topicScheduleColumns,
			visibility: topics.visibility,
			tags: topics.tags,
			maxTopicFindings: topics.maxTopicFindings,
			inspectionKind: topics.inspectionKind,
			topicKind: topics.topicKind,
		})
		.from(topics)
		.where(eq(topics.id, topicId))
	if (!chatTopic) {
		return null
	}

	// Rank exact terms without a vector for Inspections and Topic Memories.
	const { name: topicName, prompt: topicPrompt, topicKind, inspectionKind, ...topicSettings } = chatTopic
	const isInspectionChatTopic = isInspectionTopic(chatTopic)
	const isInspectionChat = isInspectionChatTopic && isChatTurn

	// count the tokens of the question's embedding for the recall of Topic Memories
	let embeddingTokens = 0
	const recordQuestionEmbeddingUsage = (questionEmbeddingTokens: number): void => {
		embeddingTokens += questionEmbeddingTokens
		onQuestionEmbeddingUsage?.(questionEmbeddingTokens)
	}
	const shouldLoadTopicMemories = canReadChatTopicMemories(
		{ shouldReadTopicMemories, isChatTurn, isCustomerPaid },
		isInspectionChatTopic,
	)
	const questionVector = isCustomerPaid
		? null
		: await embedTopicQuestion({
				question: chatQuestion,
				inspectionKind,
				isInspectionChat,
				litellmApiKey,
				chatTurnSignal,
				onUsage: shouldLoadTopicMemories ? recordQuestionEmbeddingUsage : onQuestionEmbeddingUsage,
			})

	// stop a cancelled embedding before the fallback can start the context reads
	chatTurnSignal?.throwIfAborted()

	// keep the separate MCP context read in its existing scope
	const [
		inspectionBlock,
		retrievedFindings,
		topicSources,
		scanSummaries,
		attachmentContext,
		chatAttachmentContext,
		docsBlock,
		topicMemoryContext,
	] = await Promise.all([
		isInspectionChat
			? retrieveInspectionContext({
					isCustomerPaid,
					topicId,
					userId,
					inspectionKind: chatTopic.inspectionKind,
					question: chatQuestion,
					questionVector,
					litellmApiKey,
				})
			: undefined,
		isInspectionChatTopic || !questionVector
			? []
			: retrieveFindings([topicId], questionVector, { scanFilter: toActivatedScanFilter(userId) }),
		isInspectionChatTopic ? [] : readSources(topicId),
		isInspectionChatTopic ? [] : readScanSummaries(topicId, userId),
		// read the topic's attachments for its owner and the user's kept chat attachments. a chat room turn reads no attachments
		readTurnAttachments(topicId, isTopicOwner, shouldIncludeAttachments),
		readTurnChatAttachments(userId, topicId, shouldIncludeAttachments, isChatTurn),
		isChatTurn && questionVector ? readDocsBlock(questionVector) : Promise.resolve(""),
		shouldLoadTopicMemories
			? loadChatTopicMemories({
					topicId,
					userId,
					question: chatQuestion,
					questionVector,
					litellmApiKey,
					embeddingTokens,
					chatTurnSignal,
				})
			: undefined,
	])
	// Stop if the user lost repository or Topic access after opening chat.
	if (inspectionBlock === null || topicMemoryContext === null) {
		return null
	}
	return {
		isCustomerPaid,
		topicName,
		topicMemories: topicMemoryContext,
		topicPrompt,
		topicSettings,
		findings: retrievedFindings,
		topicKind,
		inspectionKind,
		inspectionBlock,
		sources: topicSources,
		scanSummaries,
		attachmentContext,
		chatAttachmentContext,
		docsBlock,
	}
}

// read kept material only in its authorized context
async function readTurnAttachments(
	topicId: string,
	isTopicOwner: boolean,
	shouldIncludeAttachments: boolean,
): Promise<string> {
	return isTopicOwner && shouldIncludeAttachments ? readAttachmentContext(topicId) : ""
}
async function readTurnChatAttachments(
	userId: string,
	topicId: string,
	shouldIncludeAttachments: boolean,
	isChatTurn: boolean,
): Promise<string> {
	return shouldIncludeAttachments && isChatTurn ? readChatAttachmentContext(userId, topicId) : ""
}

// keep shared readers and customer-paid calls out of Topic chat retrieval
function canReadChatTopicMemories(
	retrievalOptions: RetrieveChatContextOptions,
	isInspectionChatTopic: boolean,
): boolean {
	return (
		!!retrievalOptions.shouldReadTopicMemories &&
		!!retrievalOptions.isChatTurn &&
		!isInspectionChatTopic &&
		!retrievalOptions.isCustomerPaid
	)
}

// the question, the topic's inspection kind, whether a chat turn reads its inspection, and the key the embedding bills
type EmbedTopicQuestionOptions = {
	chatTurnSignal?: AbortSignal
	onUsage?: (questionEmbeddingTokens: number) => void
	question: string
	inspectionKind: InspectionKind | null
	isInspectionChat: boolean
	litellmApiKey?: string
}

// embed the question for ranking. a Security Topic embeds nothing, so its question and issues stay on Claude Opus and
// its issues rank by exact terms. an inspection chat turn ranks by exact terms too if its embedding fails
async function embedTopicQuestion({
	question: chatQuestion,
	inspectionKind,
	isInspectionChat,
	chatTurnSignal,
	onUsage: onQuestionEmbeddingUsage,
	litellmApiKey,
}: EmbedTopicQuestionOptions): Promise<number[] | null> {
	if (inspectionKind === "security") {
		return null
	}

	// make one attempt for Inspection and metered Topic chat, and preserve retries on other reads
	if (isInspectionChat || onQuestionEmbeddingUsage) {
		return embedRetrievalQuery(chatQuestion, litellmApiKey, {
			maxRetries: 0,
			onUsage: onQuestionEmbeddingUsage,
			abortSignal: chatTurnSignal,
		}).catch(() => null)
	}
	return embedRetrievalQuery(chatQuestion, litellmApiKey, { abortSignal: chatTurnSignal })
}

// the topic's ready sources, summarized the same way the topic page shows them
async function readSources(topicId: string): Promise<string[]> {
	const topicSourceRows = await db
		.select({ id: sources.id, sourceKind: sources.kind, config: sources.config })
		.from(sources)
		.where(and(eq(sources.topicId, topicId), isReadySharedSource))

	// end each line with the source id the removeSource tool takes
	return topicSourceRows.map(
		(topicSourceRow) =>
			`${toTopicSourceLine(topicSourceRow.sourceKind, topicSourceRow.config)} [source ${topicSourceRow.id}]`,
	)
}

/**
 * Returns a source's line for the model. The built-in web search stores nothing worth summarizing, so it names itself.
 */
export function toTopicSourceLine(sourceKind: string, config: Record<string, unknown>): string {
	if (sourceKind === "search") {
		return "web search — Carl searches the live web for this topic"
	}
	const summary = toSourceSummary(sourceKind, config)
	return summary ? `${sourceKind} — ${summary}` : sourceKind
}

// the topic's most recent scan summaries, newest first, skipping scans that didn't write one
async function readScanSummaries(topicId: string, userId: string): Promise<string[]> {
	const summaryRows = await db
		.select({ scanSummary: scans.scanSummary })
		.from(scans)
		.innerJoin(topics, eq(scans.topicId, topics.id))
		.where(and(eq(scans.topicId, topicId), isNotNull(scans.scanSummary), toActivatedScanFilter(userId)))
		.orderBy(desc(scans.startedAt))
		.limit(MAX_SCAN_SUMMARIES)

	// drop the empty summaries so a blank summary adds no noise
	return summaryRows.map((summaryRow) => summaryRow.scanSummary ?? "").filter((summary) => summary.length > 0)
}

// every topic attachment's generated context, merged and scoped to the topic owner
async function readAttachmentContext(topicId: string): Promise<string> {
	const attachmentRows = await db
		.select({ context: attachments.context })
		.from(attachments)
		.where(and(eq(attachments.topicId, topicId), eq(attachments.status, "ready")))

	// merge into one block, skipping attachments whose context came back empty
	return attachmentRows
		.map((attachmentRow) => attachmentRow.context)
		.filter((attachmentContext) => attachmentContext.trim().length > 0)
		.join("\n\n")
}

// Read the newest kept files first, including when concurrent uploads exceeded the keep limit.
async function readChatAttachmentContext(userId: string, topicId: string): Promise<string> {
	const attachmentRows = await db
		.select({ context: chatAttachments.context })
		.from(chatAttachments)
		.where(
			and(
				eq(chatAttachments.userId, userId),
				eq(chatAttachments.topicId, topicId),
				eq(chatAttachments.isKept, true),
				eq(chatAttachments.status, "ready"),
			),
		)

		.orderBy(desc(chatAttachments.createdAt), desc(chatAttachments.id))
		.limit(CHAT_ATTACHMENT_KEEP_LIMIT)

	// Apply the shared budget after decryption so a SQL prefix never cuts a ciphertext.
	return attachmentRows
		.map((attachmentRow) => attachmentRow.context)
		.filter((chatAttachmentContext) => chatAttachmentContext.trim().length > 0)
		.join("\n\n")
		.slice(0, MAX_ATTACHMENT_CONTEXT_CHARS)
}
