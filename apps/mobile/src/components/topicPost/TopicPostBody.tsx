// a Topic Post's body on its screen: the stored html on a card with the note's typography
import { toNativeTopicPostBody } from "@carlnotes/core/lib/nativeTopicPostBody"
import { toNoteLinkUrl } from "@carlnotes/core/lib/noteFormats"
import { toWidthLimitedImageHtml } from "@carlnotes/core/lib/topicPostBodyHtml"
import { useMemo, useState } from "react"
import { View } from "react-native"
import { openExternalLink } from "@/components/common/AnchorLink"
import { CodeBlock } from "@/components/common/CodeBlock"
import { NoteReader } from "@/components/note/NoteViewer"
import { TOPIC_POST_BODY_CARD_CLASS } from "@/sectionClasses"

/**
 * Renders the body on a card with safe destination handling. The native view draws an image at its stored size, so
 * the body shows once its width is measured, with each image no wider than it.
 */
export function TopicPostBody({ html }: { html: string }) {
	// parse once per post, retaining code tokens when images resize
	const [bodyWidth, setBodyWidth] = useState<number | null>(null)
	const bodySections = useMemo(() => toNativeTopicPostBody(html), [html])

	// guard a stored destination even if the display library recognizes a link
	const handleOpenLink = (url: string): void => {
		const safeUrl = toNoteLinkUrl(url)
		if (safeUrl) {
			void openExternalLink(safeUrl)
		}
	}
	return (
		<View className={TOPIC_POST_BODY_CARD_CLASS}>
			<View onLayout={(event) => setBodyWidth(event.nativeEvent.layout.width)}>
				{/* rich text and selectable examples in reading order */}
				{bodyWidth !== null &&
					bodySections.map((bodySection) =>
						bodySection.kind === "code" ? (
							<View key={bodySection.start} className="rounded-md bg-muted px-3 py-2">
								<CodeBlock code={bodySection.code} language={bodySection.language} />
							</View>
						) : (
							<NoteReader
								key={bodySection.start}
								html={toWidthLimitedImageHtml(bodySection.html, bodyWidth)}
								onOpenLink={handleOpenLink}
							/>
						),
					)}
			</View>
		</View>
	)
}
