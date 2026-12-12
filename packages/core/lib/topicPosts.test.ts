// Topic Post copy tests: the word count's label, when the editor shows, a link Topic Post's details, and what a Topic
// Post's share options take
import { expect, test } from "bun:test"
import { toTopicPostBodyImagePath } from "@carlnotes/contracts/topicPostBodyImages"
import { TOPIC_POST_DISCUSSION_STORY } from "./topicPostStories"
import {
	isTopicPostEditorShown,
	isTopicPostFeaturable,
	isTopicPostPublishShown,
	isTopicPostUrlStale,
	toLinkTopicPostDetailsText,
	toTopicPostBodyImageReports,
	toTopicPostDetails,
	toTopicPostDetailsText,
	toTopicPostNotesMarkdown,
	toTopicPostShare,
	toTopicPostStatusLabel,
	toTopicPostWordCount,
	toTopicPostWordCountLabel,
} from "./topicPosts"

test("the word count reads against the minimum until the body reaches it", () => {
	expect(toTopicPostWordCountLabel(0)).toBe("0 of 300 words")
	expect(toTopicPostWordCountLabel(299)).toBe("299 of 300 words")
	expect(toTopicPostWordCountLabel(300)).toBe("300 words")
	expect(toTopicPostWordCountLabel(1200)).toBe("1,200 words")
})

test("a body's words are counted over its text, not its markup", () => {
	expect(toTopicPostWordCount("<html><p>one <b>two</b></p><h1>three</h1></html>")).toBe(3)
	expect(toTopicPostWordCount("<html><br></html>")).toBe(0)
})

test("a draft opens in its editor until its Done, and a published Topic Post shows it only while its author edits it", () => {
	expect(isTopicPostEditorShown({ publishedAt: null, isAuthor: true }, null)).toBe(true)
	expect(isTopicPostEditorShown({ publishedAt: null, isAuthor: true }, false)).toBe(false)
	expect(isTopicPostEditorShown({ publishedAt: "2026-11-01T10:00:00Z", isAuthor: true }, null)).toBe(false)
	expect(isTopicPostEditorShown({ publishedAt: "2026-11-01T10:00:00Z", isAuthor: true }, true)).toBe(true)
	expect(isTopicPostEditorShown({ publishedAt: "2026-11-01T10:00:00Z", isAuthor: false }, true)).toBe(false)
})

test("a Topic Post can be featured once it is published on a public topic", () => {
	const publishedAt = "2026-11-03T16:00:00.000Z"
	expect(isTopicPostFeaturable({ publishedAt, isTopicPublic: true })).toBe(true)
	expect(isTopicPostFeaturable({ publishedAt, isTopicPublic: false })).toBe(false)
	expect(isTopicPostFeaturable({ publishedAt: null, isTopicPublic: true })).toBe(false)
})

test("a published Topic Post's line gives its date and its reading time", () => {
	const publishedTopicPost = { publishedAt: "2026-11-03T16:00:00.000Z", wordCount: 750 }
	expect(toTopicPostDetailsText(publishedTopicPost)).toBe("Nov 3, 2026 · 3 min read")

	// a short post reads in a minute, and a draft gives no reading time
	expect(toTopicPostDetailsText({ ...publishedTopicPost, wordCount: 40 })).toBe("Nov 3, 2026 · 1 min read")
	expect(toTopicPostDetailsText({ publishedAt: null, wordCount: 750 })).toBe("Draft")
})

test("a Topic Post page's details put its thread's comment count after the reading time", () => {
	const publishedTopicPost = { publishedAt: "2026-11-03T16:00:00.000Z", wordCount: 750 }
	expect(toTopicPostDetails(publishedTopicPost, 4)).toEqual(["Nov 3, 2026", "3 min read", "4 hot takes"])
	expect(toTopicPostDetails(publishedTopicPost, 1)).toEqual(["Nov 3, 2026", "3 min read", "1 hot take"])

	// a count of zero, a count that was not read, and a card's line all leave the count out
	expect(toTopicPostDetails(publishedTopicPost, 0)).toEqual(["Nov 3, 2026", "3 min read"])
	expect(toTopicPostDetails(publishedTopicPost, null)).toEqual(["Nov 3, 2026", "3 min read"])
	expect(toTopicPostDetailsText(publishedTopicPost)).toBe("Nov 3, 2026 · 3 min read")
})

test("the author reads Draft or Edited beside Publish, which shows on a draft and an unpublished edit", () => {
	// a draft, an unpublished edit, and a published Topic Post with none
	const publishedAt = "2026-11-03T16:00:00.000Z"
	const topicPostDraft = { publishedAt: null, editedAt: null, isAuthor: true }
	const editedTopicPost = { publishedAt, editedAt: "2026-11-03T16:05:00.000Z", isAuthor: true }
	const publishedTopicPost = { publishedAt, editedAt: null, isAuthor: true }
	expect([topicPostDraft, editedTopicPost, publishedTopicPost].map(toTopicPostStatusLabel)).toEqual([
		"Draft",
		"Edited",
		null,
	])

	// Publish shows for its author alone, on a draft and an unpublished edit
	expect(isTopicPostPublishShown(topicPostDraft)).toBe(true)
	expect(isTopicPostPublishShown(editedTopicPost)).toBe(true)
	expect(isTopicPostPublishShown(publishedTopicPost)).toBe(false)
	expect(isTopicPostPublishShown({ ...editedTopicPost, isAuthor: false })).toBe(false)
})

test("a link Topic Post's details show its article's reading time, or its domain with an arrow until Carl reads it", () => {
	const linkTopicPost = {
		publishedAt: "2026-11-03T16:00:00.000Z",
		wordCount: 12,
		kind: "link" as const,
		linkUrl: "https://www.medium.com/@carl/flat-burrs",
	}
	expect(toTopicPostDetails(linkTopicPost, 2)).toEqual(["Nov 3, 2026", "medium.com \u2197\uFE0E", "2 hot takes"])
	expect(toTopicPostDetailsText(linkTopicPost)).toBe("Nov 3, 2026 · medium.com \u2197\uFE0E")

	// a read article shows its own reading time in place of the domain
	expect(toTopicPostDetails({ ...linkTopicPost, linkWordCount: 2500 }, 1)).toEqual([
		"Nov 3, 2026",
		"10 min read",
		"1 hot take",
	])

	// a draft shows no domain, and a link Topic Post with no link falls back to the reading time
	expect(toTopicPostDetailsText({ ...linkTopicPost, publishedAt: null })).toBe("Draft")
	expect(toTopicPostDetailsText({ ...linkTopicPost, linkUrl: null })).toBe("Nov 3, 2026 · 1 min read")

	// the domain line is the domain with its arrow
	expect(toLinkTopicPostDetailsText("example.com")).toBe("example.com \u2197\uFE0E")
})

test("a post page's url moves to the post's titled path, and a url that left for another page is left alone", () => {
	const topicPost = { id: "post-1", path: "/topics/topic-1/home-espresso/posts/post-1/dialing-in" }
	const toIsStale = (pathname: string, topicPostId = "post-1"): boolean =>
		isTopicPostUrlStale({ pathname, topicPostId, topicPost })

	// the id-only url and a stale slug move, and the post's own path stays
	expect(toIsStale("/topics/topic-1/x/posts/post-1")).toBe(true)
	expect(toIsStale("/topics/topic-1/home-espresso/posts/post-1/an-old-title")).toBe(true)
	expect(toIsStale(topicPost.path)).toBe(false)

	// a navigation to sign-up, and a url that names another post while this one still shows, are not pulled back
	expect(toIsStale("/signup")).toBe(false)
	expect(toIsStale("/topics/topic-1/home-espresso/posts/post-2", "post-2")).toBe(false)
})

test("a Topic Post's copied notes link its title, then give its summary once it is written", () => {
	const topicPost = { title: "Light roasts, ranked", path: "/topics/topic-1/home-espresso/posts/post-1/light-roasts" }

	// the title links to the post's page on the given origin, with the summary under it
	expect(
		toTopicPostNotesMarkdown({ ...topicPost, summary: "Three roasts, tasted blind.", origin: "https://carlnotes.com" }),
	).toBe(
		"# [Light roasts, ranked](https://carlnotes.com/topics/topic-1/home-espresso/posts/post-1/light-roasts)\n\nThree roasts, tasted blind.",
	)

	// a post with no summary yet copies its linked title alone
	expect(toTopicPostNotesMarkdown({ ...topicPost, summary: null })).toBe(`# [Light roasts, ranked](${topicPost.path})`)
})

test("a post's share options take its topic at its visibility and the post in the topic's place", () => {
	const topicPost = { ...TOPIC_POST_DISCUSSION_STORY, isTopicPublic: false, topicVisibility: "invite" as const }
	expect(toTopicPostShare(topicPost)).toEqual({
		topic: { id: topicPost.topicId, name: topicPost.topicName, visibility: "invite", isTopicOwner: true },
		topicPost: { id: topicPost.id, title: topicPost.title, path: topicPost.path },
	})

	// a response with no visibility field shares a topic that is not public as a private one
	const olderTopicPost = { ...topicPost, topicVisibility: undefined }
	expect(toTopicPostShare(olderTopicPost).topic.visibility).toBe("private")
	expect(toTopicPostShare({ ...olderTopicPost, isTopicPublic: true }).topic.visibility).toBe("public")
})

test("each body image's report names the image under its post and reads as its place in the post, for a reader alone", () => {
	// two images, the first one twice, and an image of another post
	const [postId, otherPostId] = ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"]
	const [imageA, imageB, imageC] = [
		"00000000-0000-4000-8000-00000000000a",
		"00000000-0000-4000-8000-00000000000b",
		"00000000-0000-4000-8000-00000000000c",
	]
	const toImg = (topicPostId: string, imageId: string): string =>
		`<img src="${toTopicPostBodyImagePath({ topicPostId, imageId })}?signature=s">`
	const html = `<p>Cupping</p>${toImg(postId, imageA)}${toImg(postId, imageB)}${toImg(postId, imageA)}${toImg(otherPostId, imageC)}`
	const topicPost = {
		id: postId,
		title: "Light roasts",
		html,
		publishedAt: "2026-11-12T10:00:00.000Z",
		isAuthor: false,
	}
	expect(toTopicPostBodyImageReports(topicPost, true)).toEqual([
		{
			imageId: imageA,
			subjectKind: "topicPostBodyImage",
			subjectId: `${postId}/${imageA}`,
			subjectLabel: "image 1 of Light roasts",
			optionLabel: "Report image 1 in post",
		},
		{
			imageId: imageB,
			subjectKind: "topicPostBodyImage",
			subjectId: `${postId}/${imageB}`,
			subjectLabel: "image 2 of Light roasts",
			optionLabel: "Report image 2 in post",
		},
	])

	// an untitled post's images read under its displayed title
	expect(toTopicPostBodyImageReports({ ...topicPost, title: "" }, true)[0]?.subjectLabel).toBe(
		"image 1 of Untitled post",
	)

	// a visitor, the author, and a draft have nothing to report
	expect(toTopicPostBodyImageReports(topicPost, false)).toEqual([])
	expect(toTopicPostBodyImageReports({ ...topicPost, isAuthor: true }, true)).toEqual([])
	expect(toTopicPostBodyImageReports({ ...topicPost, publishedAt: null }, true)).toEqual([])
})
