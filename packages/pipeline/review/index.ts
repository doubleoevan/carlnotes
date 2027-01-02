// review turns a Scan's discovered Resources into topic findings

import { toChunks } from "@carlnotes/contracts/arrays"
import { db } from "@carlnotes/db"
import { findings, type scans } from "@carlnotes/db/schema/scans"
import { loadSharedCommentTexts } from "@carlnotes/db/sharedComments"
import { type Budget, canScoreResource, scoredResourcesCount } from "@carlnotes/models/scanBudget"
import { traceStage } from "@carlnotes/models/telemetry"
import { and, eq, inArray } from "drizzle-orm"
import { buildTopicScanContext } from "../attach"
import type { ResourceDiscovery } from "../ingest/ingester"
import { considerReviewLinks, loadPersonalSourcesReviewLinks, reviewLinkCallbacks } from "../personalSources/linkQueue"
import { dedupeResources } from "./dedupe"
import { gateResources, loadResourcesToReview, loadUrlSourcePageUrls, rankBySimilarity } from "./filter"
import { loadFilteredResourceIdsForContext } from "./filteredFindings"
import { filterTopicFindings } from "./maxTopicFindings"
import { isCarlNotesGeneratedContentUrl, isOwnTopicPageUrl } from "./ownTopicPages"
import { loadReleasePageList, toListedPageUrls, toNextResources, toResourcesToReview } from "./releasePageList"
import { loadResourceTopicMemories } from "./resourceTopicMemories"
import { fetchAndScoreResources } from "./score"
import { loadScoreExamplePages } from "./scoreExamplePages"
import { type ScannedSource, summarizeTopicScan, toTopicScanSummary } from "./summarize"
import { loadTopicContext, type TopicContext, toReviewContextHash } from "./topicContext"
import {
	countAddedOrFilteredFindings,
	countFilteredResources,
	emptyReviewOutcome,
	emptyReviewSummary,
	type ReviewSummary,
} from "./track"

export type { ReviewSummary } from "./track"

// a persisted Scan record
type Scan = typeof scans.$inferSelect

/**
 * Reviews a Scan's discovered Resources, writes Findings and returns the counts, outcome, and summary.
 * topicId is a parameter because a deleted topic clears the Scan row's own topic id.
 * The Budget already includes what ingestion spent, so review's limits read the Scan's whole spend.
 * litellmApiKey bills the review's model calls to the virtual key of the user that the Scan bills.
 */
export async function reviewScan(
	topicScan: Scan,
	topicId: string,
	discoveredResources: ResourceDiscovery[],
	scannedSources: ScannedSource[],
	scanBudget: Budget,
	litellmApiKey?: string,
	stopSignal?: AbortSignal,
): Promise<ReviewSummary> {
	// a Scan stopped during ingestion reaches the review already cancelled
	if (stopSignal?.aborted) {
		return emptyReviewSummary()
	}

	// drop the topic's own pages on CarlNotes
	discoveredResources = discoveredResources.filter(
		({ url: resourceUrl }) => !isOwnTopicPageUrl(resourceUrl, topicId) && !isCarlNotesGeneratedContentUrl(resourceUrl),
	)

	// read the topic's context once. its hash decides which Findings this Scan reviews again
	const personalSourcesReview = await loadPersonalSourcesReviewLinks({
		topicId,
		scanId: topicScan.id,
		discoveredResources,
	})
	discoveredResources = personalSourcesReview.discoveredResources
	const topicScanContext = await buildTopicScanContext({ topicId, purpose: "review" })
	const topicContextHash = toReviewContextHash(topicScanContext)

	// on Open Source Releases code chose the pages and their order, so nothing else is reviewed and no bonus counts
	const releasePageList = await loadReleasePageList({ topicId, discoveredResources, topicContextHash })
	const personalSourceScoreBonuses = releasePageList ? new Map() : personalSourcesReview.personalSourceScoreBonuses

	// select what this Scan has to review: never reviewed, reviewed against another context, or older content, a page
	// filtered before that an open place takes, and never one of the topic's own pages that an earlier Finding holds
	const resourcesToReview = (
		releasePageList
			? toResourcesToReview(releasePageList)
			: await loadResourcesToReview({
					topicId,
					discoveredResources,
					topicContextHash,
					personalSourceScoreBonuses,
				})
	)
		.filter(
			({ url: resourceUrl }) =>
				!isOwnTopicPageUrl(resourceUrl, topicId) && !isCarlNotesGeneratedContentUrl(resourceUrl),
		)
		.map((reviewResource) => ({
			...reviewResource,
			personalSourceScoreBonus: personalSourceScoreBonuses.get(reviewResource.url) ?? 0,
		}))
	// existing durable Findings already considered these links against this exact context or an explicit down rating
	const reviewUrls = new Set(resourcesToReview.map(({ url: resourceUrl }) => resourceUrl))
	await considerReviewLinks({
		topicId,
		scanId: topicScan.id,
		urls: [...personalSourcesReview.claimedUrls].filter((resourceUrl) => !reviewUrls.has(resourceUrl)),
	})
	// remember whether the review kept each page, for the filter at the end
	const isPageKeptByUrl = new Map<string, boolean>()
	const filterFindingsAfterReview = (reviewUrls: string[] = []): ReturnType<typeof filterTopicFindings> =>
		filterTopicFindings(topicId, toListedPageUrls(releasePageList, isPageKeptByUrl), reviewUrls)
	if (resourcesToReview.length === 0) {
		// filter anyway, so a lowered max topic findings takes effect even when a scan finds nothing new
		const { filteredFindingCount } = await filterFindingsAfterReview()
		return { ...emptyReviewSummary(), addedOrFilteredFindingCount: filteredFindingCount }
	}

	// the Resources read again from the topic's earlier findings, which no Source returned this Scan
	const discoveredUrls = new Set(discoveredResources.map((discoveredResource) => discoveredResource.url))
	const earlierFoundCount = resourcesToReview.filter((reviewResource) => !discoveredUrls.has(reviewResource.url)).length

	// the Resources the Topic already holds Findings for. they are in the feed, so they pass the gate and win a dedupe
	const resourceIdsToReview = resourcesToReview.map((reviewResource) => reviewResource.id)
	const topicResourceIds: string[] = []
	const filteredResourceIds: string[] = []
	for (const resourceIds of toChunks(resourceIdsToReview, 500)) {
		const topicResourceRows = await db
			.select({ resourceId: findings.resourceId })
			.from(findings)
			.where(and(eq(findings.topicId, topicId), inArray(findings.resourceId, resourceIds)))
		// Count only the pages the Scan will actually consider.
		topicResourceIds.push(...topicResourceRows.map((row) => row.resourceId))
		filteredResourceIds.push(...(await loadFilteredResourceIdsForContext({ topicId, topicContextHash, resourceIds })))
	}

	// the url Sources' own pages pass the gate and skip the dedupe, so the model reads a page the user picked
	const urlSourcePageUrls = new Set(await loadUrlSourcePageUrls(topicId))
	const urlSourcePageIds = new Set(
		resourcesToReview
			.filter((reviewResource) => urlSourcePageUrls.has(reviewResource.url))
			.map((reviewResource) => reviewResource.id),
	)

	// the Resources that pass the gate whatever they measure and rank ahead of the similarity-ranked candidates
	const priorityResourceIds = new Set([...topicResourceIds, ...urlSourcePageIds])

	// let a page that an earlier Scan scored against this same context pass the gate too. the embedding model returns a
	// slightly different vector for the same text on each call, which can move a page across the relevance threshold
	const gateExemptResourceIds = new Set(
		releasePageList ? resourceIdsToReview : [...priorityResourceIds, ...filteredResourceIds],
	)

	// the running totals for this review. each stage below traces as its own span with what it spent
	const reviewOutcome = emptyReviewOutcome()
	const linkReview = reviewLinkCallbacks(topicId, topicScan.id, personalSourcesReview.claimedUrls)
	reviewOutcome.flushDuplicateLinks = linkReview.flushDuplicateLinks
	reviewOutcome.onResourceConsidered = async (resourceUrl, resourceOutcome) => {
		// the review gives a reason for a page that it drops
		isPageKeptByUrl.set(resourceUrl, !resourceOutcome?.reviewReason)
		await linkReview.onResourceConsidered?.(resourceUrl, resourceOutcome)
	}

	// embed the topic's effective context once for the relevance gate.
	// the score prompt also reads the pages that the topic's users liked, bookmarked, or rated down
	if (stopSignal?.aborted) {
		return emptyReviewSummary()
	}
	const [scoreExamplePages, sharedCommentTexts] = await Promise.all([
		loadScoreExamplePages(topicId),
		loadSharedCommentTexts(topicId),
	])
	const topicContext = await loadTopicContext({
		topicScanContext,
		scoreExamplePages,
		sharedCommentTexts,
		budget: scanBudget,
		litellmApiKey,
		shouldEmbed: resourcesToReview.some((reviewResource) => !reviewResource.personalSourceScoreBonus),
	})

	// gate ordinary candidates by embedding while passing matched personal links directly to review
	const relevantResources = await traceStage(
		"embed-filter",
		scanBudget,
		() =>
			gateResources(
				resourcesToReview,
				topicContext,
				reviewOutcome,
				scanBudget,
				litellmApiKey,
				stopSignal,
				gateExemptResourceIds,
			),
		(relevantResources) => ({ toReviewCount: resourcesToReview.length, relevantCount: relevantResources.length }),
	)

	// dedupe personal links first, followed by priority Resources and remaining similarity-ranked candidates. the pages
	// of Open Source Releases are in their order already, and no two of them are about the same release
	const resourcesToScore = releasePageList
		? relevantResources.map(({ resource }) => resource)
		: await traceStage(
				"dedupe",
				scanBudget,
				() =>
					dedupeResources({
						topicId,
						relevantResources: rankBySimilarity(relevantResources, priorityResourceIds),
						candidateIds: resourceIdsToReview,
						reviewOutcome,
						urlSourcePageIds,
					}),
				(deduplicatedResources) => ({
					relevantCount: relevantResources.length,
					toScoreCount: deduplicatedResources.length,
				}),
			)

	// collect custom Source URLs so each Finding can receive the strongest applicable bonus
	const customSourceUrls = new Set(
		discoveredResources
			.filter(({ isFromCustomSource }) => isFromCustomSource)
			.map(({ url: resourceUrl }) => resourceUrl),
	)
	// reserve one slot per in-flight fetch and prepare a new batch only when failed fetches leave room
	const scoredResourceIds: string[] = []
	let resourceOffset = 0
	while (resourceOffset < resourcesToScore.length && canScoreResource(scanBudget, stopSignal)) {
		const remainingResourceCount = scanBudget.maxScoredResources - scoredResourcesCount(scanBudget)

		// on Open Source Releases a page waits until a place is free for it
		const waitingResources = resourcesToScore.slice(resourceOffset)
		const nextResources = toNextResources({ releasePageList, waitingResources, isPageKeptByUrl })
		const resourceBatch = nextResources.slice(0, remainingResourceCount)
		resourceOffset += resourceBatch.length
		if (resourceBatch.length === 0) {
			break
		}
		// share one read across concurrent scorers and skip batches where every fetch failed
		let pageTextTopicMemoryCount = 0
		let batchTopicMemories: ReturnType<typeof loadResourceTopicMemories> | undefined
		const loadTopicMemoryPrompts: NonNullable<TopicContext["loadTopicMemoryPrompts"]> = async () => {
			batchTopicMemories ??= traceStage(
				"selectTopicMemories",
				scanBudget,
				() =>
					loadResourceTopicMemories({
						onPageTextClaim: () => {
							pageTextTopicMemoryCount++
						},
						topicId,
						userId: topicScan.ownerId,
						scanId: topicScan.id,
						resources: resourceBatch,
						relevantResources,
						stopSignal,
					}),
				({ topicMemoryCount }) => ({ topicMemoryCount }),
			)
			// rank a page without useful metadata on its public text from this same read
			const { topicMemoryPromptsByResourceId, matchPageText } = await batchTopicMemories
			return {
				get: (resourceId, pageText) =>
					topicMemoryPromptsByResourceId.get(resourceId) ??
					(pageText ? matchPageText?.(resourceId, pageText) : undefined),
			}
		}
		// fetch and score the surviving Resources under the Scan's limits
		const completedResourceIds = await traceStage(
			"score",
			scanBudget,
			() =>
				fetchAndScoreResources(
					resourceBatch,
					topicScan,
					topicId,
					{ ...topicContext, loadTopicMemoryPrompts },
					reviewOutcome,
					scanBudget,
					customSourceUrls,
					litellmApiKey,
					stopSignal,
				),
			(scoredBatchResourceIds) => ({
				toScoreCount: resourceBatch.length,
				scoredCount: scoredBatchResourceIds.length,
				pageTextTopicMemoryCount,
			}),
		)
		// leave deferred Resources in the queue once a reservation cannot be obtained
		scoredResourceIds.push(...completedResourceIds)
		if (completedResourceIds.length < resourceBatch.length) {
			break
		}
	}

	// count this scan's new findings, then keep only the topic's top maxTopicFindings
	const newFindingCount = reviewOutcome.keptFindings.filter((topicFinding) => topicFinding.isNew).length
	const { keptFindingUrls, filteredFindingCount } = await filterFindingsAfterReview(
		reviewOutcome.keptFindings.map(({ url }) => url),
	)
	reviewOutcome.keptFindings = reviewOutcome.keptFindings.filter((topicFinding) =>
		keptFindingUrls.has(topicFinding.url),
	)

	// count the findings this scan added and kept, plus the existing findings the filter removed
	const keptNewFindingCount = reviewOutcome.keptFindings.filter((topicFinding) => topicFinding.isNew).length
	const addedOrFilteredFindingCount = countAddedOrFilteredFindings({
		newFindingCount,
		keptNewFindingCount,
		filteredFindingCount,
	})

	// summarize the scan, unless the user stopped it
	const scanSummary = stopSignal?.aborted
		? ""
		: await traceStage(
				"scan-report",
				scanBudget,
				() =>
					toTopicScanSummary(topicScan.id, () =>
						summarizeTopicScan(topicContext, reviewOutcome, scannedSources, scanBudget, litellmApiKey),
					),
				(scanReport) => ({ isReportWritten: scanReport.length > 0 }),
			)

	// merge the totals into the summary that the Scan records. the caller reads spend and fetch counts off the Budget
	return {
		keptCount: reviewOutcome.keptFindings.length,
		filteredCount: countFilteredResources(reviewOutcome),
		earlierFoundCount,
		addedOrFilteredFindingCount,
		scanSummary,
		resourceIdsToScore: resourcesToScore.map((resourceToScore) => resourceToScore.id),
		scoredResourceIds,
	}
}
