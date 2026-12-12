// a link Topic Post's article card on its page and in its editor, its note's length, and its Link Clicks

import type { ChatLinkPreview } from "@carlnotes/contracts/chat"
import { TOPIC_POST_NOTE_MAX_CHARS, type TopicPostResponse, toLinkTopicPostUrl } from "@carlnotes/contracts/topicPosts"
import type { ViewerCountLineProps } from "../components/ViewerCountLine"
import { TOPIC_POST_LABELS } from "./topicPosts"

// the lines a link Topic Post's note grows to, about what its 500 characters fill on a phone. a longer note scrolls
export const TOPIC_POST_NOTE_MAX_LINES = 14

/**
 * Returns the article card a link Topic Post's page shows, titled by the Topic Post if the preview has no title. A
 * written Topic Post, and a Topic Post whose read came with no card, have none.
 */
export function toTopicPostPageLinkPreview(
	topicPost: Pick<TopicPostResponse, "kind" | "linkUrl" | "linkPreview" | "title">,
): ChatLinkPreview | null {
	const linkUrl = toLinkTopicPostUrl(topicPost)
	if (!linkUrl || !topicPost.linkPreview) {
		return null
	}
	const { linkPreview } = topicPost
	return toLinkCardPreview({ ...linkPreview, url: linkUrl, title: linkPreview.title || topicPost.title })
}

/**
 * Returns a link Topic Post's article card as its page and its editor show it. The card holds no video player, so a
 * video shows its thumbnail as the page's image.
 */
export function toLinkCardPreview(linkPreview: ChatLinkPreview): ChatLinkPreview {
	return { ...linkPreview, youtubeVideoId: null }
}

/**
 * Returns the line a link Topic Post's note length shows, as a written draft shows its words.
 */
export function toTopicPostNoteLengthLabel(noteLength: number): string {
	return `${noteLength} of ${TOPIC_POST_NOTE_MAX_CHARS} characters`
}

/**
 * Returns a link Topic Post's Link Clicks for its Visitors line, which only its author's read includes.
 */
export function toTopicPostLinkClickExtraCount(topicPost: TopicPostResponse): ViewerCountLineProps["extraCount"] {
	return topicPost.linkClickCount === undefined
		? undefined
		: { label: TOPIC_POST_LABELS.linkClicks, count: topicPost.linkClickCount }
}
