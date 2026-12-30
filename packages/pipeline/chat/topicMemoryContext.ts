import { toOneLineText } from "@carlnotes/contracts/text"
import { toUtcDay } from "@carlnotes/contracts/time"
import { fenceUntrusted } from "@carlnotes/models/prompts/write"
import { rankTopicMemories, type TopicMemoryMatch, type TopicMemoryQuery } from "../selectTopicMemories"

// bound complete evidence lines, including their references and nonce fences
const AUTOMATIC_TOPIC_MEMORY_LIMIT = 10
export const TOPIC_MEMORY_SEARCH_LIMIT = 2
const TOPIC_MEMORY_PAGE_SIZE = 5
export const AUTOMATIC_TOPIC_MEMORY_BYTES = 1000
export const TOPIC_MEMORY_SEARCH_BYTES = 1000
export const CHAT_TOPIC_MEMORY_BYTES = AUTOMATIC_TOPIC_MEMORY_BYTES + TOPIC_MEMORY_SEARCH_BYTES
const topicMemoryEncoder = new TextEncoder()

type TopicMemoryPage = {
	text: string
	matchingClaims: TopicMemoryMatch[]
	claims: TopicMemoryMatch[]
	byteCount: number
	hasMore: boolean
	isPartial: boolean
	omittedCount: number
}

type TopicMemoryPageOptions = {
	topicMemoryGroups: TopicMemoryMatch[]
	query: TopicMemoryQuery
	delivered: Map<string, TopicMemoryMatch>
	maxBytes?: number
	isPartial: boolean
	cursor?: string
}

// give each claim only its directly supporting reference
function toTopicMemoryLine(topicMemory: TopicMemoryMatch): string {
	const topicMemoryRevisionLabel = topicMemory.status === "outdated" ? "Earlier record, superseded. " : ""
	const topicMemoryDisputeLabel = topicMemory.isDisputed ? "Disputed. " : ""
	return toOneLineText(
		`${topicMemoryRevisionLabel}${topicMemoryDisputeLabel}${topicMemory.text} | event ${topicMemory.factDate ?? "unknown"} | first ${toUtcDay(topicMemory.firstSeenAt)} | last ${toUtcDay(topicMemory.lastSeenAt)} | ${topicMemory.citation.url}`,
	)
}

// require a visible current record whenever a superseded claim is included
function toTopicMemoryRevisionPair(
	topicMemory: TopicMemoryMatch,
	topicMemoriesById: Map<string, TopicMemoryMatch>,
	deliveredTopicMemories: Map<string, TopicMemoryMatch>,
): TopicMemoryMatch[] {
	if (!topicMemory.replacement) {
		return [topicMemory]
	}
	// resolve superseded claims within the authorized group set
	const replacementTopicMemory = topicMemoriesById.get(topicMemory.replacement.id)
	if (!replacementTopicMemory) {
		return []
	}
	return replacementTopicMemory.groupTopicMemoryIds.some((topicMemoryId) => deliveredTopicMemories.has(topicMemoryId))
		? [topicMemory]
		: [topicMemory, replacementTopicMemory]
}

// distinguish exhausted space and incomplete reads from a genuine miss
function toEmptyTopicMemoryMessage(
	omittedClaimCount: number,
	matchingClaimCount: number,
	topicMemoryPageByteLimit: number | undefined,
	searchPageStatus: string,
): string {
	if (topicMemoryPageByteLimit === undefined) {
		return ""
	}
	// distinguish size limits from an empty result
	if (omittedClaimCount) {
		return `Budget exhausted.${searchPageStatus}`
	}
	return (matchingClaimCount ? "Already supplied." : "No match.") + searchPageStatus
}

/**
 * Packs whole citations, allowing one token per UTF-8 byte to cover any supported tokenizer.
 */
export function toTopicMemoryPage({
	topicMemoryGroups,
	query: topicMemoryQuery,
	delivered: deliveredTopicMemories,
	maxBytes: topicMemoryPageByteLimit,
	isPartial: isSelectionPartial,
	cursor: topicMemoryCursor,
}: TopicMemoryPageOptions): TopicMemoryPage {
	const pageClaimLimit = topicMemoryPageByteLimit === undefined ? AUTOMATIC_TOPIC_MEMORY_LIMIT : TOPIC_MEMORY_PAGE_SIZE
	const effectivePageByteLimit = topicMemoryPageByteLimit ?? AUTOMATIC_TOPIC_MEMORY_BYTES
	const rankedTopicMemories = rankTopicMemories({ topicMemoryGroups, topicMemoryQuery })
	const topicMemoryPageClaims: TopicMemoryMatch[] = []
	const topicMemoryFenceId = crypto.randomUUID()
	let omittedClaimCount = 0
	let hasMoreMatches = false
	// index replacements once even for a long timeline
	const topicMemoriesById = new Map(
		topicMemoryGroups.flatMap((topicMemory) =>
			topicMemory.groupTopicMemoryIds.map((topicMemoryId) => [topicMemoryId, topicMemory] as const),
		),
	)
	const searchContinuationMessage = topicMemoryCursor ? `\nPartial. Cursor ${topicMemoryCursor}` : "\nPartial."
	const toFencedTopicMemoryPage = (topicMemories: TopicMemoryMatch[], searchPageStatus: string): string =>
		fenceUntrusted(topicMemories.map(toTopicMemoryLine).join("\n"), topicMemoryFenceId) + searchPageStatus
	// track only the remaining matches so a complete page needs no warning
	const pendingTopicMemories = new Set(
		rankedTopicMemories.filter(
			(topicMemory) =>
				!topicMemory.groupTopicMemoryIds.some((topicMemoryId) => deliveredTopicMemories.has(topicMemoryId)),
		),
	)
	// reserve a cursor only when a later revision pair could exceed the claim limit
	function toReservedPageStatus(proposedClaimCount: number, replacementTopicMemory?: TopicMemoryMatch): string {
		const pendingReplacementCount = replacementTopicMemory && pendingTopicMemories.has(replacementTopicMemory) ? 1 : 0
		const hasLaterMatches = pendingTopicMemories.size > pendingReplacementCount
		const shouldReservePageCursor = hasLaterMatches && proposedClaimCount + 2 > pageClaimLimit
		const isPagePartial = hasLaterMatches || isSelectionPartial || omittedClaimCount > 0
		return toTopicMemoryPageStatus(shouldReservePageCursor, searchContinuationMessage, isPagePartial)
	}

	// keep each claim with its source and exclude groups already supplied
	for (const topicMemory of rankedTopicMemories) {
		if (!pendingTopicMemories.delete(topicMemory)) {
			continue
		}
		const topicMemoryRevisionPair = toTopicMemoryRevisionPair(topicMemory, topicMemoriesById, deliveredTopicMemories)
		// move a revision pair to the next page together
		if (topicMemoryPageClaims.length + topicMemoryRevisionPair.length > pageClaimLimit) {
			hasMoreMatches = true
			break
		}

		// measure the whole proposed page including its warning
		const proposedPageClaims = [...topicMemoryPageClaims, ...topicMemoryRevisionPair]
		const reservedPageStatus = toReservedPageStatus(proposedPageClaims.length, topicMemoryRevisionPair[1])
		const proposedPageText = toFencedTopicMemoryPage(proposedPageClaims, reservedPageStatus)
		if (topicMemoryEncoder.encode(proposedPageText).length > effectivePageByteLimit) {
			omittedClaimCount++
			continue
		}
		// reserve complete groups before rendering any replacements
		topicMemoryPageClaims.push(...topicMemoryRevisionPair)
		topicMemoryRevisionPair.forEach((pageTopicMemory) => {
			pendingTopicMemories.delete(pageTopicMemory)
			pageTopicMemory.groupTopicMemoryIds.forEach((topicMemoryId) => {
				deliveredTopicMemories.set(topicMemoryId, pageTopicMemory)
			})
		})
	}
	// qualify incomplete pages without leaking a hidden result count
	const searchPageStatus = toTopicMemoryPageStatus(
		hasMoreMatches,
		searchContinuationMessage,
		isSelectionPartial || omittedClaimCount > 0,
	)
	const emptyPageMessage = toEmptyTopicMemoryMessage(
		omittedClaimCount,
		rankedTopicMemories.length,
		topicMemoryPageByteLimit,
		searchPageStatus,
	)
	const topicMemoryPageText = topicMemoryPageClaims.length
		? toFencedTopicMemoryPage(topicMemoryPageClaims, searchPageStatus)
		: emptyPageMessage
	const topicMemoryPageByteCount = topicMemoryEncoder.encode(topicMemoryPageText).length
	return {
		text: topicMemoryPageByteCount <= effectivePageByteLimit ? topicMemoryPageText : "",
		matchingClaims: rankedTopicMemories.flatMap((topicMemory) => {
			const deliveredClaim = deliveredTopicMemories.get(topicMemory.id)
			return deliveredClaim ? [deliveredClaim] : []
		}),
		isPartial: hasMoreMatches || isSelectionPartial || omittedClaimCount > 0,
		byteCount: topicMemoryPageByteCount <= effectivePageByteLimit ? topicMemoryPageByteCount : 0,
		hasMore: hasMoreMatches,
		omittedCount: omittedClaimCount,
		claims: topicMemoryPageClaims,
	}
}

function toTopicMemoryPageStatus(
	hasMoreMatches: boolean,
	searchContinuationMessage: string,
	isTopicMemoryPagePartial: boolean,
): string {
	if (hasMoreMatches) {
		return searchContinuationMessage
	}
	return isTopicMemoryPagePartial ? "\nPartial." : ""
}
