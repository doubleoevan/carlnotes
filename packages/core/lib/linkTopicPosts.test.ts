// a link Topic Post's article card on its page, its note's length, and its Link Clicks
import { expect, test } from "bun:test"
import {
	toLinkCardPreview,
	toTopicPostLinkClickExtraCount,
	toTopicPostNoteLengthLabel,
	toTopicPostPageLinkPreview,
} from "./linkTopicPosts"
import { TOPIC_POST_DISCUSSION_STORY, TOPIC_POST_LINK_PREVIEW_STORY, TOPIC_POST_LINK_STORY } from "./topicPostStories"

// a published link Topic Post that shares a YouTube video
const YOUTUBE_TOPIC_POST = {
	...TOPIC_POST_LINK_STORY,
	linkUrl: "https://www.youtube.com/watch?v=abc123",
	linkPreview: {
		...TOPIC_POST_LINK_PREVIEW_STORY,
		url: "https://www.youtube.com/watch?v=abc123",
		youtubeVideoId: "abc123",
		imagePath: "/api/link-preview-images/abc123.jpg",
	},
}

test("a YouTube link Topic Post's page shows its card with the thumbnail and no player, as its editor does", () => {
	const pageLinkPreview = toTopicPostPageLinkPreview(YOUTUBE_TOPIC_POST)
	expect(pageLinkPreview?.youtubeVideoId).toBeNull()
	expect(pageLinkPreview?.imagePath).toBe("/api/link-preview-images/abc123.jpg")
	expect(pageLinkPreview).toEqual(toLinkCardPreview(YOUTUBE_TOPIC_POST.linkPreview))
})

test("a link Topic Post's card is titled by the Topic Post if its preview has no title, and a written Topic Post has none", () => {
	// a preview with no title takes the Topic Post's
	const untitledTopicPost = {
		...TOPIC_POST_LINK_STORY,
		linkPreview: { ...TOPIC_POST_LINK_PREVIEW_STORY, title: null },
	}
	expect(toTopicPostPageLinkPreview(untitledTopicPost)?.title).toBe(TOPIC_POST_LINK_STORY.title)

	// a written Topic Post, and a link Topic Post whose read came with no card, show none
	expect(toTopicPostPageLinkPreview(TOPIC_POST_DISCUSSION_STORY)).toBeNull()
	expect(toTopicPostPageLinkPreview({ ...TOPIC_POST_LINK_STORY, linkPreview: null })).toBeNull()
})

test("a link Topic Post's note length reads against its limit", () => {
	expect(toTopicPostNoteLengthLabel(42)).toBe("42 of 500 characters")
})

test("a link Topic Post's Link Clicks reach its Visitors line for its author alone", () => {
	expect(toTopicPostLinkClickExtraCount({ ...TOPIC_POST_DISCUSSION_STORY, kind: "link", linkClickCount: 7 })).toEqual({
		label: "Link clicks",
		count: 7,
	})
	expect(toTopicPostLinkClickExtraCount({ ...TOPIC_POST_DISCUSSION_STORY, kind: "link" })).toBeUndefined()
})
