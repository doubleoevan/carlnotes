// the review's order around the paid stage, with every stage but the gate and the rank stubbed: a page's filtered
// finding is deleted just before the page goes to the model, and the max-results filter runs after the scores are in.
// a page that a Scan scored against the same context before passes the gate
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import type { scans } from "@carlnotes/db/schema/scans"
import * as sharedComments from "@carlnotes/db/sharedComments"
import { newBudget } from "@carlnotes/models/scanBudget"
import * as attach from "../attach"
import * as linkQueue from "../personalSources/linkQueue"
import * as topicMemoryPrompt from "../topicMemoryPrompt"
import * as dedupe from "./dedupe"
import * as filter from "./filter"
import * as filteredFindings from "./filteredFindings"
import { reviewScan } from "./index"
import * as maxTopicFindings from "./maxTopicFindings"
import { toTestResource } from "./reviewTestFixtures"
import * as score from "./score"
import * as scoreExamplePages from "./scoreExamplePages"
import * as summarize from "./summarize"
import * as topicContext from "./topicContext"

// put the pool and every spy back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// the Resources whose stored vector shares nothing with the Topic's context, and the Resources whose Finding the limit
// removed after a Scan scored them against that context
type StubReviewStagesOptions = { unrelatedResourceIds?: string[]; filteredResourceIds?: string[] }

// stub the stages around the gate and the rank of a review that finds the given Resources worth scoring, and return
// the steps in the order they ran
function stubReviewStages(
	resourceIds: string[],
	{ unrelatedResourceIds = [], filteredResourceIds = [] }: StubReviewStagesOptions = {},
): string[] {
	// the Resources with their stored vectors, so the gate measures them with no model call
	const steps: string[] = []
	const resourcesToReview = resourceIds.map((id) => ({
		...toTestResource(id),
		url: `https://example.com/${id}`,
		kind: "read" as const,
		embedding: unrelatedResourceIds.includes(id) ? [0, 1] : [1, 0],
	}))

	// a Topic with no personal link, no Finding yet, and a context to review against
	const topicScanContext = { name: "Grinders", context: "Burr grinders." }
	const topicContextHash = topicContext.toReviewContextHash(topicScanContext)
	stubConnectionPool(({ text, values }) =>
		text.includes('from "filtered_findings"') && values.includes(topicContextHash)
			? filteredResourceIds.map((filteredResourceId) => [filteredResourceId])
			: [],
	)

	// the personal links pass the discovered Resources through
	spyOn(linkQueue, "loadPersonalSourcesReviewLinks").mockImplementation(async ({ discoveredResources }) => ({
		discoveredResources,
		personalSourceScoreBonuses: new Map(),
		claimedUrls: new Set(),
	}))
	spyOn(attach, "buildTopicScanContext").mockResolvedValue(topicScanContext)

	// what the score prompt reads beside the context
	spyOn(scoreExamplePages, "loadScoreExamplePages").mockResolvedValue({
		likedOrBookmarkedPages: [],
		ratedDownPages: [],
	})
	spyOn(sharedComments, "loadSharedCommentTexts").mockResolvedValue([])
	spyOn(topicMemoryPrompt, "loadTopicMemoryPrompt").mockResolvedValue("")
	spyOn(topicContext, "loadTopicContext").mockResolvedValue({
		...{ name: "Grinders", text: "Grinders", embedding: [1, 0], contextHash: "context-1", scoreText: "Grinders" },
	})

	// the selection returns every Resource, and the dedupe drops none
	spyOn(filter, "loadResourcesToReview").mockResolvedValue(resourcesToReview)
	spyOn(filter, "loadUrlSourcePageUrls").mockResolvedValue([])
	spyOn(dedupe, "dedupeResources").mockImplementation(async ({ relevantResources }) =>
		relevantResources.map((relevantResource) => relevantResource.resource),
	)

	// the three steps whose order the tests read
	spyOn(filteredFindings, "deleteFilteredFindings").mockImplementation(async (_topicId, deletedResourceIds) => {
		steps.push(`delete the filtered findings of ${deletedResourceIds.join(", ")}`)
	})
	spyOn(score, "fetchAndScoreResources").mockImplementation(async (resourcesToScore) => {
		steps.push("score")
		return resourcesToScore.map((resource) => resource.id)
	})

	// the filter removes nothing, and no recap is written
	spyOn(maxTopicFindings, "filterTopicFindings").mockImplementation(async () => {
		steps.push("filter")
		return { keptFindingUrls: new Set<string>(), filteredFindingCount: 0 }
	})
	spyOn(summarize, "toTopicScanSummary").mockResolvedValue("")
	return steps
}

// a page judged again that ends with no Finding must leave no filtered finding, so the row goes before the paid stage
test("a page's filtered finding is deleted just before the paid stage, and the filter closes the review", async () => {
	const steps = stubReviewStages(["held-page", "new-page"])
	const scan = { id: "scan-1" } as typeof scans.$inferSelect
	const discoveredResources = [{ url: "https://example.com/held-page" }, { url: "https://example.com/new-page" }]

	// both pages reach the paid stage
	const reviewSummary = await reviewScan(
		scan,
		"topic-1",
		discoveredResources as Parameters<typeof reviewScan>[2],
		[],
		newBudget(),
	)
	expect(steps).toEqual(["delete the filtered findings of held-page, new-page", "score", "filter"])
	expect(reviewSummary.scoredResourceIds).toEqual(["held-page", "new-page"])
})

// two pages measure below the relevance threshold. the one that a Scan scored against this same context goes back to the
// model behind the better match, and the new one is dropped
test("a page scored against the same context before passes the gate, and still ranks by its similarity", async () => {
	stubReviewStages(["filtered-page", "unrelated-page", "relevant-page"], {
		unrelatedResourceIds: ["filtered-page", "unrelated-page"],
		filteredResourceIds: ["filtered-page"],
	})
	const scan = { id: "scan-1" } as typeof scans.$inferSelect
	const reviewSummary = await reviewScan(scan, "topic-1", [], [], newBudget())
	expect(reviewSummary.scoredResourceIds).toEqual(["relevant-page", "filtered-page"])
})

// a Scan that rediscovers only pages it already judged scores nothing and writes no recap, and still filters
test("a review with nothing to score still runs the filter, and writes no recap", async () => {
	const steps = stubReviewStages([])
	const scan = { id: "scan-1" } as typeof scans.$inferSelect
	const reviewSummary = await reviewScan(scan, "topic-1", [], [], newBudget())
	expect(steps).toEqual(["filter"])
	expect(reviewSummary).toMatchObject({ keptCount: 0, scanSummary: "", scoredResourceIds: [] })
})
