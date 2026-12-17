import { TOPIC_WIDGET_FONT_MESSAGE, TOPIC_WIDGET_HEIGHT_MESSAGE } from "@carlnotes/contracts/topicWidgets"
import { TopicWidgetDialog, type TopicWidgetDialogElements } from "@carlnotes/core/components/TopicWidgetDialog"
import type { TopicWidgetSubject } from "@carlnotes/core/lib/topicWidget"
import { useEffect, useRef } from "react"
import { COPY_FORMATS_DIALOG_ELEMENTS } from "@/components/common/copyFormatsDialogElements"

// the live widget's frame: a fixed height that scrolls, so a theme change does not move the tabs below it
export const TOPIC_WIDGET_PREVIEW_CLASS = "h-96 w-full rounded-md border bg-background"

/**
 * The web's elements for the topic widget's copy dialog: the copy dialog's, and the live widget in a frame on this
 * app's origin, which scrolls inside a fixed height.
 */
export const TOPIC_WIDGET_DIALOG_ELEMENTS: TopicWidgetDialogElements = {
	...COPY_FORMATS_DIALOG_ELEMENTS,
	Preview: TopicWidgetPreview,
}

/**
 * The topic widget's copy dialog with the web's elements, which the share menu loads when its row opens it.
 */
export function TopicWidgetShareDialog({ topic, onClose }: { topic: TopicWidgetSubject; onClose: () => void }) {
	return <TopicWidgetDialog topic={topic} elements={TOPIC_WIDGET_DIALOG_ELEMENTS} onClose={onClose} />
}

// the live widget in a frame, which takes the dialog's font each time it reports its height, as the resize script does
function TopicWidgetPreview({ path, title }: { path: string; title: string }) {
	const frameRef = useRef<HTMLIFrameElement>(null)
	useEffect(() => {
		const handleMessage = (event: MessageEvent): void => {
			const frame = frameRef.current
			if (
				!frame?.contentWindow ||
				event.source !== frame.contentWindow ||
				event.data?.type !== TOPIC_WIDGET_HEIGHT_MESSAGE
			) {
				return
			}
			// answer the widget's height with the font around the frame
			const fontFamily = window.getComputedStyle(frame).fontFamily
			frame.contentWindow.postMessage({ type: TOPIC_WIDGET_FONT_MESSAGE, fontFamily }, window.location.origin)
		}
		window.addEventListener("message", handleMessage)
		return () => window.removeEventListener("message", handleMessage)
	}, [])
	return <iframe ref={frameRef} src={path} title={title} loading="lazy" className={TOPIC_WIDGET_PREVIEW_CLASS} />
}
