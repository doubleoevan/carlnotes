// the review's order around the paid stage, with every stage but the gate and the rank stubbed: the max-results filter
// runs after the scores are in. a page that a Scan scored against the same context before passes the gate
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import type { scans } from "@carlnotes/db/schema/scans"
import * as sharedComments from "@carlnotes/db/sharedComments"
import { newBudget } from "@carlnotes/models/scanBudget"
import * as telemetry from "@carlnotes/models/telemetry"
import { quietErrorReports } from "@carlnotes/server/monitoringTestFixtures"
import * as attach from "../attach"
import { toTestTopicMemory } from "../chat/topicMemoryTestFixtures"
import * as linkQueue from "../personalSources/linkQueue"
import * as scrape from "../scrape"
import * as topicMemorySelection from "../selectTopicMemories"
import * as dedupe from "./dedupe"
import * as resourceFetch from "./fetch"
import * as filter from "./filter"
import { reviewScan } from "./index"
import * as maxTopicFindings from "./maxTopicFindings"
import * as releasePageList from "./releasePageList"
import * as resourceScoring from "./resourceScoring"
import * as resourceTopicMemories from "./resourceTopicMemories"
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
	const reviewStages: string[] = []
	const resourcesToReview = resourceIds.map((resourceId) => ({
		...toTestResource(resourceId),
		url: `https://example.com/${resourceId}`,
		kind: "read" as const,
		embedding: unrelatedResourceIds.includes(resourceId) ? [0, 1] : [1, 0],
	}))

	// a Topic with no personal link, no Finding yet, and a context to review against
	const topicScanContext = { name: "Grinders", context: "Burr grinders." }
	const topicContextHash = topicContext.toReviewContextHash(topicScanContext)
	stubConnectionPool(({ text: reviewQueryText, values: queryParameters }) =>
		reviewQueryText.includes('from "filtered_findings"') && queryParameters.includes(topicContextHash)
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
	spyOn(resourceTopicMemories, "loadResourceTopicMemories").mockResolvedValue({
		topicMemoryPromptsByResourceId: new Map(),
		topicMemoryCount: 0,
	})
	spyOn(topicContext, "loadTopicContext").mockResolvedValue({
		...{ name: "Grinders", text: "Grinders", embedding: [1, 0], contextHash: "context-1", scoreText: "Grinders" },
	})

	// the selection returns every Resource, and the dedupe drops none
	spyOn(filter, "loadResourcesToReview").mockResolvedValue(resourcesToReview)
	spyOn(filter, "loadUrlSourcePageUrls").mockResolvedValue([])
	spyOn(dedupe, "dedupeResources").mockImplementation(async ({ relevantResources }) =>
		relevantResources.map((relevantResource) => relevantResource.resource),
	)

	// the two steps whose order the tests read
	spyOn(score, "fetchAndScoreResources").mockImplementation(
		async (resourcesToScore, _unusedTopicScan, _unusedTopicId, scanTopicContext) => {
			await scanTopicContext.loadTopicMemoryPrompts?.()
			reviewStages.push("score")
			return resourcesToScore.map((scoredResource) => scoredResource.id)
		},
	)

	// the filter removes nothing, and no recap is written
	spyOn(maxTopicFindings, "filterTopicFindings").mockImplementation(async () => {
		reviewStages.push("filter")
		return { keptFindingUrls: new Set<string>(), filteredFindingCount: 0 }
	})
	spyOn(summarize, "toTopicScanSummary").mockResolvedValue("")
	return reviewStages
}

test("a stop during Topic Memory selection leaves an empty batch without rejecting the Scan", async () => {
	const scanAbortController = new AbortController()
	const readTopicMemoriesSpy = spyOn(topicMemorySelection, "readTopicMemories").mockImplementation(async () => {
		scanAbortController.abort()
		return { status: "ready", topicMemoryGroups: [], isPartial: false }
	})
	// leave a second batch that must never start
	const batchResources = Array.from({ length: 65 }, (_unusedResource, resourceIndex) =>
		toTestResource(String(resourceIndex)),
	)
	const resourceTopicMemorySelection = await resourceTopicMemories.loadResourceTopicMemories({
		topicId: "topic",
		userId: "owner",
		scanId: "scan",
		resources: batchResources,
		relevantResources: [],
		stopSignal: scanAbortController.signal,
	})
	expect(readTopicMemoriesSpy).toHaveBeenCalledTimes(1)
	expect(resourceTopicMemorySelection).toEqual({ topicMemoryPromptsByResourceId: new Map(), topicMemoryCount: 0 })
})

test("the selection span describes delivered counts without any prompt or Resource keys", async () => {
	stubReviewStages(["first-page"])
	const traceStageSpy = spyOn(telemetry, "traceStage")
	const topicScan = { id: "scan", ownerId: "owner" } as typeof scans.$inferSelect
	await reviewScan(topicScan, "topic", [], [], newBudget())
	// inspect the metadata projection supplied to the real span
	const describeTopicMemorySelection = traceStageSpy.mock.calls.find(
		([reviewStageName]) => reviewStageName === "selectTopicMemories",
	)?.[3]
	const topicMemoryPromptsByResourceId = new Map([["opaque-id", "Private wording"]])
	expect(describeTopicMemorySelection?.({ topicMemoryPromptsByResourceId, topicMemoryCount: 3 })).toEqual({
		topicMemoryCount: 3,
	})
})

test("a scoring budget rejection releases the reservation and stops the Scan before a refill", async () => {
	stubReviewStages(["first-page", "second-page"])
	spyOn(score, "fetchAndScoreResources").mockRestore()
	const scanBudget = newBudget()
	scanBudget.maxScoredResources = 1
	const topicScan = { id: "scan", ownerId: "owner" } as typeof scans.$inferSelect
	// reach the paid step without a network request
	const fetchResourceSpy = spyOn(resourceFetch, "fetchResourceContent").mockResolvedValue({
		content: "first page",
		fetchOutcome: "fetched",
		isPageReadAgain: false,
	})
	const scoreBudgetRejection = Object.assign(new Error("Scoring budget exceeded"), {
		statusCode: 429,
		responseBody: JSON.stringify({
			error: { message: "Budget has been exceeded! Current cost: 3.008, Max budget: 3.0" },
		}),
	})
	// propagate the same rejection through the full review path
	spyOn(resourceScoring, "scoreResource").mockRejectedValue(scoreBudgetRejection)
	await expect(reviewScan(topicScan, "topic", [], [], scanBudget)).rejects.toBe(scoreBudgetRejection)
	expect(fetchResourceSpy).toHaveBeenCalledTimes(1)
	expect(scanBudget.reservedDollars).toBe(0)
})

test.each([1, 20])(
	"one remaining Scan slot reads Topic Memories once after %i failed fetches",
	async (failedFetchCount) => {
		// exhaust the mock failures before the first usable page
		const failedResourceIds = Array.from(
			{ length: failedFetchCount },
			(_unusedResource, resourceIndex) => `failed-page-${resourceIndex}`,
		)
		stubReviewStages([...failedResourceIds, "scored-page", "queued-page"])
		const resourceTopicMemoriesSpy = spyOn(resourceTopicMemories, "loadResourceTopicMemories")
		const scanBudget = newBudget()
		scanBudget.maxScoredResources = 1
		const topicScan = { id: "scan", ownerId: "owner" } as typeof scans.$inferSelect

		// exercise the real reservation, fetch accounting, and decision to refill the last slot
		spyOn(score, "fetchAndScoreResources").mockRestore()
		const scoreResourcesSpy = spyOn(score, "fetchAndScoreResources")
		quietErrorReports()
		spyOn(console, "error").mockImplementation(() => {})

		// fail before fetch accounting until the first usable page
		spyOn(resourceFetch, "fetchResourceContent").mockImplementation(async (resourceToFetch) => {
			if (resourceToFetch.id.startsWith("failed-page-")) {
				throw new Error("fetch failed")
			}
			return { content: "scored page", fetchOutcome: "fetched", isPageReadAgain: false }
		})
		// stop after scoring the first available page without writing a Finding
		const scoreResourceSpy = spyOn(resourceScoring, "scoreResource").mockResolvedValue({
			score: 0,
			relevanceExplanation: "",
			isUnsafe: true,
		})
		spyOn(resourceScoring, "markResourceSafety").mockResolvedValue(undefined)
		const reviewSummary = await reviewScan(topicScan, "topic", [], [], scanBudget)

		// check one paid score and a released reservation
		expect(scoreResourceSpy).toHaveBeenCalledTimes(1)
		expect(scoreResourceSpy.mock.calls[0]?.[0]).toBe("scored page")
		expect(scanBudget.fetchCounts.fetchedCount).toBe(1)
		expect(scanBudget.reservedDollars).toBe(0)
		expect(scoreResourcesSpy.mock.calls.map(([resourceBatch]) => resourceBatch.length)).toEqual(
			Array(failedFetchCount + 1).fill(1),
		)
		// retain the unscored page in the queue
		expect(resourceTopicMemoriesSpy).toHaveBeenCalledTimes(1)
		expect(
			resourceTopicMemoriesSpy.mock.calls[0]?.[0].resources.map((selectedResource) => selectedResource.id),
		).toEqual(["scored-page"])
		expect(reviewSummary.scoredResourceIds).toEqual([...failedResourceIds, "scored-page"])
		expect(reviewSummary.resourceIdsToScore).toContain("queued-page")
	},
)

test("twenty fetches without fallback text leave the last score for a usable page", async () => {
	// exercise the real snippet fallback without making a network request
	const emptyResourceIds = Array.from(
		{ length: 20 },
		(_unusedResource, unavailableResourceIndex) => `unavailable-${unavailableResourceIndex}`,
	)
	stubReviewStages([...emptyResourceIds, "usable", "queued"])
	spyOn(score, "fetchAndScoreResources").mockRestore()
	quietErrorReports()
	spyOn(console, "error").mockImplementation(() => {})
	const scrapeSpy = spyOn(scrape, "fetchContent").mockRejectedValue(new Error("unavailable"))
	// use a complete snippet on the first readable page
	const reviewResources = await filter.loadResourcesToReview({
		topicId: "topic",
		discoveredResources: [],
		topicContextHash: "context-1",
	})
	const usableResource = reviewResources.find((reviewResource) => reviewResource.id === "usable")
	if (!usableResource) {
		throw new Error("missing usable page")
	}
	usableResource.snippet = "Usable evidence"
	const topicMemorySelectionSpy = spyOn(resourceTopicMemories, "loadResourceTopicMemories")
	const scorePageSpy = spyOn(resourceScoring, "scoreResource").mockResolvedValue({
		score: 0,
		relevanceExplanation: "",
		isUnsafe: true,
	})
	spyOn(resourceScoring, "markResourceSafety").mockResolvedValue(undefined)
	// keep one page queued beyond the limit
	const scanBudget = newBudget()
	scanBudget.maxScoredResources = 1
	await reviewScan({ id: "scan", ownerId: "owner" } as typeof scans.$inferSelect, "topic", [], [], scanBudget)
	// charge the score for the usable snippet alone
	expect(scrapeSpy).toHaveBeenCalledTimes(21)
	expect(topicMemorySelectionSpy).toHaveBeenCalledTimes(1)
	expect(scorePageSpy).toHaveBeenCalledTimes(1)
	expect(scorePageSpy.mock.calls[0]?.[0]).toBe("Usable evidence")
	expect(scanBudget.fetchCounts.fetchedCount).toBe(1)
})

test("the max-results filter closes the review after the scores are in", async () => {
	const steps = stubReviewStages(["first-page", "second-page"])
	const scan = { id: "scan-1" } as typeof scans.$inferSelect
	const discoveredResources = [{ url: "https://example.com/first-page" }, { url: "https://example.com/second-page" }]

	// both pages reach the paid stage
	const reviewSummary = await reviewScan(
		scan,
		"topic-1",
		discoveredResources as Parameters<typeof reviewScan>[2],
		[],
		newBudget(),
	)
	expect(steps).toEqual(["score", "filter"])
	expect(reviewSummary.scoredResourceIds).toEqual(["first-page", "second-page"])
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

// code chose the pages of Open Source Releases, so nothing about them is ranked or compared again
test("a list of major versions gets a note for each place, and the next page takes the place of an unsafe page", async () => {
	stubReviewStages([], { unrelatedResourceIds: ["whisk"] })
	const listedPages = ["kettle", "whisk", "mug", "spoon"].map((packageKey, i) => ({
		resource: {
			...toTestResource(packageKey),
			url: `https://example.com/${packageKey}`,
			kind: "read" as const,
			embedding: [0, 1],
			packageRelease: { packageKey, packageVersion: "2.0.0", relevanceScore: 0.75 - i / 100, hasFinding: false },
		},
		shouldReviewPage: true,
		hasOutdatedFinding: false,
	}))
	spyOn(releasePageList, "loadReleasePageList").mockResolvedValue({ listedPages, maxTopicFindings: 2 })

	// the first page is unsafe
	const scoreResourcesSpy = spyOn(score, "fetchAndScoreResources").mockImplementation(
		async (resourcesToScore, _unusedTopicScan, _unusedTopicId, _unusedTopicContext, reviewOutcome) => {
			for (const { id, url } of resourcesToScore) {
				await reviewOutcome.onResourceConsidered?.(
					url,
					id === "kettle" ? { reviewOutcome: "rejected", reviewReason: "unsafe content" } : undefined,
				)
			}
			return resourcesToScore.map(({ id }) => id)
		},
	)
	const filterTopicFindingsSpy = spyOn(maxTopicFindings, "filterTopicFindings")
	const topicScan = { id: "scan-1" } as typeof scans.$inferSelect
	await reviewScan(topicScan, "topic-1", [], [], newBudget())
	expect(scoreResourcesSpy.mock.calls.map(([resourceBatch]) => resourceBatch.map(({ id }) => id))).toEqual([
		["kettle", "whisk"],
		["mug"],
	])

	// the unsafe page and the page without a place are not on the list that the filter gets
	expect(filterTopicFindingsSpy.mock.calls).toEqual([
		["topic-1", new Set(["https://example.com/whisk", "https://example.com/mug"]), []],
	])
	expect(filter.loadResourcesToReview).not.toHaveBeenCalled()
	expect(dedupe.dedupeResources).not.toHaveBeenCalled()
})

// a Scan that rediscovers only pages it already judged scores nothing and writes no recap, and still filters
test("a review with nothing to score still runs the filter, and writes no recap", async () => {
	const steps = stubReviewStages([])
	const scan = { id: "scan-1" } as typeof scans.$inferSelect
	const reviewSummary = await reviewScan(scan, "topic-1", [], [], newBudget())
	expect(steps).toEqual(["filter"])
	expect(reviewSummary).toMatchObject({ keptCount: 0, scanSummary: "", scoredResourceIds: [] })
})

test("sparse pages use only their own public text against the same memory read", async () => {
	// isolate two unrelated subjects without title, snippet or vectors
	const topicMemoryGroups = await topicMemorySelection.toSupportedTopicMemoryGroups([
		toTestTopicMemory("orchard", "Orchard adds irrigation."),
		toTestTopicMemory("boiler", "Boiler needs repairs."),
	])
	const readTopicMemoriesSpy = spyOn(topicMemorySelection, "readTopicMemories").mockResolvedValue({
		status: "ready",
		topicMemoryGroups,
		isPartial: false,
	})
	let pageTextTopicMemoryCount = 0
	const resourceTopicMemoriesResult = await resourceTopicMemories.loadResourceTopicMemories({
		onPageTextClaim: () => {
			pageTextTopicMemoryCount++
		},
		topicId: "topic",
		userId: "reader",
		scanId: "scan",
		resources: [toTestResource("fruit"), toTestResource("heat")],
		relevantResources: [],
	})
	// check the evidence after the pages finish in reverse order
	const heatBackground = resourceTopicMemoriesResult.matchPageText?.("heat", "Boiler repairs")
	const fruitBackground = resourceTopicMemoriesResult.matchPageText?.("fruit", "Orchard irrigation")
	// count the two claims delivered after selection
	expect(pageTextTopicMemoryCount).toBe(2)
	expect(heatBackground).toContain("Boiler needs repairs.")
	expect(heatBackground).not.toContain("Orchard")
	expect(fruitBackground).toContain("Orchard adds irrigation.")
	expect(fruitBackground).not.toContain("Boiler")
	expect(readTopicMemoriesSpy).toHaveBeenCalledTimes(1)
})

test("concurrent scorers share a single Topic Memory read for their batch", async () => {
	// keep all three pages eligible for scoring
	const resourceIds = ["first-page", "second-page", "third-page"]
	stubReviewStages(resourceIds)
	spyOn(score, "fetchAndScoreResources").mockRestore()
	// keep the read pending while the other pages become ready
	const topicMemorySelectionSpy = spyOn(resourceTopicMemories, "loadResourceTopicMemories").mockImplementation(
		async () => {
			await Bun.sleep(5)
			const topicMemoryPromptsByResourceId = new Map(
				resourceIds.map((resourceId) => [resourceId, `Evidence for ${resourceId}`]),
			)
			return { topicMemoryPromptsByResourceId, topicMemoryCount: resourceIds.length }
		},
	)
	// match each fetched page to its prompt by ID
	spyOn(resourceFetch, "fetchResourceContent").mockImplementation(async (resourceToFetch) => ({
		content: resourceToFetch.id,
		fetchOutcome: "fetched",
		isPageReadAgain: false,
	}))
	// inspect both inputs at the scoring boundary without saving a Finding
	const scoreResourceSpy = spyOn(resourceScoring, "scoreResource").mockResolvedValue({
		score: 0,
		relevanceExplanation: "",
		isUnsafe: true,
	})
	spyOn(resourceScoring, "markResourceSafety").mockResolvedValue(undefined)
	const topicScan = { id: "scan", ownerId: "owner" } as typeof scans.$inferSelect
	await reviewScan(topicScan, "topic", [], [], newBudget())

	// check the association by Resource ID regardless of completion order
	expect(topicMemorySelectionSpy).toHaveBeenCalledTimes(1)
	expect(scoreResourceSpy).toHaveBeenCalledTimes(resourceIds.length)
	for (const [resourceContent, , , , , topicMemoryPrompt] of scoreResourceSpy.mock.calls) {
		expect(topicMemoryPrompt).toBe(`Evidence for ${resourceContent}`)
	}
})
