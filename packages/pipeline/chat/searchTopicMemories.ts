import type { TopicMemoryScope } from "@carlnotes/db/topicMemorySelection"
import { reportError } from "@carlnotes/server/monitoring"
import { type Tool, tool } from "ai"
import { z } from "zod"
import { rankTopicMemories, readTopicMemories, type TopicMemoryMatch } from "../selectTopicMemories"
import { embedRetrievalQuery } from "./retrieveDocs"
import type { RetrievedFinding } from "./retrieveFindings"
import { watchTopicMemoryAccess } from "./topicMemoryAccess"
import { asksForCurrentAnswerOrAdvice, toCurrentPriceSubject, toOrdinaryAnswer } from "./topicMemoryAnswers"
import { TOPIC_MEMORY_SEARCH_BYTES, TOPIC_MEMORY_SEARCH_LIMIT, toTopicMemoryPage } from "./topicMemoryContext"
import { toHistoryDateFilter } from "./topicMemoryDates"
import { isTopicMemoryHistoryQuestion, toTopicMemoryHistoryReply } from "./topicMemoryHistory"

export const TOPIC_MEMORY_QUERY_CHARS = 256
const topicMemorySearchSchema = z.strictObject({
	query: z.string().trim().max(TOPIC_MEMORY_QUERY_CHARS).default(""),
	mode: z.enum(["semantic", "keyword", "combined"]).default("combined"),
	dateField: z.enum(["event", "firstObserved", "lastObserved"]).default("event"),
	from: z.iso.date().optional(),
	to: z.iso.date().optional(),
	history: z.boolean().default(false),
	cursor: z.uuid().optional(),
})
type TopicMemorySearchInput = z.infer<typeof topicMemorySearchSchema>
type TopicMemoryChatOptions = TopicMemoryScope & {
	question: string
	questionVector: number[] | null
	chatTurnSignal?: AbortSignal
	embeddingTokens?: number
	litellmApiKey?: string
}
type TopicMemoryContinuation = {
	cursor: string
	filters: string
	versions: Map<string, number>
	embedding: number[] | null
	isPartial: boolean
}

type FinishHistoryReplyOptions = {
	isSpokenChatTurn: boolean
	writerAnswer?: string
	currentFindings?: RetrievedFinding[]
}

export type ChatTopicMemories = {
	usage: {
		embeddingTokens: number
		topicMemorySearchCount: number
		topicMemoryCount: number
		topicMemoryReadMs: number
		isTopicMemoryReadUnavailable: boolean
	}
	searchTopicMemories: Tool<TopicMemorySearchInput, string>
	watchCurrentFindings: (currentFindings: RetrievedFinding[]) => void
	checkAccess: (canReuseGrant?: boolean) => Promise<boolean>
	signal: AbortSignal
	background: string
	canSearch: () => boolean
	canFinishHistory: () => boolean
	shouldWaitForAnswerCheck: () => boolean
	finishHistoryReply: (
		historyReplyOptions: FinishHistoryReplyOptions,
	) => Promise<{ text: string; historyRetryText?: string } | undefined>
}

/**
 * Keeps the grant, cursor, delivered references and spend private to one Chat Turn.
 */
export async function loadChatTopicMemories({
	question: chatQuestion,
	questionVector: chatQuestionVector,
	embeddingTokens: questionEmbeddingTokens = 0,
	chatTurnSignal,
	litellmApiKey,
	...topicMemoryScope
}: TopicMemoryChatOptions): Promise<ChatTopicMemories | null> {
	const isHistoryQuestion = isTopicMemoryHistoryQuestion(chatQuestion)
	// Exclude prices and measured quantities before checking for four-digit years.
	const questionWithoutAmounts = chatQuestion.replace(
		/\p{Sc}[ \t]*\d{4}\b|\b(?:\d{4} (?:to|and) )?\d{4}[ \t]*(?:days?|weeks?|months?|years?|hours?|minutes?|seconds?|seats?|users?|units?|items?|dollars?|euros?|pounds?|USD|EUR|GBP|JPY|GB|MB|TB)\b/giu,
		" ",
	)
	// Apply the reader's calendar limits to automatic context and each authorized page.
	const matchesReaderDates = isHistoryQuestion ? toHistoryDateFilter(questionWithoutAmounts) : undefined
	const filterByReaderDates = (topicMemoryGroups: TopicMemoryMatch[]): TopicMemoryMatch[] =>
		matchesReaderDates ? topicMemoryGroups.filter(matchesReaderDates) : topicMemoryGroups
	// Keep the search narrow when the writer omitted the reader's cutoff or date range.
	const hasReaderDateLimit =
		/\b(?:before|prior to|after|later than|earlier than|from|through|since|until|between|as of|up to|by)\b[^.!?\n]{0,46}\b(?:\d{4}|\d{1,2}[/-]\d{1,2}|yesterday|today|last (?:week|month|year))\b/i.test(
			questionWithoutAmounts,
		)
	// Look for earlier versions only in comparisons without a date or a literal constraint.
	const shouldCompareRevisions =
		isHistoryQuestion &&
		!hasReaderDateLimit &&
		/\b(?:wording|revisions?|versions?|superseded|replaced)\b/i.test(chatQuestion) &&
		!/["“”]|\b(?:from|since|until|between|before|after|exact|literal|verbatim|\d{4})\b/i.test(chatQuestion)
	const isMixedQuestion = isHistoryQuestion && asksForCurrentAnswerOrAdvice(chatQuestion)
	const isHistoryOnlyQuestion = isHistoryQuestion && !isMixedQuestion
	const priceSubject = !isHistoryQuestion ? toCurrentPriceSubject(chatQuestion) : undefined
	// track coverage independently of which parts of the question need history
	let canRetryHistorySearch = false
	let isSearchExhausted = false
	const matchingTopicMemories = new Set<TopicMemoryMatch>()

	// load the first authorized background
	const initialReadStartMs = performance.now()
	const deliveredTopicMemories = new Map<string, TopicMemoryMatch>()
	// authorize the automatic page
	const initialTopicMemoryRead = await readTopicMemories({ ...topicMemoryScope, embeddings: [chatQuestionVector] })
	if (initialTopicMemoryRead.status === "denied") {
		return null
	}
	const automaticTopicMemoryPage =
		initialTopicMemoryRead.status === "ready"
			? toTopicMemoryPage({
					...initialTopicMemoryRead,
					topicMemoryGroups: filterByReaderDates(initialTopicMemoryRead.topicMemoryGroups),
					query: { query: chatQuestion },
					delivered: deliveredTopicMemories,
				})
			: undefined
	// keep a clipped automatic result from supporting an exhaustive answer
	let hasLimitedSearch = initialTopicMemoryRead.status === "unavailable" || !!automaticTopicMemoryPage?.isPartial
	isSearchExhausted = !!automaticTopicMemoryPage?.omittedCount
	// keep the first read optional and recheck the grant even after an empty page
	const {
		signal: topicMemorySignal,
		checkTopicMemoryAccess,
		revokeTopicMemoryAccess,
	} = watchTopicMemoryAccess(topicMemoryScope, deliveredTopicMemories, chatTurnSignal)
	// count started pages separately from the slots reserved by concurrent calls
	let startedSearchCount = 0
	let remainingSearchBytes = TOPIC_MEMORY_SEARCH_BYTES
	let searchContinuation: TopicMemoryContinuation | undefined
	const topicMemoryUsage = {
		embeddingTokens: questionEmbeddingTokens,
		topicMemorySearchCount: 0,
		topicMemoryCount: automaticTopicMemoryPage?.claims.length ?? 0,
		topicMemoryReadMs: Math.round(performance.now() - initialReadStartMs),
		isTopicMemoryReadUnavailable: initialTopicMemoryRead.status === "unavailable",
	}
	// count metadata, failures and refusals against the same cumulative output ceiling
	function takeSearchBytes(searchResultText: string): string {
		const searchByteCount = new TextEncoder().encode(searchResultText).length
		if (searchByteCount > remainingSearchBytes) {
			return ""
		}
		remainingSearchBytes -= searchByteCount
		return searchResultText
	}
	// keep a failed page from rejecting later queued searches
	async function searchTopicMemoryPage(topicMemorySearchRequest: TopicMemorySearchInput): Promise<string> {
		startedSearchCount++
		if (!(await checkTopicMemoryAccess())) {
			return ""
		}
		try {
			return await loadTopicMemoryPage(topicMemorySearchRequest)
		} catch {
			// discard any stale cursor and keep the failed query out of diagnostics
			searchContinuation = undefined
			canRetryHistorySearch = false
			reportError(new Error("Topic Memory search unavailable"), "chat")
			return toUnavailableSearchResult()
		}
	}

	// share a bounded failure message between unavailable reads and unexpected page errors
	function toUnavailableSearchResult(): string {
		topicMemoryUsage.isTopicMemoryReadUnavailable = true
		hasLimitedSearch = true
		return topicMemorySignal.aborted ? "" : takeSearchBytes("Unavailable.")
	}
	// a continuation reuses its first query and never accepts injected scope
	async function loadTopicMemoryPage({
		cursor: searchCursor,
		history: shouldSearchHistory,
		...topicMemorySearchQuery
	}: TopicMemorySearchInput): Promise<string> {
		// bind the answer to authorized evidence even if a history search fails
		hasLimitedSearch ||= shouldSearchHistory
		// Keep the reader's own terms available after a narrow history miss.
		const canRetryWithQuestion =
			canRetryHistorySearch &&
			shouldSearchHistory &&
			!searchCursor &&
			topicMemorySearchQuery.mode !== "combined" &&
			!topicMemorySearchQuery.from &&
			!topicMemorySearchQuery.to &&
			chatQuestion.length <= TOPIC_MEMORY_QUERY_CHARS
		// Validate every requested filter independently of the previous attempt.
		canRetryHistorySearch = false
		const { filters: searchFilters, error: searchValidationError } = validateTopicMemorySearch({
			cursor: searchCursor,
			history: shouldSearchHistory,
			...topicMemorySearchQuery,
		})
		if (searchValidationError) {
			hasLimitedSearch = true
			return takeSearchBytes(searchValidationError)
		}
		// stop on denial even when a read could otherwise degrade
		const {
			selection: topicMemorySelection,
			isPartial: isPartialSearch,
			embedding: searchQueryEmbedding,
		} = await readTopicMemorySearch(
			topicMemorySearchQuery,
			shouldSearchHistory,
			searchCursor ? searchContinuation : undefined,
		)
		if (topicMemorySelection.status === "denied") {
			revokeTopicMemoryAccess()
			return ""
		}
		// distinguish failure from a search with no hits
		if (topicMemorySelection.status === "unavailable") {
			return toUnavailableSearchResult()
		}
		// Intersect reader and tool limits before ranking, paging or adding replacements.
		const datedTopicMemoryGroups = filterByReaderDates(topicMemorySelection.topicMemoryGroups)
		// Retry a missed phrase or a comparison that only repeats previously delivered current evidence.
		const shouldMatchQuestionWords =
			canRetryWithQuestion &&
			(topicMemorySearchQuery.mode === "semantic" ||
				rankTopicMemories({
					topicMemoryGroups: datedTopicMemoryGroups,
					topicMemoryQuery: topicMemorySearchQuery,
				}).every(
					(phraseMatch) =>
						shouldCompareRevisions && phraseMatch.status === "active" && deliveredTopicMemories.has(phraseMatch.id),
				))
		// Reuse these authorized rows without an extra read or embedding.
		const pageQuery = shouldMatchQuestionWords
			? { ...topicMemorySearchQuery, query: chatQuestion, mode: "combined" as const }
			: topicMemorySearchQuery
		return deliverTopicMemoryPage(
			{ ...topicMemorySelection, topicMemoryGroups: datedTopicMemoryGroups },
			{ cursor: searchCursor, history: shouldSearchHistory, ...pageQuery },
			searchFilters,
			isPartialSearch,
			searchQueryEmbedding,
		)
	}
	// reject forged continuations before embedding anything
	function validateTopicMemorySearch({
		cursor: searchCursor,
		history: shouldSearchHistory,
		...topicMemorySearchQuery
	}: TopicMemorySearchInput): { filters: string; error: string } {
		const searchFilters = JSON.stringify([
			topicMemorySearchQuery.query,
			topicMemorySearchQuery.mode,
			topicMemorySearchQuery.dateField,
			topicMemorySearchQuery.from,
			topicMemorySearchQuery.to,
			shouldSearchHistory,
		])
		if (searchCursor && (searchCursor !== searchContinuation?.cursor || searchFilters !== searchContinuation.filters)) {
			return { filters: searchFilters, error: "Invalid cursor." }
		}
		// require a query or a valid interval
		if (
			(!topicMemorySearchQuery.query && !topicMemorySearchQuery.from && !topicMemorySearchQuery.to) ||
			(topicMemorySearchQuery.from &&
				topicMemorySearchQuery.to &&
				topicMemorySearchQuery.from > topicMemorySearchQuery.to)
		) {
			return { filters: searchFilters, error: "Invalid range." }
		}

		return { filters: searchFilters, error: "" }
	}
	async function readTopicMemorySearch(
		topicMemorySearchQuery: Omit<TopicMemorySearchInput, "cursor" | "history">,
		shouldSearchHistory: boolean,
		previousSearchPage?: TopicMemoryContinuation,
	): Promise<{
		selection: Awaited<ReturnType<typeof readTopicMemories>>
		isPartial: boolean
		embedding: number[] | null
	}> {
		// require history intent in the user's own question
		const shouldIncludeReplacedTopicMemories = shouldSearchHistory && isHistoryQuestion
		let searchQueryEmbedding = previousSearchPage ? previousSearchPage.embedding : chatQuestionVector
		const isSearchVectorRequired = !!topicMemorySearchQuery.query && topicMemorySearchQuery.mode !== "keyword"
		let isPartialSearch = previousSearchPage?.isPartial ?? (isSearchVectorRequired && !searchQueryEmbedding)
		// reuse the original vector for a continuation or an unchanged question
		if (!previousSearchPage && isSearchVectorRequired && topicMemorySearchQuery.query !== chatQuestion) {
			searchQueryEmbedding = await embedRetrievalQuery(topicMemorySearchQuery.query, litellmApiKey, {
				maxRetries: 0,
				abortSignal: topicMemorySignal,
				onUsage: (embeddingTokenCount) => {
					topicMemoryUsage.embeddingTokens += embeddingTokenCount
				},
			}).catch(() => null)
			isPartialSearch = !searchQueryEmbedding
		}
		// add each search read to the initial selection time, including authorization but excluding embedding
		const topicMemoryReadStartMs = performance.now()
		const topicMemorySelection = await readTopicMemories({
			...topicMemoryScope,
			shouldIncludeReplacedTopicMemories,
			embeddings: [searchQueryEmbedding],
		})
		topicMemoryUsage.topicMemoryReadMs += Math.round(performance.now() - topicMemoryReadStartMs)
		return { selection: topicMemorySelection, isPartial: isPartialSearch, embedding: searchQueryEmbedding }
	}
	// apply the first page's versions only after reauthorizing the new page
	async function deliverTopicMemoryPage(
		topicMemorySelection: { topicMemoryGroups: TopicMemoryMatch[]; isPartial: boolean },
		{ cursor: searchCursor, history: shouldSearchHistory, ...topicMemorySearchQuery }: TopicMemorySearchInput,
		searchFilters: string,
		isPartialSearch: boolean,
		searchQueryEmbedding: number[] | null,
	): Promise<string> {
		const topicMemoryVersions =
			searchCursor && searchContinuation
				? searchContinuation.versions
				: new Map(
						topicMemorySelection.topicMemoryGroups.map((topicMemory) => [
							topicMemory.id,
							topicMemory.updatedAt.getTime(),
						]),
					)
		const unchangedTopicMemories = topicMemorySelection.topicMemoryGroups.filter(
			(topicMemory) => topicMemoryVersions.get(topicMemory.id) === topicMemory.updatedAt.getTime(),
		)
		// leave space for the final execution's status even after an oversized first page
		const nextPageCursor = crypto.randomUUID()
		const canReadNextPage = topicMemoryUsage.topicMemorySearchCount < TOPIC_MEMORY_SEARCH_LIMIT
		const shouldReserveSearchStatus = startedSearchCount < TOPIC_MEMORY_SEARCH_LIMIT
		const topicMemorySearchPage = toTopicMemoryPage({
			topicMemoryGroups: unchangedTopicMemories,
			query: topicMemorySearchQuery,
			delivered: deliveredTopicMemories,
			maxBytes: Math.max(0, remainingSearchBytes - (shouldReserveSearchStatus ? 30 : 0)),
			cursor: canReadNextPage ? nextPageCursor : undefined,
			isPartial:
				isPartialSearch ||
				topicMemorySelection.isPartial ||
				unchangedTopicMemories.length !== topicMemoryVersions.size ||
				shouldSearchHistory,
		})
		searchContinuation =
			topicMemorySearchPage.hasMore && canReadNextPage
				? {
						cursor: nextPageCursor,
						filters: searchFilters,
						versions: topicMemoryVersions,
						embedding: searchQueryEmbedding,
						isPartial: isPartialSearch,
					}
				: undefined
		topicMemoryUsage.topicMemoryCount += topicMemorySearchPage.claims.length
		recordSearchMatches({
			searchPage: topicMemorySearchPage,
			searchRequest: { cursor: searchCursor, history: shouldSearchHistory, ...topicMemorySearchQuery },
			canReadNextPage,
		})
		return (await checkTopicMemoryAccess()) ? takeSearchBytes(topicMemorySearchPage.text || "Budget exhausted.") : ""
	}
	function recordSearchMatches({
		searchPage: topicMemorySearchPage,
		searchRequest: topicMemorySearchRequest,
		canReadNextPage,
	}: {
		searchPage: ReturnType<typeof toTopicMemoryPage>
		searchRequest: TopicMemorySearchInput
		canReadNextPage: boolean
	}): void {
		// separate matches from other automatic background, keeping a prior record beside its replacement
		for (const matchedTopicMemory of topicMemorySearchPage.matchingClaims) {
			matchingTopicMemories.add(matchedTopicMemory)
			const replacementTopicMemory =
				matchedTopicMemory.replacement && deliveredTopicMemories.get(matchedTopicMemory.replacement.id)
			if (replacementTopicMemory) {
				matchingTopicMemories.add(replacementTopicMemory)
			}
		}

		// protect a partial result even when the model missed the user's intent
		hasLimitedSearch ||= topicMemorySearchPage.isPartial
		isSearchExhausted ||= topicMemorySearchPage.omittedCount > 0 || (topicMemorySearchPage.hasMore && !canReadNextPage)
		canRetryHistorySearch = canBroadenHistorySearch({
			searchRequest: topicMemorySearchRequest,
			searchPage: topicMemorySearchPage,
		})
	}
	// preserve explicit date constraints and literal requests after a narrow miss
	function canBroadenHistorySearch({
		searchRequest: topicMemorySearchRequest,
		searchPage: topicMemorySearchPage,
	}: {
		searchRequest: TopicMemorySearchInput
		searchPage: ReturnType<typeof toTopicMemoryPage>
	}): boolean {
		const isUnfilteredHistory =
			isHistoryQuestion &&
			topicMemorySearchRequest.history &&
			!topicMemorySearchRequest.cursor &&
			!topicMemorySearchRequest.from &&
			!topicMemorySearchRequest.to
		// retry a different combined query only when the original question could add evidence
		const canRetryWithQuestion =
			topicMemorySearchRequest.mode === "keyword" ||
			(topicMemorySearchRequest.mode === "combined" && topicMemorySearchRequest.query !== chatQuestion)
		// Check whether the comparison found only the current wording.
		const hasOnlyCurrentWording =
			shouldCompareRevisions &&
			!topicMemorySearchPage.hasMore &&
			topicMemorySearchPage.matchingClaims.every((matchedClaim) => matchedClaim.status === "active")
		// Preserve the first search’s limits if it already omitted evidence.
		const isNarrowSearchMiss =
			canRetryWithQuestion &&
			(!topicMemorySearchPage.matchingClaims.length || hasOnlyCurrentWording) &&
			!topicMemorySearchPage.omittedCount
		// Respect a date or literal phrase in the request even if the tool omitted it.
		return (
			isUnfilteredHistory &&
			isNarrowSearchMiss &&
			!hasReaderDateLimit &&
			!/["“”]|\b(?:exact|literal|verbatim)\b/i.test(chatQuestion)
		)
	}

	// acquire a slot synchronously and serialize delivery across parallel tool calls
	let pendingTopicMemorySearch = Promise.resolve("")
	let hasReportedSearchLimit = false
	const searchTopicMemories: Tool<TopicMemorySearchInput, string> = tool({
		inputSchema: topicMemorySearchSchema,
		execute: (topicMemorySearchRequest) => {
			if (topicMemoryUsage.topicMemorySearchCount >= TOPIC_MEMORY_SEARCH_LIMIT || remainingSearchBytes <= 0) {
				if (topicMemorySignal.aborted || hasReportedSearchLimit) {
					return Promise.resolve("")
				}

				// report the exhausted allowance at most once
				hasReportedSearchLimit = true
				hasLimitedSearch = true
				isSearchExhausted = true
				return Promise.resolve(takeSearchBytes("Budget exhausted."))
			}
			// reserve the slot before the first await
			topicMemoryUsage.topicMemorySearchCount++
			pendingTopicMemorySearch = pendingTopicMemorySearch.then(() => searchTopicMemoryPage(topicMemorySearchRequest))
			return pendingTopicMemorySearch
		},
	})
	// handle ordinary answers independently of search coverage
	async function finishTopicMemoryHistoryReply({
		isSpokenChatTurn,
		writerAnswer = "",
		currentFindings = [],
	}: FinishHistoryReplyOptions): Promise<{ text: string; historyRetryText?: string } | undefined> {
		// apply search limits to historical claims while preserving current facts and advice
		const ordinaryAnswer = isHistoryOnlyQuestion
			? ""
			: toOrdinaryAnswer({
					writerAnswer,
					deliveredTopicMemories,
					chatQuestion,
					isMixedQuestion,
					priceSubject,
					currentFindings,
					isSpokenChatTurn,
				})
		// Let a request for records use checked observations even if the writer stopped after a search.
		const asksForRecords = /\brecords\b/i.test(chatQuestion)
		if (!isHistoryQuestion && (ordinaryAnswer || !hasLimitedSearch || !asksForRecords)) {
			// Limit an unanswered search without turning an ordinary task into a historical report.
			if (!ordinaryAnswer && hasLimitedSearch && topicMemoryUsage.topicMemorySearchCount) {
				return { text: "I couldn’t verify an answer from this search. Other records may exist." }
			}
			// Preserve the original stream when the checked answer already matches.
			if (ordinaryAnswer === writerAnswer) {
				return
			}
			return { text: ordinaryAnswer }
		}
		return buildHistoryReply({ isSpokenChatTurn, ordinaryAnswer })
	}

	type BuildHistoryReplyOptions = {
		isSpokenChatTurn: boolean
		ordinaryAnswer: string
	}

	async function buildHistoryReply({
		isSpokenChatTurn,
		ordinaryAnswer,
	}: BuildHistoryReplyOptions): Promise<{ text: string; historyRetryText?: string }> {
		// reuse the question vector and the same bounded search allowance
		let historyRetryText: string | undefined
		if (
			(canRetryHistorySearch || (shouldCompareRevisions && !topicMemoryUsage.topicMemorySearchCount)) &&
			canSearchTopicMemories() &&
			chatQuestion.length <= TOPIC_MEMORY_QUERY_CHARS
		) {
			topicMemoryUsage.topicMemorySearchCount++
			historyRetryText = await searchTopicMemoryPage({
				query: chatQuestion,
				mode: "combined",
				dateField: "event",
				history: true,
			})
		}

		// give the stream and stored completion one answer with identical sources
		const topicMemories = topicMemoryUsage.topicMemorySearchCount
			? [...matchingTopicMemories]
			: [...new Set(deliveredTopicMemories.values())]
		const historyReplyText = toTopicMemoryHistoryReply({
			topicMemories,
			isSpoken: isSpokenChatTurn,
			hasSpokenIntroduction: isSpokenChatTurn && !!ordinaryAnswer,
			isSearchExhausted,
			isSearchUnavailable: topicMemoryUsage.isTopicMemoryReadUnavailable,
		})
		return { text: ordinaryAnswer ? `${ordinaryAnswer}\n\n${historyReplyText}` : historyReplyText, historyRetryText }
	}

	// share the same limit between writer requests and a history retry
	function canSearchTopicMemories(): boolean {
		return (
			!topicMemorySignal.aborted &&
			remainingSearchBytes > 0 &&
			topicMemoryUsage.topicMemorySearchCount < TOPIC_MEMORY_SEARCH_LIMIT
		)
	}
	return {
		finishHistoryReply: finishTopicMemoryHistoryReply,
		usage: topicMemoryUsage,
		searchTopicMemories,
		watchCurrentFindings: (currentFindings) => {
			topicMemoryScope.currentFindings = currentFindings.map(({ findingId, url: findingUrl }) => ({
				findingId,
				url: findingUrl,
			}))
		},
		checkAccess: checkTopicMemoryAccess,
		signal: topicMemorySignal,
		background: automaticTopicMemoryPage?.text ?? "",
		canSearch: canSearchTopicMemories,
		shouldWaitForAnswerCheck: () => isHistoryQuestion || !!priceSubject,
		canFinishHistory: () => isHistoryOnlyQuestion && !canSearchTopicMemories(),
	}
}
