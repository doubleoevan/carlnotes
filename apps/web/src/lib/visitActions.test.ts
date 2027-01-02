import { expect, mock, test } from "bun:test"
import { useSearchResult } from "@carlnotes/core/hooks/useSearchResult"
import { configureVisitActions, useVisitAction, visitAction, visitPageAction } from "@carlnotes/core/lib/visitActions"
import { act } from "react"
import { renderTestHook } from "./hookTestHarness"
import { captureVisitEvent } from "./visitAnalytics"

test("a result title and the first opening of a Topic popup report the selection", async () => {
	// mount the shared row hook in the web client
	const captureVisitSpy = mock((_eventName: string, _eventFields?: object) => {})
	configureVisitActions(captureVisitSpy)
	const searchResultView = await renderTestHook(() => useSearchResult("topic", 2))
	try {
		// press the title and open the popup twice without closing it
		searchResultView.read().trackOpen()
		await act(async () => searchResultView.read().onPress?.())
		await act(async () => searchResultView.read().popup.onOpenChange(true))

		// count a title and one opening without including search text
		const expectedSearchSelection: [string, { kind: string; rank: number }] = [
			"visit_search_result_opened",
			{ kind: "topic", rank: 2 },
		]
		expect(captureVisitSpy.mock.calls).toEqual([expectedSearchSelection, expectedSearchSelection])
	} finally {
		// restore the browser sender and unmount the hook
		configureVisitActions(captureVisitEvent)
		await searchResultView.close()
	}
})

test("shared search, Specials and Inspection presentations count once, without the local key", async () => {
	// capture the shared actions before the first result arrives
	const captureVisitSpy = mock((_eventName: string, _eventFields?: object) => {})
	configureVisitActions(captureVisitSpy)
	let presentationKey: string | null = null

	// mount all three actions with the same local key
	const visitActionView = await renderTestHook(() => {
		useVisitAction("visit_search_run", presentationKey, { resultCount: 0 })
		useVisitAction("visit_inspection_report_card_viewed", presentationKey)
		useVisitAction("visit_platform_dashboard_viewed", presentationKey, { window: "week" })
	})
	try {
		// repeat a settled presentation to check for duplicate events
		expect(captureVisitSpy).not.toHaveBeenCalled()
		presentationKey = "private"
		await visitActionView.render()
		await visitActionView.render()

		// check the measured zero and exclude the local key
		expect(captureVisitSpy).toHaveBeenCalledTimes(3)
		expect(captureVisitSpy.mock.calls[0]).toEqual(["visit_search_run", { resultCount: 0 }])
		expect(JSON.stringify(captureVisitSpy.mock.calls)).not.toContain("private")

		// avoid counting a nested page as a section selection, or an offer of a Topic Transfer as an invite
		visitPageAction("/topics/private/topic")
		visitPageAction("/teams/specials")
		visitPageAction("/invite/transfer-private")
		expect(captureVisitSpy).toHaveBeenCalledTimes(3)

		// count a selection at the section root
		visitPageAction("/topics")
		expect(captureVisitSpy.mock.calls.at(-1)?.[0]).toBe("visit_topic_section_selected")

		// keep playback available when the sender fails
		configureVisitActions(() => {
			throw Error("offline")
		})
		expect(() => visitAction("visit_recent_updates_video_played")).not.toThrow()
	} finally {
		// restore the browser sender and unmount the hook
		configureVisitActions(captureVisitEvent)
		await visitActionView.close()
	}
})
