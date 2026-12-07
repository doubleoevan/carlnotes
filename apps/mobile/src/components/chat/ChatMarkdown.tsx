// biome-ignore-all lint/suspicious/noArrayIndexKey: streamed blocks and read-only fields retain their positions while text appends
import { toNativeChatMarkdown } from "@carlnotes/core/lib/nativeChatMarkdown"
import { isSafeHref, NEW_TOPIC_CHAT_HREF } from "@carlnotes/core/lib/safeChatMarkdown"
import { setChatId } from "@carlnotes/core/stores/chatConversationStore"
import { colors } from "@carlnotes/nightshift/colors"
import { fontFamilies } from "@carlnotes/nightshift/typography"
import { type ComponentProps, useMemo } from "react"
import { View } from "react-native"
import { EnrichedMarkdownText } from "react-native-enriched-markdown"
import { openExternalLink } from "@/components/common/AnchorLink"
import { useIsReduceMotionEnabled } from "@/hooks/useIsReduceMotionEnabled"
import { useColorMode } from "@/theme"

type MarkdownStyle = ComponentProps<typeof EnrichedMarkdownText>["markdownStyle"]

/**
 * Renders safe streamed answers with native text and labeled cards for generated tables. The text selects unless
 * the caller turns selection off.
 */
export function ChatMarkdown({
	markdown,
	isStreaming = false,
	isSelectable = true,
}: {
	markdown: string
	isStreaming?: boolean
	isSelectable?: boolean
}) {
	// parse safe content once per chunk and resolve colors once per theme
	const colorMode = useColorMode()
	const isReduceMotionEnabled = useIsReduceMotionEnabled()
	const markdownStyle = useMemo(() => toMarkdownStyle(colorMode), [colorMode])
	const chatMarkdownSegments = useMemo(() => toNativeChatMarkdown(markdown, isStreaming), [markdown, isStreaming])
	return (
		<View className="gap-1.5">
			{chatMarkdownSegments.map((segment, index) =>
				segment.kind === "markdown" ? (
					<EnrichedMarkdownText
						selectable={isSelectable}
						key={`text-${index}`}
						markdown={segment.markdown}
						markdownStyle={markdownStyle}
						flavor="github"
						streamingAnimation={isStreaming && !isReduceMotionEnabled}
						streamingConfig={{ tableMode: "hidden", codeBlockMode: "progressive" }}
						enableLinkPreview={false}
						enableTaskListItemToggle={false}
						onLinkPress={handleLink}
						onLinkLongPress={handleLink}
					/>
				) : (
					<View key={`table-${index}`} className="gap-2">
						{segment.rows.map((row, rowIndex) => (
							<View key={`row-${rowIndex}`} className="gap-2 rounded-lg border border-border bg-card p-3">
								{row.map((field, column) => (
									<View key={`cell-${column}`} className="gap-1">
										<EnrichedMarkdownText
											selectable={isSelectable}
											markdown={`**${field.label}**`}
											markdownStyle={markdownStyle}
											enableLinkPreview={false}
											enableTaskListItemToggle={false}
											onLinkPress={handleLink}
											onLinkLongPress={handleLink}
										/>
										<EnrichedMarkdownText
											selectable={isSelectable}
											markdown={field.value || "—"}
											markdownStyle={markdownStyle}
											enableLinkPreview={false}
											enableTaskListItemToggle={false}
											onLinkPress={handleLink}
											onLinkLongPress={handleLink}
										/>
									</View>
								))}
							</View>
						))}
					</View>
				),
			)}
		</View>
	)
}

// the new-topic invitation opens the new-topic chat in place. every other press path is guarded before opening an
// external destination
function handleLink({ url }: { url: string }): void {
	if (url === NEW_TOPIC_CHAT_HREF) {
		setChatId({ kind: "private", newTopic: true })
		return
	}
	if (isSafeHref(url)) {
		void openExternalLink(url)
	}
}

// resolve Nightshift values once per appearance change, leaving text scaling to native Markdown
function toMarkdownStyle(mode: "light" | "dark"): MarkdownStyle {
	const bodyStyle = {
		fontFamily: fontFamilies.sans.name,
		fontSize: 14,
		lineHeight: 22,
		color: colors.foreground[mode],
		marginTop: 0,
		marginBottom: 6,
	}
	return {
		paragraph: bodyStyle,
		h1: { ...bodyStyle, fontSize: 20, fontWeight: "bold" },
		h2: { ...bodyStyle, fontSize: 18, fontWeight: "bold" },
		h3: { ...bodyStyle, fontSize: 16, fontWeight: "bold" },
		h4: bodyStyle,
		h5: bodyStyle,
		h6: bodyStyle,
		list: bodyStyle,
		blockquote: { ...bodyStyle, borderColor: colors.border[mode] },
		link: { color: colors.link[mode], underline: true },
		code: { color: colors.foreground[mode], backgroundColor: colors.muted[mode] },
		codeBlock: { ...bodyStyle, backgroundColor: colors.muted[mode] },
	}
}
