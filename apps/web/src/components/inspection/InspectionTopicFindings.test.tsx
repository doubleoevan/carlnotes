import { expect, test } from "bun:test"
import { configureApiClient } from "@carlnotes/client/apiClient"
import { InspectionReadmeBadge } from "@carlnotes/core/components/InspectionReadmeBadge"
import {
	INSPECTION_REPORT_CARD_STORY_READS,
	INSPECTION_REPORT_CARD_STORY_TOPIC,
} from "@carlnotes/core/lib/inspectionReportCardStories"
import { renderTestHook, waitForHook } from "@/lib/hookTestHarness"
import { INSPECTION_README_BADGE_ELEMENTS, InspectionTopicFindings } from "./InspectionTopicSection"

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
			path.endsWith("/inspection-report-card")
				? INSPECTION_REPORT_CARD_STORY_READS.visitor
				: { findings: [], counts: null, nextCursor: null, findingCount: 0 },
		)
	}) as typeof fetch
	try {
		// Mount the actual feed adapter and shared report control.
		const topic = {
			...INSPECTION_REPORT_CARD_STORY_TOPIC,
			canRate: false,
			lastScanAt: null,
			latestPodcastEpisode: null,
		}
		const view = await renderTestHook(
			() => null,
			() => <InspectionTopicFindings topic={topic} />,
		)
		try {
			// The default button is the same highlighted control the inspection page uses.
			await waitForHook(() => view.container.textContent?.includes("Report") ?? false)
			expect(view.container.textContent).not.toContain("Export prompt")
			expect(requests.some((path) => path.includes("pageSize=5"))).toBe(true)
			expect(requests.filter((path) => path.endsWith("/inspection-report-card"))).toHaveLength(1)
		} finally {
			await view.close()
		}
	} finally {
		globalThis.fetch = originalFetch
	}
})

test("a mounted badge replaces pending with the refreshed report and hides when access changes", async () => {
	// keep the badge mounted through the first inspection
	const topic = { ...INSPECTION_REPORT_CARD_STORY_TOPIC, visibility: "public" as const }
	const view = await renderTestHook(
		(): { score: number | null | undefined; visibility: "public" | "invite" } => ({
			score: null,
			visibility: "public",
		}),
		({ score, visibility }) => (
			<InspectionReadmeBadge
				topic={{ ...topic, visibility }}
				elements={INSPECTION_README_BADGE_ELEMENTS}
				score={score}
			/>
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
		await view.render(() => ({ score: 88.42, visibility: "invite" }))
		expect(view.container.querySelector("button")).toBeNull()
	} finally {
		await view.close()
	}
})
