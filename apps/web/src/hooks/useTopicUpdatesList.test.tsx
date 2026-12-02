// a news list's state: the window and the page, the cursor a later page passes back, opening and closing, and the two
// events with the list's place
import { afterEach, expect, test } from "bun:test"
import { configureApiClient } from "@carlnotes/client/apiClient"
import type { AnalyticsEventProperties } from "@carlnotes/contracts/analyticsEvents"
import { useTopicUpdatesList } from "@carlnotes/core/hooks/useTopicUpdatesList"
import { toTopicUpdatesStoryPage } from "@carlnotes/core/lib/topicUpdatesStories"
import { act } from "react"
import { renderTestHook, waitForHook } from "@/lib/hookTestHarness"

// restore transport and release each hook's query client
const originalFetch = globalThis.fetch
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
	for (const close of cleanups.splice(0)) {
		await close()
	}
	globalThis.fetch = originalFetch
	configureApiClient({ apiBaseUrl: "", showError: console.error })
})

// a list over a stubbed api that returns the story's page a request names, with the urls it read and the events sent
async function renderTopicUpdatesList(profileUserId: string | null): Promise<{
	harness: Awaited<ReturnType<typeof renderTestHook<ReturnType<typeof useTopicUpdatesList>>>>
	requestUrls: string[]
	events: [string, AnalyticsEventProperties][]
}> {
	const requestUrls: string[] = []
	const events: [string, AnalyticsEventProperties][] = []
	configureApiClient({ apiBaseUrl: "https://test.example", showError: () => undefined })
	globalThis.fetch = ((input: RequestInfo | URL) => {
		requestUrls.push(String(input))
		const pageNumber = Number(new URL(String(input)).searchParams.get("page"))
		return Promise.resolve(Response.json(toTopicUpdatesStoryPage(pageNumber)))
	}) as typeof fetch

	// the list as a signed-in user reads it
	const harness = await renderTestHook(() =>
		useTopicUpdatesList({
			profileUserId,
			userId: "user-evan",
			captureVisitEvent: (event, properties) => events.push([event, properties]),
		}),
	)
	cleanups.push(harness.close)
	await waitForHook(() => harness.read().topicUpdatesPage !== undefined)
	return { harness, requestUrls, events }
}

test("the home's list starts at the week's first page, and another page passes the window's cursor back", async () => {
	const { harness, requestUrls, events } = await renderTopicUpdatesList(null)
	expect(harness.read()).toMatchObject({ window: "week", pageNumber: 1, pageCount: 7, isExpanded: true })
	expect(requestUrls).toEqual(["https://test.example/api/home/topic-updates?window=week&page=1"])

	// the third page reads with the cursor the first page returned, and reports the page
	await act(async () => harness.read().openPage(3))
	await waitForHook(() => harness.read().topicUpdatesPage?.newsEvents[0]?.id === "story-row-10")
	expect(requestUrls.at(-1)).toBe("https://test.example/api/home/topic-updates?window=week&page=3&cursor=story-cursor")
	expect(events).toEqual([["social_news_page_open", { place: "home", page: 3 }]])
})

test("a profile's list reports its window change with the window, the place, and the profile's user id", async () => {
	const { harness, requestUrls, events } = await renderTopicUpdatesList("user-roastfan")
	await act(async () => harness.read().openPage(2))
	await act(async () => harness.read().selectWindow("day"))
	await waitForHook(() => requestUrls.some((requestUrl) => requestUrl.includes("window=day")))

	// the chosen window starts at its first page with no cursor of the week's, and reads the profile's news
	expect(harness.read()).toMatchObject({ window: "day", pageNumber: 1 })
	expect(requestUrls.at(-1)).toBe(
		"https://test.example/api/profiles/user-roastfan/topic-updates?window=day&page=1&audience=user",
	)
	expect(events).toEqual([
		["social_news_page_open", { place: "profile", profileUserId: "user-roastfan", page: 2 }],
		["social_news_window_change", { place: "profile", profileUserId: "user-roastfan", window: "day" }],
	])
})

test("the heading closes and opens the list, and choosing a window opens a closed one", async () => {
	const { harness, events } = await renderTopicUpdatesList(null)
	await act(async () => harness.read().toggle())
	expect(harness.read().isExpanded).toBe(false)

	// a window chosen while the list is closed opens it, and a second press of the heading closes it again
	await act(async () => harness.read().selectWindow("hour"))
	expect(harness.read()).toMatchObject({ isExpanded: true, window: "hour" })
	await act(async () => harness.read().toggle())
	expect(harness.read().isExpanded).toBe(false)
	expect(events.map(([event]) => event)).toEqual(["social_news_window_change"])
})

test("refreshing the first page opens the window beyond its previous cursor", async () => {
	const { harness, requestUrls } = await renderTopicUpdatesList(null)
	await act(async () => harness.client.invalidateQueries({ queryKey: ["news"] }))
	expect(requestUrls).toHaveLength(2)
	expect(requestUrls[1]).toBe("https://test.example/api/home/topic-updates?window=week&page=1")
})

test("a refreshed first page gives every subsequent page the new cursor while preserving navigation", async () => {
	// Hold the second page of the refreshed list so its loading state can be checked.
	let firstCursor = "original"
	const secondPage = Promise.withResolvers<ReturnType<typeof toTopicUpdatesStoryPage>>()
	const requested: [number, string | undefined][] = []
	const harness = await renderTestHook(() =>
		useTopicUpdatesList({
			profileUserId: null,
			userId: "reader",
			captureVisitEvent: () => {},
			loadTopicUpdatesPage: async ({ page, cursor }) => {
				requested.push([page, cursor])
				return page === 2 && cursor === "refreshed"
					? secondPage.promise
					: { ...toTopicUpdatesStoryPage(page), cursor: cursor ?? firstCursor }
			},
		}),
	)
	cleanups.push(harness.close)
	await waitForHook(() => harness.read().topicUpdatesPage?.cursor === "original")

	// Visit two later pages, then refresh page one while the reader stays on page three.
	await act(async () => harness.read().openPage(2))
	await waitForHook(() => harness.read().topicUpdatesPage?.newsEvents[0]?.id === "story-row-5")
	await act(async () => harness.read().openPage(3))
	await waitForHook(() => harness.read().topicUpdatesPage?.newsEvents[0]?.id === "story-row-10")
	firstCursor = "refreshed"
	await act(async () => harness.client.invalidateQueries({ queryKey: ["news", null, "reader", "week", 1] }))
	await waitForHook(() => harness.read().topicUpdatesPage?.cursor === "refreshed")
	expect(harness.read().pageNumber).toBe(3)

	// Revisiting page two may show page three while loading, but must never return the cached original rows.
	await act(async () => harness.read().openPage(2))
	expect(harness.read().topicUpdatesPage?.cursor).toBe("refreshed")
	expect(requested).toEqual([
		[1, undefined],
		[2, "original"],
		[3, "original"],
		[1, undefined],
		[3, "refreshed"],
		[2, "refreshed"],
	])
	await act(async () => secondPage.resolve({ ...toTopicUpdatesStoryPage(2), cursor: "refreshed" }))
	await waitForHook(() => harness.read().topicUpdatesPage?.newsEvents[0]?.id === "story-row-5")
})

test("switching profiles opens the new profile's first page", async () => {
	const { harness, requestUrls } = await renderTopicUpdatesList("first-profile")
	await act(async () => harness.read().openPage(7))
	await act(async () => harness.read().toggle())

	// A different profile with the same audience starts at its first page.
	await harness.render(() =>
		useTopicUpdatesList({
			profileUserId: "second-profile",
			userId: "user-evan",
			captureVisitEvent: () => {},
		}),
	)
	await waitForHook(() => harness.read().topicUpdatesPage !== undefined)
	expect(harness.read()).toMatchObject({ pageNumber: 1, isExpanded: true })
	expect(requestUrls.filter((url) => url.includes("second-profile"))).toEqual([
		"https://test.example/api/profiles/second-profile/topic-updates?window=week&page=1&audience=user",
	])
})

test("a signed-in reader's visitor preview keeps the visitor's finding marks", async () => {
	const { harness } = await renderTopicUpdatesList("profile")
	await harness.render(() =>
		useTopicUpdatesList({
			profileUserId: "profile",
			userId: "user-evan",
			audience: "visitor",
			captureVisitEvent: () => {},
		}),
	)
	await waitForHook(() => harness.read().topicUpdatesPage !== undefined)

	// A signed-in write matches only the cached page that actually contains the reader's marks.
	const pages = harness.client.getQueryCache().findAll({ queryKey: ["news", "profile"] })
	expect(pages.map((query) => [query.queryKey[5], query.meta?.userId])).toEqual([
		["user", "user-evan"],
		["visitor", null],
	])
})

test("no event holds text", async () => {
	const { harness, events } = await renderTopicUpdatesList("user-roastfan")
	await act(async () => harness.read().openPage(2))
	await act(async () => harness.read().selectWindow("hour"))
	const propertyNames = events.flatMap(([, properties]) => Object.keys(properties))
	expect(new Set(propertyNames)).toEqual(new Set(["place", "profileUserId", "window", "page"]))
})

test("a late Team window cannot restore its Play button over the selected window", async () => {
	const week = { ...toTopicUpdatesStoryPage(1), hasRecentUpdatesVideo: true, recentUpdatesVideoAnchor: "week-anchor" }
	const day = Promise.withResolvers<typeof week>()
	const hour = { ...week, hasRecentUpdatesVideo: false, recentUpdatesVideoAnchor: undefined }
	const harness = await renderTestHook(() =>
		useTopicUpdatesList({
			profileUserId: null,
			teamId: "team",
			userId: null,
			firstPage: week,
			loadTopicUpdatesPage: async ({ window }) => (window === "day" ? day.promise : hour),
			captureVisitEvent: () => {},
		}),
	)
	cleanups.push(harness.close)
	expect(harness.read().hasRecentUpdatesVideo).toBe(true)
	// Switching windows drops the cached week’s availability immediately.
	await act(async () => harness.read().selectWindow("day"))
	expect(harness.read().hasRecentUpdatesVideo).toBe(false)
	await act(async () => harness.read().selectWindow("hour"))
	await waitForHook(
		() => harness.read().topicUpdatesPage === hour || harness.read().topicUpdatesPage?.hasRecentUpdatesVideo === false,
	)
	await act(async () => day.resolve({ ...week, recentUpdatesVideoAnchor: "day-anchor" }))
	expect(harness.read()).toMatchObject({ window: "hour", hasRecentUpdatesVideo: false })
})
