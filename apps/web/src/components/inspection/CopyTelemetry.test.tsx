import { expect, mock, test } from "bun:test"
import { CopyFormatsDialog, type CopyFormatsDialogElements } from "@carlnotes/core/components/CopyFormatsDialog"
import { INSPECTION_README_BADGE_FORMATS } from "@carlnotes/core/lib/inspectionReadmeBadge"
import { TOPIC_WIDGET_FORMATS } from "@carlnotes/core/lib/topicWidget"
import { configureVisitActions } from "@carlnotes/core/lib/visitActions"
import { act } from "react"
import { renderTestHook } from "@/lib/hookTestHarness"
import { captureVisitEvent } from "@/lib/visitAnalytics"
import { INSPECTION_README_BADGE_ELEMENTS } from "./InspectionTopicSection"

test("each shared badge and widget format counts a successful copy only and never sends the snippet", async () => {
	// Both apps use this dialog and return a boolean from the platform clipboard.
	const captureCopyEvent = mock((_visitEvent: string, _eventProperties?: object) => {})
	configureVisitActions(captureCopyEvent)
	let isClipboardWriteAllowed = false
	const copyDialogElements: CopyFormatsDialogElements = {
		...INSPECTION_README_BADGE_ELEMENTS,
		Frame: ({ children }) => <div>{children}</div>,
		Button: ({ onPress: handleCopyPress }) => (
			<button type="button" data-copy="" onClick={handleCopyPress}>
				Copy
			</button>
		),
		copyToClipboard: async () => isClipboardWriteAllowed,
	}
	try {
		for (const [copyEvent, copyFormats] of [
			["visit_inspection_badge_copied", INSPECTION_README_BADGE_FORMATS],
			["visit_topic_widget_copied", TOPIC_WIDGET_FORMATS],
		] as const) {
			for (const copyFormat of copyFormats) {
				// A blocked clipboard and a rerender contribute no event.
				isClipboardWriteAllowed = false
				captureCopyEvent.mockClear()
				const copyDialogView = await renderTestHook(
					() => copyFormat,
					(currentFormat) => (
						<CopyFormatsDialog<string>
							title="Copy"
							description=""
							formatNames={copyFormats}
							initialFormat={currentFormat}
							formats={{ [currentFormat]: "private" }}
							formatLabel="Format"
							copyEvent={copyEvent}
							elements={copyDialogElements}
							onClose={() => {}}
						/>
					),
				)
				try {
					await act(async () => copyDialogView.container.querySelector<HTMLButtonElement>("[data-copy]")?.click())
					expect(captureCopyEvent).not.toHaveBeenCalled()
					isClipboardWriteAllowed = true
					await act(async () => copyDialogView.container.querySelector<HTMLButtonElement>("[data-copy]")?.click())
					await copyDialogView.render()
					expect(captureCopyEvent.mock.calls).toEqual([[copyEvent, { format: copyFormat.replaceAll(" ", "_") }]])
				} finally {
					await copyDialogView.close()
				}
			}
		}
	} finally {
		configureVisitActions(captureVisitEvent)
	}
})
