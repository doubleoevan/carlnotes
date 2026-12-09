import { expect, test } from "bun:test"
import { configureApiClient } from "@carlnotes/client/apiClient"
import type { PodcastEpisodeChapter } from "@carlnotes/contracts/podcast"
import { PodcastEpisodeChapterStatus } from "@carlnotes/core/components/PodcastEpisodeChapterStatus"
import { useInspectionFindingActions } from "@carlnotes/core/hooks/useInspectionFindingActions"
import { toStoryFindingsState } from "@carlnotes/core/lib/inspectionTopicPageStories"
import { act } from "react"
import { renderTestHook, waitForHook } from "@/lib/hookTestHarness"

test("the player and table follow the same issue edit without reading each chapter separately", async () => {
	// start with the status from the episode so only the edit makes a request
	const inspectionFinding = toStoryFindingsState().findings[0]
	if (!inspectionFinding) {
		throw new Error("Missing inspection finding")
	}
	const chapter: PodcastEpisodeChapter = {
		title: "Issue",
		position: 0,
		findingId: null,
		sourceUrl: "",
		faviconPath: null,
		rating: null,
		startSeconds: 0,
		endSeconds: 60,
		inspectionFindingId: inspectionFinding.id,
		inspectionFindingStatus: "open",
	}
	const overview = { ...chapter, inspectionFindingId: null }

	// return the updated Inspection Finding from the edit request
	const originalFetch = globalThis.fetch
	const requests: string[] = []
	configureApiClient({ apiBaseUrl: "", showError: () => {} })
	globalThis.fetch = (async (input: RequestInfo | URL) => {
		requests.push(String(input))
		return Response.json({ finding: { ...inspectionFinding, status: "fixedUnverified" } })
	}) as typeof fetch
	try {
		// render the same linked chapter in the compact player and the table
		const view = await renderTestHook(
			() => useInspectionFindingActions({ topicId: "topic" }),
			() => (
				<>
					<PodcastEpisodeChapterStatus topicId="topic" chapter={overview} />
					<PodcastEpisodeChapterStatus topicId="topic" chapter={chapter} shouldAppendSeparator />
					<PodcastEpisodeChapterStatus topicId="topic" chapter={chapter} />
				</>
			),
		)
		try {
			// one edit updates both labels and leaves the overview blank
			expect(view.container.textContent).toBe("Open · Open")
			await act(async () => view.read().updateFinding(inspectionFinding.id, { action: "markFixed" }))
			await waitForHook(() => view.container.textContent === "Fix marked · Fix marked")
			expect(requests).toHaveLength(1)
			expect(requests[0]).toEndWith("/mark-fixed")
		} finally {
			await view.close()
		}
	} finally {
		globalThis.fetch = originalFetch
	}
})
