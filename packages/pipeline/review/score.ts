// the paid stages: fetch each Resource, score it against the topic context with tiered models, and write its Finding

import type { scans } from "@carlnotes/db/schema/scans"
import {
	CHEAP_COST_PER_MILLION_TOKENS,
	FIRECRAWL_COST_PER_FETCH,
	premiumModelCost,
	toEstimatedTokens,
	tokenCost,
} from "@carlnotes/models/budget"
import { isBudgetRejection, SCORE_OUTPUT_TOKENS } from "@carlnotes/models/models"
import {
	type Budget,
	canScoreResource,
	releaseScanSpend,
	reserveScanSpend,
	toFetchCountField,
} from "@carlnotes/models/scanBudget"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { toPositiveInteger } from "@carlnotes/server/envSettings"
import { reportError } from "@carlnotes/server/monitoring"
import { settleFaviconFetches } from "../favicons"
import { toPrivateReviewError } from "../personalSources/reviewContext"
import { fetchResourceContent } from "./fetch"
import type { Resource } from "./filter"
import { deleteFilteredFinding } from "./filteredFindings"
import {
	MAX_SCORE_OUTPUT_TOKENS,
	MAX_SCORE_PROMPT_CHARS,
	markResourceSafety,
	type ScoredResource,
	scoreResource,
} from "./resourceScoring"
import { upsertFinding } from "./saveFinding"
import type { TopicContext } from "./topicContext"
import { type ResourceOutcome, type ReviewOutcome, trackOutcomes } from "./track"

// how many resources the paid fetch-and-scoring section works concurrently
export const REVIEW_CONCURRENCY = toPositiveInteger(Bun.env.REVIEW_CONCURRENCY, 4)

// the largest cost of one Resource's paid section: a paid fetch, then a cheap and a premium score of the largest prompt
const MAX_SCORE_TOKENS = toEstimatedTokens(MAX_SCORE_PROMPT_CHARS) + MAX_SCORE_OUTPUT_TOKENS
export const MAX_SCORED_RESOURCE_DOLLARS =
	FIRECRAWL_COST_PER_FETCH +
	tokenCost(MAX_SCORE_TOKENS, CHEAP_COST_PER_MILLION_TOKENS) +
	premiumModelCost({ inputTokens: MAX_SCORE_TOKENS - MAX_SCORE_OUTPUT_TOKENS, outputTokens: MAX_SCORE_OUTPUT_TOKENS })

// an empty public evidence selection settles this link without producing a Finding or retrying the paid call
function toScoreRejection(
	score: ScoredResource,
	needsPublicEvidence: boolean,
): Extract<ResourceOutcome, { status: "filtered" }> | null {
	if (score.isUnsafe) {
		return { status: "filtered", reason: "unsafe content" }
	}
	return needsPublicEvidence && !score.relevanceExplanation.trim()
		? { status: "filtered", reason: "below relevance threshold" }
		: null
}

// a persisted Scan record
type Scan = typeof scans.$inferSelect

/**
 * Fetch and score the Resources concurrently, writing a Finding for each one that gets bought.
 */
export async function fetchAndScoreResources(
	resourcesToScore: Resource[],
	scan: Scan,
	topicId: string,
	topicContext: TopicContext,
	reviewOutcome: ReviewOutcome,
	budget: Budget,
	customSourceUrls: ReadonlySet<string>,
	litellmApiKey?: string,
	stopSignal?: AbortSignal,
): Promise<string[]> {
	// each Resource reserves its largest cost before it starts
	const paidOutcomes = await runWithConcurrency(resourcesToScore, REVIEW_CONCURRENCY, async (resource) => {
		// settle only completed review decisions, preserving failed and budget-deferred queue work
		const outcome = await fetchAndScoreResource(
			resource,
			scan,
			topicId,
			topicContext,
			budget,
			customSourceUrls,
			litellmApiKey,
			stopSignal,
		)
		if (outcome.status === "kept" || outcome.status === "filtered") {
			await reviewOutcome.onResourceConsidered?.(resource.url, {
				reviewOutcome: outcome.status === "filtered" && outcome.reason === "no text to score" ? "rejected" : "scored",
				...(outcome.status === "filtered" ? { reviewReason: outcome.reason } : {}),
			})
		}
		return outcome
	})
	for (const paidOutcome of paidOutcomes) {
		trackOutcomes(reviewOutcome, paidOutcome)
	}

	// the icons fetched beside the scores are stored before the stage ends
	await settleFaviconFetches()

	// the Resources this stage scored, which the limit did not defer
	return resourcesToScore
		.filter((_, index) => paidOutcomes[index]?.status !== "deferred")
		.map((resource) => resource.id)
}

// the paid stages for one Resource: fetch its content, score it, and write the Finding
async function fetchAndScoreResource(
	resource: Resource,
	scan: Scan,
	topicId: string,
	topicContext: TopicContext,
	budget: Budget,
	customSourceUrls: ReadonlySet<string>,
	litellmApiKey?: string,
	stopSignal?: AbortSignal,
): Promise<ResourceOutcome> {
	// defer the Resource once the Scan hits its scored-resource limit, once its spent and reserved dollars reach the
	// dollar limit, or once the user stops the Scan
	const reservedDollars = toScoredResourceReservation(topicContext.personalSources?.length ?? 0)
	if (!canScoreResource(budget, stopSignal) || !reserveScanSpend(budget, reservedDollars)) {
		return { status: "deferred" }
	}

	let reviewStage: "fetch" | "score" | "save" = "fetch"
	try {
		// delete the page's filtered finding as its paid work starts, so a page that ends with no Finding holds no place on
		// a later Scan. a deferred page keeps the row, which lets it pass the relevance gate again
		await deleteFilteredFinding(topicId, resource.id)

		// get the content by reuse, revalidation, or a paid fetch, then increment the FetchOutcome
		const { content, fetchOutcome, isPageReadAgain } = await fetchResourceContent(resource, budget)
		budget.fetchCounts[toFetchCountField(fetchOutcome)]++

		// a Resource that resolved to no text at all, an episode with no transcript and no show notes, is dropped here
		if (!content.trim()) {
			return { status: "filtered", reason: "no text to score" }
		}

		// score the content, then drop a Resource that a scoring call judged unsafe without writing its Finding
		reviewStage = "score"
		const scoredResource = await scoreResource(
			content,
			topicContext.scoreText,
			budget,
			litellmApiKey,
			topicContext.personalSources,
			topicContext.topicMemoryPrompt,
		)
		if (!topicContext.personalSourcesVersions) {
			await markResourceSafety(resource.id, scoredResource.isUnsafe)
		}

		// a rejected score ends here, and a kept one is saved as a Finding
		const rejection = toScoreRejection(scoredResource, Boolean(topicContext.personalSources?.length))
		if (rejection) {
			return rejection
		}
		reviewStage = "save"
		const upsertFindingResult = await upsertFinding({
			scan,
			topicId,
			resource,
			score: scoredResource.score,
			relevanceExplanation: scoredResource.relevanceExplanation,
			topicContextHash: toReviewedContextHash(topicContext, isPageReadAgain),
			isFromCustomSource: customSourceUrls.has(resource.url),
			personalSourceScoreBonus: resource.personalSourceScoreBonus,
			personalSources: topicContext.personalSources,
			annotations: scoredResource.annotations,
		})

		// the kept outcome includes the feed-facing details that the report cites
		const keptFinding = {
			title: resource.title,
			url: resource.url,
			// the stored score with its source bonus and the explanation from the scoring call
			relevanceScore: upsertFindingResult.relevanceScore,
			relevanceExplanation: scoredResource.relevanceExplanation,
			isNew: upsertFindingResult.isNew,
		}
		return { status: "kept", finding: keptFinding }
	} catch (error) {
		// a spent budget ends the whole Scan. every Resource left would meet the same rejection
		if (isBudgetRejection(error)) {
			if (topicContext.personalSourcesVersions) {
				throw toPrivateReviewError(error)
			}
			throw error
		}

		// private model failures cannot expose their request through logs or monitoring
		const reviewError = topicContext.personalSourcesVersions
			? new Error(`${toPrivateReviewError(error).message} (${reviewStage})`)
			: error
		// this Resource was paid for and produced nothing, so it is worth alerting on
		console.error(`review failed for resource ${resource.id}`, reviewError)
		reportError(reviewError, "score", { resourceId: resource.id, url: resource.url })
		return { status: "failed" }
	} finally {
		// what the Resource spent was charged as it ran, so its reservation ends however the paid section ended
		releaseScanSpend(budget, reservedDollars)
	}
}

// the context hash that a Finding records: none for a Finding scored on its snippet after a fetch that failed for a
// reason other than the page itself, so the next Scan that finds the page reads it again
function toReviewedContextHash(topicContext: TopicContext, isPageReadAgain: boolean): string | null {
	return isPageReadAgain ? null : topicContext.contextHash
}

/**
 * Reserves one Resource's largest cost inside the Scan's budget and returns true, or returns false once the Scan's
 * scored-resource limit is reached, its spent and reserved dollars reach its dollar limit, or the user stops it.
 * A true result is released with releaseScanSpend once the Resource's paid section ends.
 */
export function reserveScoredResource(budget: Budget, stopSignal?: AbortSignal): boolean {
	return canScoreResource(budget, stopSignal) && reserveScanSpend(budget, MAX_SCORED_RESOURCE_DOLLARS)
}

// reserve bounded prompt input and one annotation output allowance for each sender
function toScoredResourceReservation(senderCount: number): number {
	if (senderCount === 0) {
		return MAX_SCORED_RESOURCE_DOLLARS
	}

	// one fetch and one premium call for each sender
	return (
		FIRECRAWL_COST_PER_FETCH +
		senderCount * premiumModelCost({ inputTokens: 30_000, outputTokens: SCORE_OUTPUT_TOKENS })
	)
}
