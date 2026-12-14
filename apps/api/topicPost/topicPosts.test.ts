// Topic Post response tests: what the info popup reads beyond the card, its Topic's image and counts, a link Topic
// Post's card and its page's image, and its discussion's time
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { db } from "@carlnotes/db"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as linkPreviews from "../chat/linkPreviews"
import * as viewerCounts from "../counts/viewerCounts"
import { toReportedSubject } from "../report/reportSubjects"
import {
	loadProfileOrderTopicPostPage,
	loadTopicPageTopicPosts,
	loadTopicPostCardRowsById,
	loadTopicPostCards,
	loadTopicPostCardsPage,
} from "./topicPostCards"
import { toTopicPostResponse } from "./topicPostResponse"
import type { TopicPostRow } from "./topicPosts"
import * as topicPosts from "./topicPosts"
import { loadTopicPostRow } from "./topicPosts"
import { ESSAY_LINK_PREVIEW } from "./topicPostsRouteTestFixtures"

// put the pool and every spy back after each test
afterEach(() => {
	mock.restore()
	restoreConnectionPool()
})

// a member's published post with no image, on a public Topic that has one
const TOPIC_POST_ROW = {
	topicPost: {
		id: "post-1",
		topicId: "topic-1",
		authorUserId: "member-1",
		kind: "written",
		linkUrl: null,
		linkClickCount: 0,
		title: "Dialing in",
		html: "<p>Start light.</p>",
		wordCount: 320,
		version: 3,
		publishedAt: new Date("2026-11-09T12:00:00Z"),
		editedAt: null,
		summary: null,
		imageHash: null,
		imageOrigin: null,
		imagePrompt: null,
		imageUpdatedAt: null,
		homeOrder: null,
		profileOrder: null,
	},
	topic: {
		id: "topic-1",
		ownerId: "owner-1",
		visibility: "public",
		teamId: null,
		name: "Home espresso",
		imageHash: "topichash",
	},
	author: { userId: "member-1", username: "member-1", avatarSource: "generated", avatarKey: null, image: null },
	topicCounts: { viewerCount: 128, subscriberCount: 14 },
} as TopicPostRow

test("a post's response includes its Topic's image, and null for a Topic with none", async () => {
	stubConnectionPool()
	const topicPostResponse = await toTopicPostResponse(null, TOPIC_POST_ROW)
	expect(topicPostResponse.topicImage?.thumbnail.url).toBe("/api/topic-images/topic-1/topichash/thumbnail.webp")

	// a Topic with no image yet
	const noImageRow = { ...TOPIC_POST_ROW, topic: { ...TOPIC_POST_ROW.topic, imageHash: null } }
	expect((await toTopicPostResponse(null, noImageRow)).topicImage).toBeNull()
})

test("a post's response includes its Topic's viewers and subscribers from the counts its row includes", async () => {
	// the Topic's counts come from the post's own row, and no Topic is read again
	const sentQueries = stubConnectionPool()
	const toTopicCountsFromRow = spyOn(viewerCounts, "toTopicCountsFromRow").mockResolvedValue({
		counts: { viewerCount: 128, subscriberCount: 14 },
		isPublic: true,
	})
	expect((await toTopicPostResponse("reader-1", TOPIC_POST_ROW)).topicCounts).toEqual({
		viewerCount: 128,
		subscriberCount: 14,
	})
	expect(toTopicCountsFromRow).toHaveBeenCalledWith("reader-1", {
		...TOPIC_POST_ROW.topic,
		viewerCount: 128,
		subscriberCount: 14,
	})
	expect(sentQueries.some(({ text }) => text.includes('from "topics"'))).toBe(false)

	// a reader who may not view the Topic reads no counts
	toTopicCountsFromRow.mockResolvedValue(null)
	expect((await toTopicPostResponse("reader-1", TOPIC_POST_ROW)).topicCounts).toBeUndefined()
})

test("a link Topic Post's response includes its stored card, and its Link Clicks for its author alone", async () => {
	// a published link Topic Post with three Link Clicks, whose preview is stored
	stubConnectionPool()
	const linkTopicPostRow = {
		...TOPIC_POST_ROW,
		topicPost: { ...TOPIC_POST_ROW.topicPost, kind: "link", linkUrl: "https://example.com/essay", linkClickCount: 3 },
	} as TopicPostRow
	const linkPreview = ESSAY_LINK_PREVIEW
	const loadSpy = spyOn(linkPreviews, "loadStoredLinkPreview").mockResolvedValue(linkPreview)

	// the author reads the card and the clicks, and a reader reads the card alone
	const authorResponse = await toTopicPostResponse("member-1", linkTopicPostRow)
	expect(authorResponse).toMatchObject({ kind: "link", linkPreview, linkClickCount: 3 })
	const readerResponse = await toTopicPostResponse("reader-1", linkTopicPostRow)
	expect(readerResponse.linkPreview).toEqual(linkPreview)
	expect(readerResponse.linkClickCount).toBeUndefined()

	// a preview that failed reads as the url alone, and a written Topic Post has no card
	loadSpy.mockResolvedValue(null)
	expect((await toTopicPostResponse(null, linkTopicPostRow)).linkPreview).toEqual({ ...linkPreview, title: null })
	expect((await toTopicPostResponse(null, TOPIC_POST_ROW)).linkPreview).toBeUndefined()
})

// a published link Topic Post whose image is its page's link preview image
const LINK_PREVIEW_IMAGE_TOPIC_POST_ROW = {
	...TOPIC_POST_ROW,
	topicPost: {
		...TOPIC_POST_ROW.topicPost,
		kind: "link",
		linkUrl: "https://example.com/essay",
		imageHash: "posthash",
		imageOrigin: "linkPreview",
	},
} as TopicPostRow

test("a link Topic Post's card shows its page's image only while that image is the Topic Post's own", async () => {
	// the stored card has the page's image
	stubConnectionPool()
	const linkPreview = { ...ESSAY_LINK_PREVIEW, imagePath: "/api/link-previews/preview-1/image" }
	spyOn(linkPreviews, "loadStoredLinkPreview").mockResolvedValue(linkPreview)
	expect((await toTopicPostResponse(null, LINK_PREVIEW_IMAGE_TOPIC_POST_ROW)).linkPreview).toEqual(linkPreview)

	// a drawn, an uploaded, and a missing image leave the card with no image
	for (const imageOrigin of ["generated", "uploaded", null] as const) {
		const imageRow = {
			...LINK_PREVIEW_IMAGE_TOPIC_POST_ROW,
			topicPost: { ...LINK_PREVIEW_IMAGE_TOPIC_POST_ROW.topicPost, imageOrigin },
		}
		expect((await toTopicPostResponse(null, imageRow)).linkPreview).toEqual({ ...linkPreview, imagePath: null })
	}
})

test("a link Topic Post whose page a later Scan marks unsafe stays published with its own image, its card loses the page's image, and it can be reported", async () => {
	// the page's ready link preview with an image, and the page's Resource marked unsafe by a Scan
	const linkPreviewRow = [
		"preview-1",
		"https://example.com/essay",
		"An essay",
		null,
		"link-previews/preview-1",
		"image/png",
	]
	stubConnectionPool(({ text }) => {
		if (text.includes('from "link_previews"')) {
			return [[...linkPreviewRow, "ready", null, new Date("2026-11-09T12:00:00Z")]]
		}
		return text.includes('from "resources"') ? [["https://example.com/essay"]] : []
	})

	// the Topic Post reads as published with its own image, and its card keeps its title with no image
	const topicPostResponse = await toTopicPostResponse(null, LINK_PREVIEW_IMAGE_TOPIC_POST_ROW)
	expect(topicPostResponse.publishedAt).toBe("2026-11-09T12:00:00.000Z")
	expect(topicPostResponse.image?.thumbnail.url).toContain("posthash")
	expect(topicPostResponse.linkPreview).toMatchObject({ title: "An essay", imagePath: null })

	// a reader of the public Topic can report the Topic Post's image
	spyOn(topicPosts, "loadTopicPostRow").mockResolvedValue(LINK_PREVIEW_IMAGE_TOPIC_POST_ROW)
	const reportedSubject = await toReportedSubject("reader-1", { subjectKind: "topicPostImage", subjectId: "post-1" })
	expect(reportedSubject).toMatchObject({ kind: "topicPostImage", id: "post-1", label: "Dialing in" })
})

test("a post's response reads its newest discussion with audio and one recording in one read", async () => {
	// an older recording with audio is left out by the read, and a newer one is on its way
	const sentQueries = stubConnectionPool(({ text }) =>
		text.includes('from "topic_post_discussions"')
			? [
					["discussion-2", null, null, null, null, null, "recording"],
					["discussion-1", 184, "2026-11-10 09:00:00+00", "key.mp3", 1024, null, "published"],
				]
			: [],
	)
	expect((await toTopicPostResponse(null, TOPIC_POST_ROW)).discussion).toMatchObject({
		id: "discussion-1",
		durationSeconds: 184,
		isRecording: true,
	})
	expect(sentQueries.filter(({ text }) => text.includes('from "topic_post_discussions"'))).toHaveLength(1)
})

test("a post's response includes when its newest discussion with audio was recorded", async () => {
	// the newest recording with audio, and none on its way
	stubConnectionPool(({ text }) =>
		text.includes('from "topic_post_discussions"') && text.includes("is not null")
			? [["discussion-1", 184, "2026-11-10 09:00:00+00", "topic-post-discussions/post-1/discussion-1.mp3", 1024]]
			: [],
	)
	expect((await toTopicPostResponse(null, TOPIC_POST_ROW)).discussion).toEqual({
		id: "discussion-1",
		durationSeconds: 184,
		publishedAt: "2026-11-10T09:00:00.000Z",
		isRecording: false,
	})
})

test("a post's response includes its newest recording's script as a transcript, and a draft's includes none", async () => {
	// the newest recording with audio and its script of two turns, the second with a vocal tag
	const script = [
		{ speaker: "host", text: "This post starts light." },
		{ speaker: "cohost", text: "<laughs> And it stays there.", style: "warm" },
	]
	const sentQueries = stubConnectionPool(({ text }) =>
		text.includes('from "topic_post_discussions"') && text.includes("is not null")
			? [
					[
						"discussion-1",
						184,
						"2026-11-10 09:00:00+00",
						"topic-post-discussions/post-1/discussion-1.mp3",
						1024,
						script,
					],
				]
			: [],
	)

	// each turn reads under its speaker's name, with no vocal tag and no delivery style
	expect((await toTopicPostResponse(null, TOPIC_POST_ROW)).discussion?.transcript).toEqual([
		{ speakerName: "Carl", text: "This post starts light." },
		{ speakerName: "Vienna", text: "And it stays there." },
	])

	// a draft reads no discussion
	sentQueries.length = 0
	const draftRow = { ...TOPIC_POST_ROW, topicPost: { ...TOPIC_POST_ROW.topicPost, publishedAt: null } }
	expect((await toTopicPostResponse("member-1", draftRow)).discussion).toBeNull()
	expect(sentQueries.some(({ text }) => text.includes('from "topic_post_discussions"'))).toBe(false)
})

test("a list of posts reads the card's columns and never a body or an image prompt, and one post's read keeps both", async () => {
	// a Topic's posts, a profile's posts, and the posts of some ids
	const sentQueries = stubConnectionPool(() => [])
	await loadTopicPostCards("member-1", "topic-1", { offset: 0, limit: 10 })
	await loadProfileOrderTopicPostPage(undefined, 0)
	await loadTopicPostCardRowsById(["post-1"])

	// each list reads the title, and neither the body nor the image prompt
	const listReads = sentQueries.filter(({ text }) => text.includes('from "topic_posts"'))
	expect(listReads).toHaveLength(3)
	for (const { text } of listReads) {
		// the title is read, and the body and the image prompt are not
		expect(text).toContain('"topic_posts"."title"')
		expect(text).not.toContain('"html"')
		expect(text).not.toContain('"image_prompt"')
		if (text.includes('profile_order" is null')) {
			expect(text).toContain("limit")
		}
	}

	// the read of one post keeps its body and its image prompt
	await loadTopicPostRow("post-1")
	expect(sentQueries.at(-1)?.text).toContain('"topic_posts"."html"')
	expect(sentQueries.at(-1)?.text).toContain('"topic_posts"."image_prompt"')
})

test("one page of a Topic's posts reads six cards after the pages before it, and counts every post the list holds", async () => {
	// no card, and a list of eight posts
	const sentQueries = stubConnectionPool(({ text }) => (text.includes("count(") ? [[8]] : []))
	const topicPostCardsPage = await loadTopicPostCardsPage("member-1", "topic-1", 1)
	expect(topicPostCardsPage).toEqual({ topicPosts: [], totalCount: 8 })

	// the page read is limited to six rows after the first page, in an order the id settles, and the count reads no row
	const [pageRead, countRead] = sentQueries.filter(({ text }) => text.includes('from "topic_posts"'))
	expect(pageRead?.text).toContain('"topic_posts"."id" desc limit')
	expect(pageRead?.values.slice(-2)).toEqual([6, 6])
	expect(countRead?.text).toContain("count(")
	expect(countRead?.text).not.toContain("limit")
})

test("the first Profile post page reads both totals in the card query", async () => {
	// Both counts must describe the visible cards even if another request unpublishes a post.
	const queries = stubConnectionPool(() => [])
	const page = await loadProfileOrderTopicPostPage(undefined, 0)
	expect(page.position).toEqual({ page: 0, totalCount: 0 })
	expect(queries).toHaveLength(1)
	expect(queries[0]?.text).toContain("count(*) over ()")
	expect(queries[0]?.text).toContain('count("topic_posts"."profile_order") over ()')
})

test("stale Topic, Profile and Team post links recover the last available page in one snapshot", async () => {
	// Simulate a request for page two after all posts have been removed.
	const queries = stubConnectionPool(() => [])
	const transaction = spyOn(db, "transaction")
	const topic = await loadTopicPageTopicPosts(null, "topic-1", 2)
	const profile = await loadProfileOrderTopicPostPage(undefined, 2)

	// both reads fall back to the first page, each counted and read again in one repeatable read transaction
	expect(topic.position).toEqual({ page: 0, totalCount: 0 })
	expect(profile.position).toEqual({ page: 0, totalCount: 0 })
	expect(queries.filter(({ text }) => text.includes("offset"))).toHaveLength(2)
	expect(transaction).toHaveBeenCalledTimes(2)
	expect(transaction).toHaveBeenCalledWith(expect.any(Function), {
		isolationLevel: "repeatable read",
		accessMode: "read only",
	})
})
