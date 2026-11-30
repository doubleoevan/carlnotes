import type { TopicPostBodyProps } from "@carlnotes/core/components/TopicPostPage"
import { useMemo, useRef } from "react"
import "./topicPostReader.css"
import { CODE_BLOCK_COLORS_CLASS, NOTE_BODY_CLASS, NOTE_BODY_STYLE } from "@/components/note/noteStyle"
import { useCodeBlockColors } from "@/hooks/useCodeBlockColors"
import { TopicPostBodyImageReportButtons } from "./TopicPostBodyImageReportButtons"
import { toTopicPostReaderElements } from "./topicPostReaderElements"

/**
 * Renders a Topic Post's stored body with the note's typography, its code blocks in a language in their colors, and a
 * Report image button over each image its reader may report. The server sends the same body that the browser hydrates.
 */
export function TopicPostReader({ html, bodyImageReports, onBodyImageReportClosed }: TopicPostBodyProps) {
	// the rendered body, whose code blocks color once the highlighter loads
	const bodyRef = useRef<HTMLDivElement>(null)
	useCodeBlockColors(bodyRef, html)
	const children = useMemo(() => toTopicPostReaderElements(html), [html])

	return (
		<div className="relative">
			<div ref={bodyRef} className={CODE_BLOCK_COLORS_CLASS}>
				<div className={NOTE_BODY_CLASS} style={NOTE_BODY_STYLE}>
					<div
						className="topic-post-reader"
						onErrorCapture={(event) => {
							if (event.target instanceof HTMLImageElement) {
								event.target.classList.add("error")
							}
						}}
					>
						{children}
					</div>
				</div>
			</div>
			<TopicPostBodyImageReportButtons
				bodyRef={bodyRef}
				bodyImageReports={bodyImageReports}
				onReportClosed={onBodyImageReportClosed}
			/>
		</div>
	)
}
