import { expect, test } from "bun:test"
import { configureApiClient } from "@carlnotes/client/apiClient"
import {
	INSPECTION_REPORT_CARD_STORY_READS,
	INSPECTION_REPORT_CARD_STORY_TOPIC,
} from "@carlnotes/core/lib/inspectionReportCardStories"
import { renderTestHook, waitForHook } from "@/lib/hookTestHarness"
import { InspectionTopicFindings } from "./InspectionTopicSection"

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
