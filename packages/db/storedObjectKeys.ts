import type { DashboardSubject } from "@carlnotes/contracts/dashboards"
import type { McpViewScriptFile } from "@carlnotes/contracts/mcpViewHtml"

/**
 * Returns the object key for a version of a public Dashboard's share image.
 */
export function toDashboardShareImageKey({ dashboardKind, subjectId }: DashboardSubject, imageVersion: string): string {
	return `dashboards/${dashboardKind}/${subjectId}/${imageVersion}.png`
}

// the object key for a link preview's proxied image, namespaced by link preview id
export function toLinkPreviewImageKey(linkPreviewId: string): string {
	return `link-previews/${linkPreviewId}/image`
}

// the object key for a host's favicon, namespaced by host
export function toFaviconKey(host: string): string {
	return `favicons/${host}`
}

// the object key for a Resource's fetched content, namespaced by resource id, mirroring toAttachmentKey
export function toResourceContentKey(resourceId: string): string {
	return `resources/${resourceId}/content.md`
}

/**
 * Returns the object key of one of a Resource's images, a jpeg, by its position among them.
 */
export function toResourceImageKey(resourceId: string, position: number): string {
	return `resources/${resourceId}/images/${position}.jpg`
}

// the object key of one of a stored MCP view version's files
export function toMcpViewBundleKey(version: number, bundleFile: McpViewScriptFile | "mcpViews.css"): string {
	return `mcp-view-bundles/v${version}/${bundleFile}`
}

// the object key for a Podcast Episode's finished audio
export function toPodcastEpisodeAudioKey(podcastEpisodeId: string): string {
	return `episodes/${podcastEpisodeId}/audio.mp3`
}

/**
 * Returns the object key of one Topic Post Discussion's audio, under its Topic Post.
 */
export function toTopicPostDiscussionAudioKey(topicPostId: string, discussionId: string): string {
	return `topic-post-discussions/${topicPostId}/${discussionId}.mp3`
}

/**
 * Returns the object key of one Topic Post Discussion's recorded speech, which exists only while the discussion is
 * recording.
 */
export function toTopicPostDiscussionSpeechKey(topicPostId: string, discussionId: string): string {
	return `topic-post-discussions/${topicPostId}/${discussionId}.wav`
}

// the object key for one chapter's audio, which exists only while its Podcast Episode is recording
export function toPodcastEpisodeChapterKey(podcastEpisodeId: string, position: number): string {
	return `episodes/${podcastEpisodeId}/chapters/${position}.wav`
}

/**
 * Returns the object key of one speech clip of an inspection chapter, which exists only while its podcast episode is
 * recording.
 */
export function toPodcastEpisodeChapterClipKey(podcastEpisodeId: string, position: number, clipIndex: number): string {
	return `episodes/${podcastEpisodeId}/chapters/${position}-${clipIndex}.wav`
}
