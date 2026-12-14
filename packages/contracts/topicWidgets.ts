// the shared names of the topic widget: its path, its themes, its ref, its resize script, and its height messages

// the themes a widget snippet can force. auto follows the visitor's system color scheme and writes no theme
export const TOPIC_WIDGET_THEMES = ["Auto", "Light", "Dark"] as const
export type TopicWidgetTheme = (typeof TOPIC_WIDGET_THEMES)[number]

// the ref every link out of the widget includes, which the page it opens reports with its visit
export const TOPIC_WIDGET_REF = "topic-widget"

// the path of the script that sizes each widget frame to its content
export const TOPIC_WIDGET_SCRIPT_PATH = "/topic-widget.js"

// the type of the message a widget posts to its parent with its height
export const TOPIC_WIDGET_HEIGHT_MESSAGE = "carlnotes-topic-widget-height"

// the type of the message the resize script posts to each frame on load, which the widget answers with its height
export const TOPIC_WIDGET_HEIGHT_REQUEST_MESSAGE = "carlnotes-topic-widget-height-request"

// the message the resize script sends a widget it sized, with the font family of the element around the frame
export const TOPIC_WIDGET_FONT_MESSAGE = "carlnotes-topic-widget-font"

// the first path segment of every page another site may frame
const EMBED_PATH = "/embed"

/**
 * Returns the widget's path for a topic, with the theme the snippet forces, or none for auto.
 */
export function toTopicWidgetPath(topicId: string, theme: TopicWidgetTheme): string {
	const topicWidgetPath = `${EMBED_PATH}/topics/${encodeURIComponent(topicId)}`
	return theme === "Auto" ? topicWidgetPath : `${topicWidgetPath}?theme=${theme.toLowerCase()}`
}

/**
 * Returns the widget's title for a topic, which its frame, its page, and the dialog's live widget share.
 */
export function toTopicWidgetTitle(topicName: string): string {
	return `${topicName} on CarlNotes`
}

/**
 * Returns true for `/embed` and every path after it.
 */
export function isEmbedPath(pathname: string): boolean {
	return pathname === EMBED_PATH || pathname.startsWith(`${EMBED_PATH}/`)
}
