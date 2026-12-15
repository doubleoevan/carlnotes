import { expect, mock, test } from "bun:test"
import { configureVisitActions } from "@carlnotes/core/lib/visitActions"
import { act } from "react"
import { renderTestHook } from "@/lib/hookTestHarness"
import { captureVisitEvent } from "@/lib/visitAnalytics"
import { CopyLinkOption, POST_PLATFORM_TARGETS, SEND_TARGETS, ShareTargetOptions } from "./ShareOptions"

test("enabled share rows record one fixed destination, disabled rows and re-renders record none", async () => {
	const captureShareEvent = mock((_visitEvent: string, _eventProperties?: object) => {})
	configureVisitActions(captureShareEvent)
	const shareTargets = [...POST_PLATFORM_TARGETS, ...SEND_TARGETS]
	try {
		const shareOptionsView = await renderTestHook(
			() => false,
			(isSharingEnabled) => (
				<>
					<ShareTargetOptions
						isEnabled={isSharingEnabled}
						reason="unavailable"
						encodedUrl="private"
						encodedTitle="private"
						shareTargets={shareTargets}
					/>
					<CopyLinkOption label="Copy RSS" isCopied={false} onCopy={() => {}} />
				</>
			),
		)
		try {
			// Prevent any actual navigation to the destination.
			for (const disabledShareButton of shareOptionsView.container.querySelectorAll<HTMLButtonElement>(
				"[aria-disabled]",
			)) {
				await act(async () => disabledShareButton.click())
			}
			expect(captureShareEvent).not.toHaveBeenCalled()
			await shareOptionsView.render(() => true)
			for (const shareMenuRow of shareOptionsView.container.querySelectorAll<HTMLElement>("a,button")) {
				shareMenuRow.addEventListener("click", (clickEvent) => clickEvent.preventDefault())
				await act(async () => shareMenuRow.click())
			}
			await shareOptionsView.render()
			expect(captureShareEvent.mock.calls).toEqual(
				["x_com", "bluesky", "linkedin", "reddit", "text", "email", "rss"].map((shareTarget) => [
					"visit_share_row_selected",
					{ row: shareTarget },
				]),
			)
		} finally {
			await shareOptionsView.close()
		}
	} finally {
		configureVisitActions(captureVisitEvent)
	}
})
