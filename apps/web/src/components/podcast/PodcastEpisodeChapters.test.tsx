// an inspection podcast episode's chapter list reads the shown chapters' Inspection Findings in one request, each row's
// thumbs read from it, rating or updating one row reads no other row, and a failed read lets each row read its own
import { afterEach, beforeEach, expect, test } from "bun:test"
import { configureApiClient } from "@carlnotes/client/apiClient"
import type { InspectionFinding } from "@carlnotes/contracts/inspectionFindings"
import type { PodcastEpisodeChapter } from "@carlnotes/contracts/podcast"
import {
	toPodcastEpisodeChapterFixture,
	toPodcastEpisodeFixture,
} from "@carlnotes/contracts/podcastEpisodeTestFixtures"
import { useInspectionFindingActions } from "@carlnotes/core/hooks/useInspectionFindingActions"
import { toStoryFindingsState } from "@carlnotes/core/lib/inspectionTopicPageStories"
import { PODCAST_STORY_FEED } from "@carlnotes/core/lib/podcastEpisodeStories"
import { act } from "react"
import { renderTestHook, waitForHook } from "@/lib/hookTestHarness"
import { PodcastEpisodeChapters } from "./PodcastEpisodeChapters"

// an inspection Topic's podcast episode of thirty chapters, each narrating its own Inspection Finding
const CHAPTER_COUNT = 30
const TOPIC_ID = "topic-1"
const STORY_FINDING = toStoryFindingsState().findings[0] as InspectionFinding
const CHAPTERS: PodcastEpisodeChapter[] = Array.from({ length: CHAPTER_COUNT }, (_, position) =>
	toPodcastEpisodeChapterFixture({
		position,
		title: `Chapter ${position + 1}`,
		inspectionFindingId: `finding-${position}`,
	}),
)
const PODCAST_EPISODE = toPodcastEpisodeFixture({ chapters: CHAPTERS, chapterCount: CHAPTER_COUNT })
const CHAPTER_TOPIC_FEED = {
	...PODCAST_STORY_FEED,
	topic: { ...PODCAST_STORY_FEED.topic, id: TOPIC_ID, inspectionKind: "performance" as const },
	topicFindings: [],
}

// the api requests sent, whether the chapters' read fails, and the fetch put back after each test
let requestUrls: string[]
let isChapterReadFailing: boolean
const originalFetch = globalThis.fetch

// an api that returns the findings of a read by ids, one finding read alone, and the finding a rating or an update
// returns
beforeEach(() => {
	requestUrls = []
	isChapterReadFailing = false
	configureApiClient({ apiBaseUrl: "", showError: () => {} })
	globalThis.fetch = (async (requestInput: RequestInfo | URL) => {
		// the read by ids, which fails if the test says so
		const requestUrl = String(requestInput)
		requestUrls.push(requestUrl)
		if (requestUrl.includes("/inspection-findings/by-id")) {
			const findingIds = new URL(requestUrl, "http://localhost").searchParams.get("ids")?.split(",") ?? []
			return isChapterReadFailing
				? Response.json({ error: "failed" }, { status: 500 })
				: Response.json({ findings: findingIds.map(toFinding) })
		}

		// a rating, an update, or one finding read alone
		const findingId = requestUrl.split("/inspection-findings/")[1]?.split("/")[0] ?? ""
		return Response.json({ finding: { ...toFinding(findingId), status: "fixedUnverified" } })
	}) as typeof fetch
})

// put the fetch back
afterEach(() => {
	globalThis.fetch = originalFetch
})

test("30 chapter rows read their findings in one request, and rating or updating one row reads no other row", async () => {
	// the expanded list, each row's thumbs from the one read of all thirty findings
	const expandedChaptersView = await renderChapters({ isExpanded: true })
	await waitForHook(() => toThumbsUpCount(expandedChaptersView.container) === CHAPTER_COUNT)
	expect(requestUrls).toHaveLength(1)
	expect(toReadFindingIds(requestUrls[0])).toHaveLength(CHAPTER_COUNT)

	// a rating sends the rating alone
	await act(async () => expandedChaptersView.read().rateFinding(toFinding("finding-0"), "up"))
	await act(async () => Bun.sleep(20))
	expect(requestUrls.slice(1).map(toRequestPath)).toEqual(["/finding-0/rating"])

	// an update sends the update alone, and no row reads its finding again
	await act(async () => expandedChaptersView.read().updateFinding("finding-1", { action: "markFixed" }))
	await act(async () => Bun.sleep(20))
	expect(requestUrls.slice(2).map(toRequestPath)).toEqual(["/finding-1/mark-fixed"])
	await expandedChaptersView.close()
})

test("a collapsed list reads its three shown chapters' findings, and a failed read lets each row read its own", async () => {
	// the collapsed list reads the three shown chapters' findings in one request
	const collapsedChaptersView = await renderChapters({ isExpanded: false })
	await waitForHook(() => toThumbsUpCount(collapsedChaptersView.container) === 3)
	expect(requestUrls.map(toReadFindingIds)).toEqual([["finding-0", "finding-1", "finding-2"]])
	await collapsedChaptersView.close()

	// a failed read of all thirty lets each row read its own finding
	requestUrls = []
	isChapterReadFailing = true
	const failedReadView = await renderChapters({ isExpanded: true })
	await waitForHook(() => toThumbsUpCount(failedReadView.container) === CHAPTER_COUNT)
	expect(requestUrls).toHaveLength(1 + CHAPTER_COUNT)
	await failedReadView.close()
})

// the chapter list of a reader who rates, with the updates and thumbs of the Topic's findings
function renderChapters({ isExpanded }: { isExpanded: boolean }) {
	return renderTestHook(
		() => useInspectionFindingActions({ topicId: TOPIC_ID }),
		() => (
			<PodcastEpisodeChapters
				podcastEpisode={PODCAST_EPISODE}
				playerChapterIndex={null}
				isExpanded={isExpanded}
				chapterTopicFeed={CHAPTER_TOPIC_FEED}
			/>
		),
	)
}

// the story finding under a chapter's id
function toFinding(findingId: string): InspectionFinding {
	return { ...STORY_FINDING, id: findingId }
}

// how many rows show their finding's thumbs
function toThumbsUpCount(container: HTMLElement): number {
	return container.querySelectorAll('[aria-label^="Thumbs up"]').length
}

// the ids a read by ids asks for, or none for another request
function toReadFindingIds(requestUrl = ""): string[] {
	return requestUrl.includes("/by-id") ? decodeURIComponent(requestUrl.split("ids=")[1] ?? "").split(",") : []
}

// a request's path after the Topic's findings
function toRequestPath(requestUrl: string): string {
	return requestUrl.split(`/topics/${TOPIC_ID}/inspection-findings`)[1] ?? requestUrl
}
