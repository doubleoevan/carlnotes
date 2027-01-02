import { afterEach, expect, spyOn, test } from "bun:test"
import { PERSONAL_SOURCE_SCORE_BONUS } from "@carlnotes/contracts/sourceScoring"
import { stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import type { scans } from "@carlnotes/db/schema/scans"
import { SCORE_OUTPUT_TOKENS } from "@carlnotes/models/models"
import { canScoreResource, charge, newBudget, releaseScanSpend } from "@carlnotes/models/scanBudget"
import { writingCost } from "@carlnotes/models/writingModels"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { quietErrorReports } from "@carlnotes/server/monitoringTestFixtures"
import { TOPIC_MEMORY_PROMPT_BYTE_LIMIT } from "../topicMemoryPrompt"
import * as resourceFetch from "./fetch"
import { rankBySimilarity } from "./filter"
import { findingIdsToFilter } from "./maxTopicFindings"
import { fetchAndScoreResources, MAX_SCORED_RESOURCE_DOLLARS, reserveScoredResource } from "./score"
import { type ProxyFailure, restoreScoringTest, scoringRequests, stubScoringReplies } from "./scoreTestFixtures"
import { emptyReviewOutcome } from "./track"

afterEach(restoreScoringTest)
// the paid section runs concurrently but bounded. an unbounded burst draws Firecrawl 429s
test("runWithConcurrency never exceeds its limit and returns results in order", async () => {
	// track how many tasks run at once, recording the high-water mark
	let runningCount = 0
	let peakRunningCount = 0
	const results = await runWithConcurrency([1, 2, 3, 4, 5, 6, 7], 3, async (item) => {
		// enter the slot, yield so other workers interleave, then leave it
		runningCount++
		peakRunningCount = Math.max(peakRunningCount, runningCount)
		await Promise.resolve()
		runningCount--
		return item * 2
	})

	// every item ran, in input order, and no more than the limit was ever running
	expect(results).toEqual([2, 4, 6, 8, 10, 12, 14])
	expect(peakRunningCount).toBeLessThanOrEqual(3)
})

// the plan limit is checked before each dispatch, so once it trips the rest are deferred instead of bought
test("the plan limit check halts dispatch once either limit is reached", async () => {
	// a budget that admits two resources before its scored-resource limit trips
	const budget = { ...newBudget(), limitDollars: 0.5, maxScoredResources: 2 }

	// dispatch five resources the way the ranked pass does, checking the limit before paying for each
	const outcomes = await runWithConcurrency([1, 2, 3, 4, 5], 1, async (item) => {
		if (!canScoreResource(budget)) {
			return "deferred"
		}
		budget.fetchCounts.fetchedCount++
		return `kept ${item}`
	})

	// the first two were bought, and the rest deferred, without failing anything
	expect(outcomes).toEqual(["kept 1", "kept 2", "deferred", "deferred", "deferred"])
})

// each Resource reserves its largest cost before its paid section, and starts only while the spent and reserved
// dollars are below the Scan's limit, so the Resources running at once pass the limit by at most one largest cost.
// checking spent dollars alone would let all four start under the limit and finish past it
test("four parallel Resources against a nearly spent Scan budget start only while budget is left", async () => {
	// the Scan has two and a half Resources' largest costs left
	const budget = newBudget()
	charge(budget, "ingestion", budget.limitDollars - 2.5 * MAX_SCORED_RESOURCE_DOLLARS)

	// four Resources run at once, each reserving, paying for its fetch and scores while the others run, then releasing
	const outcomes = await runWithConcurrency([1, 2, 3, 4], 4, async (item) => {
		if (!reserveScoredResource(budget)) {
			return "deferred"
		}

		// pay the whole largest cost after the others have started, and release the reservation at the end
		try {
			await Bun.sleep(1)
			charge(budget, "scoringCheap", MAX_SCORED_RESOURCE_DOLLARS)
			return `scored ${item}`
		} finally {
			releaseScanSpend(budget, MAX_SCORED_RESOURCE_DOLLARS)
		}
	})

	// three started while budget was left and the fourth was deferred, the Scan passed its limit by less than one
	// Resource's largest cost, and no reservation is left open
	expect(outcomes).toEqual(["scored 1", "scored 2", "scored 3", "deferred"])
	expect(budget.spentDollars - budget.limitDollars).toBeLessThan(MAX_SCORED_RESOURCE_DOLLARS)
	expect(budget.reservedDollars).toBe(0)
})

// the tweet, the Scan, and the topic context the scoring path tests share. a tweet's snippet is its whole text, so the
// path makes no paid fetch
const tweetResource = {
	id: "resource-1",
	url: "https://x.com/someone/status/1",
	title: "@someone on X",
	snippet: "the tweet's text",
	contentHash: "content-hash",
} as unknown as Parameters<typeof fetchAndScoreResources>[0][number]
const scoringScan = { id: "scan-1" } as typeof scans.$inferSelect
const topicContext = { name: "t", text: "t", embedding: [], contextHash: "context-hash", scoreText: "topic" }

test("worker shutdown during an empty fetch keeps the filtered Finding", async () => {
	// Stop while the fetch is pending, before the empty response is processed.
	const reviewQueries = stubConnectionPool()
	const scanAbortController = new AbortController()
	spyOn(resourceFetch, "fetchResourceContent").mockImplementation(async () => {
		scanAbortController.abort()
		return { content: "", fetchOutcome: "reused", isPageReadAgain: false }
	})
	// Defer without removing the exemption or settling the review.
	const reviewedResourceIds = await fetchAndScoreResources(
		[tweetResource],
		scoringScan,
		"topic",
		topicContext,
		emptyReviewOutcome(),
		newBudget(),
		new Set(),
		undefined,
		scanAbortController.signal,
	)
	expect(reviewedResourceIds).toEqual([])
	expect(reviewQueries.some((reviewQuery) => reviewQuery.text.includes('"filtered_findings"'))).toBeFalse()
})

test("worker shutdown during the shared read preserves the final scoring slot", async () => {
	// cancel after the fetch but before a scoring call can begin
	const reviewQueries = stubConnectionPool()
	const scanBudget = newBudget()
	scanBudget.maxScoredResources = 1
	const scanAbortController = new AbortController()
	const stoppedTopicContext = {
		...topicContext,
		loadTopicMemoryPrompts: async () => {
			scanAbortController.abort()
			return new Map<string, string>()
		},
	}
	// leave the Resource available for the next attempt
	const reviewedResourceIds = await fetchAndScoreResources(
		[tweetResource],
		scoringScan,
		"topic",
		stoppedTopicContext,
		emptyReviewOutcome(),
		scanBudget,
		new Set(),
		undefined,
		scanAbortController.signal,
	)
	expect(reviewedResourceIds).toEqual([])
	expect(reviewQueries.some((reviewQuery) => reviewQuery.text.includes('"filtered_findings"'))).toBeFalse()
	expect(scanBudget.fetchCounts.reusedCount).toBe(0)
	expect(scanBudget.reservedDollars).toBe(0)
	expect(scoringRequests.length).toBe(0)
})

test("a Resource reserves every sender's scoring cost before another Resource starts", async () => {
	const emptyPageQueries = stubConnectionPool()

	// Exceed the single-Resource allowance with two senders.
	const senderCost = writingCost("personalScore", {
		inputTokens: 30000 + TOPIC_MEMORY_PROMPT_BYTE_LIMIT,
		outputTokens: SCORE_OUTPUT_TOKENS,
	})
	const scanBudget = { ...newBudget(), limitDollars: senderCost * 1.5 }
	const personalSources = ["alice", "bob"].map((userId) => ({
		userId,
		topicId: "topic-1",
		revision: 1,
		text: "Private context",
		expiresAt: null,
		includedEntryCount: 1,
		hasIncompleteCoverage: false,
	}))
	const emptyResources = ["one", "two"].map((resourceId) => ({ ...tweetResource, id: resourceId, snippet: "" }))
	const reviewedResourceIds = await fetchAndScoreResources(
		emptyResources,
		scoringScan,
		"topic-1",
		{ ...topicContext, personalSources },
		emptyReviewOutcome(),
		scanBudget,
		new Set(),
		"fixture-key",
	)
	expect(reviewedResourceIds).toEqual(["one"])
	// Remove the completed no-text rejection while retaining the unstarted page.
	expect(
		emptyPageQueries.filter((emptyPageQuery) => emptyPageQuery.text.includes('"filtered_findings"')),
	).toMatchObject([{ values: ["topic-1", "one"] }])
	expect(scanBudget.fetchCounts.reusedCount).toBe(1)
	expect(scanBudget.reservedDollars).toBe(0)
	expect(scoringRequests.length).toBe(0)
})

// Preserve a deferred page’s exemption and retire the one for a page reviewed again.
test("a page loses its filtered finding as scoring starts, and a deferred page keeps it", async () => {
	// Return an unsafe score to reject the page.
	stubScoringReplies([{ score: 0.9, isUnsafe: true, relevanceExplanation: "" }])
	const reviewQueries = stubConnectionPool()

	// Allow the first page alone to reach scoring.
	const resourcesForScoring = ["scored-page", "deferred-page"].map((resourceId) => ({
		...tweetResource,
		id: resourceId,
	}))
	const scoredResourceIds = await fetchAndScoreResources(
		resourcesForScoring,
		scoringScan,
		"topic-1",
		topicContext,
		emptyReviewOutcome(),
		{ ...newBudget(), limitDollars: MAX_SCORED_RESOURCE_DOLLARS / 2 },
		new Set(),
	)
	expect(scoredResourceIds).toEqual(["scored-page"])

	// Delete only the first page’s previous rejection before scoring.
	expect(reviewQueries[0]?.text).toStartWith('delete from "filtered_findings"')
	expect(reviewQueries[0]?.values).toEqual(["topic-1", "scored-page"])
	expect(
		reviewQueries.filter(({ text: reviewQueryText }) => reviewQueryText.includes('"filtered_findings"')),
	).toHaveLength(1)
})

// scores the tweet through the whole paid path and returns what the review counted and the queries sent
async function scoreTweet(
	personalSourceScoreBonus: 0 | 0.05 | 0.1 = 0,
): Promise<{ filteredCount: number; keptCount: number; queryTexts: string[] }> {
	const sentQueries = stubConnectionPool(({ text }) =>
		text.startsWith('insert into "findings"') ? [["finding-1", true, 0.5]] : [],
	)
	const reviewOutcome = emptyReviewOutcome()
	await fetchAndScoreResources(
		[{ ...tweetResource, personalSourceScoreBonus }],
		scoringScan,
		"topic-1",
		topicContext,
		reviewOutcome,
		newBudget(),
		new Set(),
	)
	return {
		filteredCount: reviewOutcome.filteredCounts["unsafe content"],
		keptCount: reviewOutcome.keptFindings.length,
		queryTexts: sentQueries.map((sentQuery) => sentQuery.text),
	}
}

// an unsafe Resource is marked, counted under its own drop reason, and gets no Finding, so a kept Finding and the
// notes on it are never touched
test("an unsafe personal Resource is marked and writes no Finding despite its bonus", async () => {
	stubScoringReplies([{ score: 0.9, isUnsafe: true, relevanceExplanation: "" }])
	const { filteredCount, keptCount, queryTexts } = await scoreTweet(0.1)
	expect(filteredCount).toBe(1)
	expect(keptCount).toBe(0)
	expect(queryTexts.some((queryText) => queryText.startsWith('update "resources" set "is_unsafe"'))).toBe(true)
	expect(queryTexts.some((queryText) => queryText.includes('"findings"'))).toBe(false)
})

// a safe score clears the mark an earlier score left, and the Resource becomes a Finding
test("a safe score clears the unsafe mark and keeps the Finding", async () => {
	stubScoringReplies([{ score: 0.3, isUnsafe: false, relevanceExplanation: "A minor update." }])
	const { filteredCount, keptCount, queryTexts } = await scoreTweet(0.1)
	expect(filteredCount).toBe(0)
	expect(keptCount).toBe(1)
	expect(queryTexts.some((queryText) => queryText.startsWith('update "resources" set "is_unsafe"'))).toBe(true)
})

// code ranks the pages about major versions, so the model's score never moves one of them
test("a page about a major version gets the score that code gave it", async () => {
	stubScoringReplies([{ score: 0.2, isUnsafe: false, relevanceExplanation: "Version 2 drops the old handle." }])
	const sentQueries = stubConnectionPool(({ text }) =>
		text.startsWith('insert into "findings"') ? [["finding-1", true, 0.71]] : [],
	)
	const packageRelease = { packageKey: "kettle", packageVersion: "2.0.0", relevanceScore: 0.71, hasFinding: false }
	const reviewOutcome = emptyReviewOutcome()
	await fetchAndScoreResources(
		[{ ...tweetResource, packageRelease }],
		scoringScan,
		"topic-1",
		topicContext,
		reviewOutcome,
		newBudget(),
		new Set(),
	)
	expect(reviewOutcome.keptFindings).toHaveLength(1)
	const findingInsert = sentQueries.find(({ text }) => text.startsWith('insert into "findings"'))
	expect(findingInsert?.values).toContain(0.71)
	expect(findingInsert?.values).not.toContain(0.2)
})

test("personal priority spends the final scoring slot before ordinary links and leaves deferred work unsettled", async () => {
	// reserve enough for one concurrent Resource while keeping the ordinary candidate first in discovery order
	stubScoringReplies([{ score: 0.7, isUnsafe: false, relevanceExplanation: "The page compares evaluation methods." }])
	const sentQueries = stubConnectionPool(({ text }) =>
		text.startsWith('insert into "findings"') ? [["personal-finding", false, 0.8]] : [],
	)
	const considered: string[] = []
	const outcome = {
		...emptyReviewOutcome(),
		onResourceConsidered: async (url: string) => {
			considered.push(url)
		},
	}
	const ordinary = { ...tweetResource, id: "ordinary", url: "https://x.com/someone/status/2" }
	const personal = { ...tweetResource, id: "personal", personalSourceScoreBonus: 0.1 as const }
	const ranked = rankBySimilarity([
		{ resource: ordinary, embedding: [1], similarity: 1 },
		{ resource: personal, embedding: null, similarity: 0 },
	])
	const budget = { ...newBudget(), maxScoredResources: 1, limitDollars: MAX_SCORED_RESOURCE_DOLLARS / 2 }
	const reviewed = await fetchAndScoreResources(
		ranked.map(({ resource }) => resource),
		scoringScan,
		"topic-1",
		topicContext,
		outcome,
		budget,
		new Set(),
	)

	// only the queued personal candidate is scored and settled, with a real explanation and persisted score bonus
	expect(reviewed).toEqual(["personal"])
	expect(considered).toEqual([personal.url])
	expect(outcome.deferredCount).toBe(1)
	expect(scoringRequests.length).toBe(1)
	expect(outcome.keptFindings[0]?.relevanceExplanation).toBe("The page compares evaluation methods.")
	expect(sentQueries.find(({ text }) => text.startsWith('insert into "findings"'))?.text).toContain(
		'"personal_source_score_bonus"',
	)
})

test("a personal-source bonus cannot save a weak link from the normal max-results trim", () => {
	// neither personal nor custom provenance grants the bookmark or rating exemption
	const rows = [
		{ id: "ordinary", relevanceScore: 0.8, createdAt: new Date(0), isExempt: false },
		{
			id: "personal",
			relevanceScore: 0.2 + PERSONAL_SOURCE_SCORE_BONUS,
			createdAt: new Date(1),
			isExempt: false,
		},
	]
	expect(findingIdsToFilter(rows, 1)).toEqual(["personal"])
})

// a scoring rate limit and a rejection, as LiteLLM returns them
const RATE_LIMIT: ProxyFailure = { proxyStatus: 429, proxyBody: '{"error":{"message":"rate limited"}}' }
const REJECTION: ProxyFailure = { proxyStatus: 400, proxyBody: '{"error":{"message":"bad request"}}' }

// scores the tweet through the whole paid path on a budget, with instant waits, and returns what the review counted
async function scoreTweetWithWaits(
	budget = newBudget(),
): Promise<{ keptCount: number; failedCount: number; findingWriteCount: number; sleepCount: number }> {
	// the waits resolve at once, and Finding writes are counted
	const sleepSpy = spyOn(Bun, "sleep").mockResolvedValue(undefined)
	spyOn(console, "warn").mockImplementation(() => {})
	spyOn(console, "error").mockImplementation(() => {})
	const sentQueries = stubConnectionPool(({ text }) =>
		text.startsWith('insert into "findings"') ? [["finding-1", true, 0.5]] : [],
	)

	// run the paid path and count what it did
	const reviewOutcome = emptyReviewOutcome()
	await fetchAndScoreResources([tweetResource], scoringScan, "topic-1", topicContext, reviewOutcome, budget, new Set())
	return {
		keptCount: reviewOutcome.keptFindings.length,
		failedCount: reviewOutcome.failedCount,
		findingWriteCount: sentQueries.filter((sentQuery) => sentQuery.text.startsWith('insert into "findings"')).length,
		sleepCount: sleepSpy.mock.calls.length,
	}
}

test("a scoring rate limit followed by a success keeps the Finding and charges one call", async () => {
	// a clean score's charge to compare against
	stubScoringReplies([{ score: 0.3, isUnsafe: false, relevanceExplanation: "The update covers another topic." }])
	const cleanBudget = newBudget()
	await scoreTweetWithWaits(cleanBudget)

	// a 429, then the same score
	scoringRequests.length = 0
	stubScoringReplies([
		RATE_LIMIT,
		{ score: 0.3, isUnsafe: false, relevanceExplanation: "The update covers another topic." },
	])
	const reportErrorSpy = quietErrorReports()
	const budget = newBudget()
	const scoreTweetResult = await scoreTweetWithWaits(budget)

	// two calls, one sleep, one Finding, the clean charge, and no error report
	expect(scoringRequests.length).toBe(2)
	expect(scoreTweetResult).toMatchObject({ keptCount: 1, failedCount: 0, findingWriteCount: 1, sleepCount: 1 })
	expect(budget.stageCosts.scoringPremium).toBe(cleanBudget.stageCosts.scoringPremium)
	expect(reportErrorSpy).not.toHaveBeenCalled()
})

test("a scoring rate limit that outlasts the waits fails the Resource once and releases its reservation", async () => {
	// every attempt is rate limited
	stubScoringReplies([RATE_LIMIT])
	const reportErrorSpy = quietErrorReports()
	const budget = newBudget()
	const scoreTweetResult = await scoreTweetWithWaits(budget)

	// five attempts, four waits, one report, no Finding, and nothing left reserved or charged
	expect(scoringRequests.length).toBe(5)
	expect(scoreTweetResult).toMatchObject({ keptCount: 0, failedCount: 1, findingWriteCount: 0, sleepCount: 4 })
	expect(reportErrorSpy).toHaveBeenCalledTimes(1)
	expect(budget.reservedDollars).toBe(0)
	expect(budget.stageCosts.scoringPremium).toBe(0)
})

test("a rejected scoring request fails the Resource after one attempt", async () => {
	stubScoringReplies([REJECTION])
	const reportErrorSpy = quietErrorReports()
	const scoreTweetResult = await scoreTweetWithWaits()
	expect(scoringRequests.length).toBe(1)
	expect(scoreTweetResult).toMatchObject({ keptCount: 0, failedCount: 1, sleepCount: 0 })
	expect(reportErrorSpy).toHaveBeenCalledTimes(1)
})
