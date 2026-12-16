import { afterEach, beforeEach, expect, test } from "bun:test"
import { EMPTY_PLATFORM_DASHBOARD_SERIES } from "@carlnotes/contracts/platformDashboard"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { Hono } from "hono"
import { platformDashboardRoute, toPlatformDashboardPage } from "./platformDashboardRoute"

const app = new Hono().route("/api", platformDashboardRoute)
const initialFlag = Bun.env.PAGE_READS_EDGE_CACHED
// configure page reads for the test
beforeEach(() => {
	Bun.env.PAGE_READS_EDGE_CACHED = "true"
})
// restore the original flag
afterEach(() => {
	if (initialFlag === undefined) {
		delete Bun.env.PAGE_READS_EDGE_CACHED
	} else {
		Bun.env.PAGE_READS_EDGE_CACHED = initialFlag
	}
	// reset both stores
	restoreConnectionPool()
	restoreRedisClient()
})

test("empty windows have indexable self-canonical heads and a zero-count description", () => {
	for (const window of ["week", "day"] as const) {
		// build the empty page for each window
		const page = toPlatformDashboardPage(window, undefined, "https://test.invalid")
		expect(page.head.isIndexed).toBe(true)
		expect(page.head.canonicalUrl).toBe(`https://test.invalid/specials${window === "day" ? "/day" : ""}`)
		// check the summaries and structured data
		expect(page.aiSummary).toBeNull()
		expect(page.chartSummary).toBe(page.head.description)
		expect(page.head.jsonLd).toMatchObject({ itemListElement: [] })
		expect(page.summary.visitorCount).toBe(0)
	}
})

test("the page and its description name the current leading Topic until Carl’s note arrives", async () => {
	// publish the public chart before the writer finishes
	const summary = { visitorCount: 29, filmPlayCount: 12, podcastPlayCount: 51 }
	const series = {
		...EMPTY_PLATFORM_DASHBOARD_SERIES,
		bars: [{ itemId: "a", path: "/topics/a", title: "Night Trains", count: 7 }],
	}
	let aiSummary: string | null = null
	stubRedisClient()
	stubConnectionPool(({ text }) =>
		text.includes(" -> ") ? [[summary, aiSummary, "published", series]] : [["published", aiSummary]],
	)
	const read = async () => (await app.request("/api/platform-dashboard/week/page")).json()
	const pending = await read()
	expect(pending.aiSummary).toBeNull()
	expect(pending.paragraph).toBe(pending.chartSummary)
	expect(pending.chartSummary).toContain("“Night Trains” topped the list of topics with 7 visitors.")
	expect(pending.isAiSummaryPending).toBe(true)
	expect(pending.head.description).toBe(pending.chartSummary)

	// replace a cached fallback even when the chart version stays the same
	aiSummary = "I saw folks drop by from Berlin. Night Trains drew 7 visitors."
	const ready = await read()
	expect(ready.isAiSummaryPending).toBeUndefined()
	expect(ready.aiSummary).toBe(aiSummary)
	expect(ready.paragraph).toBe(aiSummary)
	expect(ready.chartSummary).toBeUndefined()
	expect(ready.head.description).toBe(aiSummary)
})

test("platform page and selection responses use window-specific cache tags and a public projection", async () => {
	const summary = { visitorCount: 12, filmPlayCount: 3, podcastPlayCount: 5 }
	const series = {
		...EMPTY_PLATFORM_DASHBOARD_SERIES,
		bars: Array.from({ length: 10 }, (_, i) => ({
			itemId: String(i),
			path: `/topics/${i}`,
			title: `Coffee & tea ${i}`,
			count: 10 - i,
		})),
	}
	stubRedisClient()
	const queries = stubConnectionPool(({ text }) =>
		text.includes(" -> ")
			? [[summary, "The public AI summary.", "published", series]]
			: [["published", "The public AI summary."]],
	)
	for (const window of ["week", "day"]) {
		const response = await app.request(`/api/platform-dashboard/${window}/page`)
		const page = await response.json()
		expect(page.head.description).toBe("The public AI summary.")
		expect(page.head.jsonLd.itemListElement.map((item: { position: number }) => item.position)).toEqual([
			1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
		])
		expect(page.head.jsonLd.itemListElement[0].url).toBe(
			new URL(series.bars[0]?.path ?? "", page.head.canonicalUrl).href,
		)
		expect(response.headers.get("cache-tag")).toContain(`dashboard:platformDashboard:${window}`)
	}
	expect(queries.some((query) => query.values.includes("topic"))).toBe(true)
	const withSession = await app.request("/api/platform-dashboard/day/page", {
		headers: { Cookie: "better-auth.session_token=fixture" },
	})
	expect(withSession.headers.get("cache-control")).toContain("private")
	expect((await withSession.json()).series).toEqual(series)
	expect((await app.request("/api/platform-dashboard/hour/page")).status).toBe(400)
})

test("a stale visitor copy cannot republish a withdrawn window's titles, counts or AI summary", async () => {
	const store = stubRedisClient()
	let withdrawn = false
	const summary = { visitorCount: 3, filmPlayCount: 0, podcastPlayCount: 0 }
	const series = {
		...EMPTY_PLATFORM_DASHBOARD_SERIES,
		bars: [{ itemId: "t", title: "Withdrawn title", path: "/topics/t", count: 3 }],
	}
	stubConnectionPool(({ text }) =>
		withdrawn
			? []
			: text.includes(" -> ")
				? [[summary, "Withdrawn AI summary", "before", series]]
				: [["before", "Withdrawn AI summary"]],
	)
	for (const window of ["week", "day"]) {
		expect((await (await app.request("/api/platform-dashboard/" + window + "/page")).json()).series.bars).toHaveLength(
			1,
		)
	}
	expect(store.size).toBeGreaterThan(0)
	withdrawn = true
	for (const window of ["week", "day"]) {
		for (const cookies of ["", "better-auth.session_token=owner", "better-auth.session_token=admin"]) {
			const response = await app.request("/api/platform-dashboard/" + window + "/page", {
				headers: { Cookie: cookies },
			})
			const page = await response.json()
			expect(page.version).toBe("empty")
			expect(page.summary.visitorCount).toBe(0)
			expect(page.head.jsonLd.itemListElement).toEqual([])
			expect(JSON.stringify(page)).not.toContain("Withdrawn")
		}
	}
	// The next request can reuse the fresh copy instead of repeatedly reading past a stale cache hit.
	expect(JSON.stringify([...store.values()])).not.toContain("Withdrawn")
})

test("each platform series includes its own AI summary or a fallback with the correct unit", async () => {
	// read one AI summary per selection from the same snapshot
	stubRedisClient()
	const notes = JSON.stringify({ topic: "Topic news.", video: "Film news.", audio: "Podcast news." })
	const summary = { visitorCount: 20, filmPlayCount: 2, podcastPlayCount: 6 }
	const series = {
		...EMPTY_PLATFORM_DASHBOARD_SERIES,
		bars: [{ itemId: "a", path: "/a", title: "Espresso", count: 2 }],
	}
	stubConnectionPool(({ text }) =>
		text.includes(" -> ") ? [[summary, notes, "current", series]] : [["current", notes]],
	)
	const read = async (choice: string) => (await app.request(`/api/platform-dashboard/day/${choice}`)).json()
	expect((await read("page")).head.description).toBe("Topic news.")
	expect((await read("video")).aiSummary).toBe("Film news.")
	expect((await read("audio")).aiSummary).toBe("Podcast news.")
	expect((await read("topicPost")).chartSummary).toBe("Yesterday, “Espresso” topped the list of posts with 2 visitors.")
})
