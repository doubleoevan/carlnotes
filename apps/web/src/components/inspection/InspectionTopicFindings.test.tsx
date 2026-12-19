import { expect, test } from "bun:test"
import { configureApiClient } from "@carlnotes/client/apiClient"
import { toTopicPath } from "@carlnotes/contracts/seo"
import {
	InspectionReadmeBadge,
	type InspectionReadmeBadgeElements,
} from "@carlnotes/core/components/InspectionReadmeBadge"
import {
	INSPECTION_REPORT_CARD_STORY_READS,
	INSPECTION_REPORT_CARD_STORY_TOPIC,
} from "@carlnotes/core/lib/inspectionReportCardStories"
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router"
import { act } from "react"
import { renderWithRouter } from "@/components/chat/renderWithRouter"
import { renderTestHook, waitForHook } from "@/lib/hookTestHarness"
import { INSPECTION_README_BADGE_ELEMENTS, InspectionTopicFindings } from "./InspectionTopicSection"

// The same feed row must work before and after the visibility observer runs.
const INSPECTION_FEED_TOPIC = {
	...INSPECTION_REPORT_CARD_STORY_TOPIC,
	canRate: false,
	lastScanAt: null,
	latestPodcastEpisode: null,
}

test("an inspection in the server-rendered feed links to its Topic without waiting for JavaScript", async () => {
	const inspectionFeedRowHtml = await renderWithRouter(<InspectionTopicFindings topic={INSPECTION_FEED_TOPIC} />)
	expect(inspectionFeedRowHtml).toContain(`href="${toTopicPath(INSPECTION_FEED_TOPIC)}"`)
	expect(inspectionFeedRowHtml).not.toContain("Steeping")
})

test("the Topics feed offers Report even when the reader has no open issues or export access", async () => {
	// The report exists independently of which issues match the current filters.
	const originalFetch = globalThis.fetch
	const requests: string[] = []
	configureApiClient({ apiBaseUrl: "", showError: () => {} })
	globalThis.fetch = (async (input: RequestInfo | URL) => {
		// Serve the real report and issue clients in the order React Query requests them.
		const path = String(input)
		requests.push(path)
		return Response.json(
			path.endsWith("/inspection-report-card?areas=1")
				? INSPECTION_REPORT_CARD_STORY_READS.visitor
				: { findings: [], counts: null, nextCursor: null, findingCount: 0 },
		)
	}) as typeof fetch
	try {
		// Mount the actual feed adapter and shared report control.
		const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() })
		await router.load()
		const view = await renderTestHook(
			() => null,
			() => (
				<RouterContextProvider router={router}>
					<InspectionTopicFindings topic={INSPECTION_FEED_TOPIC} />
				</RouterContextProvider>
			),
		)
		try {
			// The default button is the same highlighted control the inspection page uses.
			await waitForHook(() => view.container.textContent?.includes("Report") ?? false)
			expect(view.container.textContent).not.toContain("Export prompt")
			expect(requests.some((path) => path.includes("pageSize=5"))).toBe(true)
			expect(requests.filter((path) => path.endsWith("/inspection-report-card?areas=1"))).toHaveLength(1)
		} finally {
			await view.close()
		}
	} finally {
		globalThis.fetch = originalFetch
	}
})

test("a mounted badge replaces pending with the refreshed report and stays visible on invite and private Topics", async () => {
	// render the dialog inline so the test can read the shared copy without a portal
	const elements: InspectionReadmeBadgeElements = {
		...INSPECTION_README_BADGE_ELEMENTS,
		Frame: ({ description, children }) => (
			<div>
				{description}
				{children}
			</div>
		),
	}

	// keep the badge mounted through the first inspection
	const topic = { ...INSPECTION_REPORT_CARD_STORY_TOPIC, visibility: "public" as const }
	const view = await renderTestHook(
		(): { score: number | null | undefined; visibility: "public" | "invite" | "private" } => ({
			score: null,
			visibility: "public",
		}),
		({ score, visibility }) => (
			<InspectionReadmeBadge topic={{ ...topic, visibility }} elements={elements} score={score} />
		),
	)
	try {
		// check the inline SVG and the fallback image path
		const readInspectionBadgeImageUrl = (): string =>
			decodeURIComponent(view.container.querySelector("img")?.getAttribute("src") ?? "")
		expect(view.container.querySelector("button")?.getAttribute("aria-label")).toBe("Open Performance badge options")
		expect(readInspectionBadgeImageUrl()).toContain(">pending</text>")
		await view.render(() => ({ score: undefined, visibility: "public" }))
		expect(readInspectionBadgeImageUrl()).toBe("/badge/story-topic.svg")
		await view.render(() => ({ score: 88.42, visibility: "public" }))
		expect(readInspectionBadgeImageUrl()).toContain(">88.42%</text>")
		expect(readInspectionBadgeImageUrl()).toContain('fill="#95991a"')

		// changing the page audience keeps the same public badge and copy options
		for (const visibility of ["invite", "private"] as const) {
			await view.render(() => ({ score: 88.42, visibility }))
			expect(readInspectionBadgeImageUrl()).toContain(">88.42%</text>")
			expect(view.container.querySelector("button")?.getAttribute("aria-label")).toBe("Open Performance badge options")
		}

		// sharing the badge links to the same gated Topic page
		await act(async () => view.container.querySelector("button")?.click())
		expect(view.container.textContent).toContain("Anyone with the badge URL")
		expect(view.container.textContent).toContain(
			"[![performance](https://carlnotes.com/badge/story-topic.svg)](https://carlnotes.com/topics/story-topic/bean-market-performance-inspection?ref=inspection-badge)",
		)
	} finally {
		await view.close()
	}
})
