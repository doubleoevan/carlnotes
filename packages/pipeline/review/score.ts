// the paid stages: fetch each Resource, score it against the topic context, and write its Finding

import { discardPersonalSourceScores } from "@carlnotes/db/personalSourceScores"
import type { scans } from "@carlnotes/db/schema/scans"
import { FIRECRAWL_COST_PER_FETCH, premiumModelCost, toEstimatedTokens } from "@carlnotes/models/budget"
import { isBudgetRejection, SCORE_OUTPUT_TOKENS } from "@carlnotes/models/models"
import { loadPromptFragment } from "@carlnotes/models/prompts/fragment"
import {
	type Budget,
	canScoreResource,
	releaseScanSpend,
	reserveScanSpend,
	toFetchCountField,
} from "@carlnotes/models/scanBudget"
import { writingCost } from "@carlnotes/models/writingModels"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import { toPositiveInteger } from "@carlnotes/server/envSettings"
import { reportError } from "@carlnotes/server/monitoring"
import { settleFaviconFetches } from "../favicons"
import { toPrivateReviewError } from "../personalSources/reviewContext"
import { TOPIC_MEMORY_PROMPT_BYTE_LIMIT } from "../topicMemoryPrompt"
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

// Reserve one paid fetch and one full score at the largest allowed input.
export const MAX_SCORED_RESOURCE_DOLLARS =
	FIRECRAWL_COST_PER_FETCH +
	premiumModelCost({
		inputTokens: toEstimatedTokens(MAX_SCORE_PROMPT_CHARS) + TOPIC_MEMORY_PROMPT_BYTE_LIMIT,
		outputTokens: MAX_SCORE_OUTPUT_TOKENS,
	})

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
	resourceToScore: Resource,
	topicScan: Scan,
	topicId: string,
	topicContext: TopicContext,
	scanBudget: Budget,
	customSourceUrls: ReadonlySet<string>,
	litellmApiKey?: string,
	stopSignal?: AbortSignal,
): Promise<ResourceOutcome> {
	// defer the Resource once the Scan hits its scored-resource limit, once its spent and reserved dollars reach the
	// dollar limit, or once the user stops the Scan
	const reservedResourceDollars = toScoredResourceReservation(topicContext.personalSources?.length ?? 0)
	if (!canScoreResource(scanBudget, stopSignal) || !reserveScanSpend(scanBudget, reservedResourceDollars)) {
		return { status: "deferred" }
	}

	let reviewStage: "fetch" | "score" | "save" = "fetch"
	try {
		// leave the last score available when a fetch returns no usable page or snippet
		const {
			content: resourceContent,
			fetchOutcome,
			isPageReadAgain,
		} = await fetchResourceContent(resourceToScore, scanBudget)
		const hasResourceText = !!resourceContent.trim()
		// Keep a deferred page's relevance exemption if cancellation interrupts the shared read.
		reviewStage = "score"
		const topicMemoryPrompts = hasResourceText ? await topicContext.loadTopicMemoryPrompts?.() : undefined
		if (stopSignal?.aborted) {
			return { status: "deferred" }
		}
		// Retire the filtered Finding only for a completed no-text rejection or a page ready to score.
		await deleteFilteredFinding(topicId, resourceToScore.id)
		if (!hasResourceText) {
			await discardRejectedScores(topicContext, topicId, resourceToScore.id)
			if (fetchOutcome !== "fetched") {
				scanBudget.fetchCounts[toFetchCountField(fetchOutcome)]++
			}
			return { status: "filtered", reason: "no text to score" }
		}

		// count a score only when the worker can start it
		scanBudget.fetchCounts[toFetchCountField(fetchOutcome)]++
		// send only the evidence selected for this Resource
		const scoredResource = await scoreResource(
			resourceContent,
			topicContext.scoreText,
			scanBudget,
			litellmApiKey,
			topicContext.personalSources,
			topicMemoryPrompts?.get(resourceToScore.id, resourceContent),
			resourceToScore.packageRelease && (await loadPromptFragment("scan-review-major-release")),
			resourceToScore.id,
		)
		// Keep a private safety judgment out of the public Resource record.
		if (!topicContext.personalSourcesVersions) {
			await markResourceSafety(resourceToScore.id, scoredResource.isUnsafe)
		}

		// a rejected score ends here, and a kept one is saved as a Finding
		const scoreRejection = toScoreRejection(scoredResource, Boolean(topicContext.personalSources?.length))
		if (scoreRejection) {
			await discardRejectedScores(topicContext, topicId, resourceToScore.id)
			return scoreRejection
		}
		reviewStage = "save"
		const upsertFindingResult = await upsertFinding({
			scan: topicScan,
			topicId,
			resource: resourceToScore,
			// code gave a page about a major version its score
			score: resourceToScore.packageRelease?.relevanceScore ?? scoredResource.score,
			relevanceExplanation: scoredResource.relevanceExplanation,
			topicContextHash: toReviewedContextHash(topicContext, isPageReadAgain),
			isFromCustomSource: customSourceUrls.has(resourceToScore.url),
			personalSourceScoreBonus: resourceToScore.personalSourceScoreBonus,
			personalSources: topicContext.personalSources,
			annotations: scoredResource.annotations,
		})

		// the kept outcome includes the feed-facing details that the report cites
		const keptTopicFinding = {
			title: resourceToScore.title,
			url: resourceToScore.url,
			// the stored score with its source bonus and the explanation from the scoring call
			relevanceScore: upsertFindingResult.relevanceScore,
			relevanceExplanation: scoredResource.relevanceExplanation,
			isNew: upsertFindingResult.isNew,
		}
		return { status: "kept", finding: keptTopicFinding }
	} catch (reviewStageError) {
		return handleReviewFailure({
			reviewStageError,
			reviewStage,
			resource: resourceToScore,
			hasPrivateSources: !!topicContext.personalSourcesVersions,
		})
	} finally {
		// what the Resource spent was charged as it ran, so its reservation ends however the paid section ended
		releaseScanSpend(scanBudget, reservedResourceDollars)
	}
}

// A completed private review has no remaining work, even when it yields no Finding.
async function discardRejectedScores(context: TopicContext, topicId: string, resourceId: string): Promise<void> {
	if (context.personalSources?.length) {
		await discardPersonalSourceScores(topicId, resourceId)
	}
}

type HandleReviewFailureOptions = {
	reviewStageError: unknown
	reviewStage: "fetch" | "score" | "save"
	resource: Resource
	hasPrivateSources: boolean
}

// keep private source content out of errors and propagate budget rejections to the Scan
function handleReviewFailure({
	reviewStageError,
	reviewStage,
	resource: failedResource,
	hasPrivateSources,
}: HandleReviewFailureOptions): ResourceOutcome {
	// propagate budget rejections to the whole Scan
	if (isBudgetRejection(reviewStageError)) {
		if (hasPrivateSources) {
			throw toPrivateReviewError(reviewStageError)
		}
		throw reviewStageError
	}

	// redact private review errors before reporting them
	const reviewError = hasPrivateSources
		? new Error(`${toPrivateReviewError(reviewStageError).message} (${reviewStage})`)
		: reviewStageError
	// report the failed Resource review
	console.error(`review failed for resource ${failedResource.id}`, reviewError)
	reportError(reviewError, "score", { resourceId: failedResource.id, url: failedResource.url })
	return { status: "failed" }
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
function toScoredResourceReservation(personalSourceSenderCount: number): number {
	if (personalSourceSenderCount === 0) {
		return MAX_SCORED_RESOURCE_DOLLARS
	}

	// one fetch and one private score for each sender
	return (
		FIRECRAWL_COST_PER_FETCH +
		personalSourceSenderCount *
			writingCost("personalScore", {
				inputTokens: 30_000 + TOPIC_MEMORY_PROMPT_BYTE_LIMIT,
				outputTokens: SCORE_OUTPUT_TOKENS,
			})
	)
}
