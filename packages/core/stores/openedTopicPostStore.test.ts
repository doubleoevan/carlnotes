// a card's open names its Topic Post's kind for that Topic Post's page, a Topic Post never seen reads as written, an
// app's storage keeps the link Topic Post ids between page loads, a page read's Topic Post replaces the created
// draft, and the store keeps only the newest 200 ids
import { expect, test } from "bun:test"
import { TOPIC_POST_LINK_STORY } from "../lib/topicPostStories"
import { keepCreatedTopicPost, toCreatedTopicPost } from "./createdTopicPostStore"
import {
	isOpenedLinkTopicPost,
	keepOpenedTopicPost,
	keepOpenedTopicPostsIn,
	toOpenedTopicPost,
} from "./openedTopicPostStore"

test("a card's open names a link Topic Post's kind for its page", () => {
	expect(isOpenedLinkTopicPost("post-1")).toBe(false)
	keepOpenedTopicPost({ id: "post-1", kind: "link" })
	keepOpenedTopicPost({ id: "post-2", kind: "written" })
	expect(isOpenedLinkTopicPost("post-1")).toBe(true)
	expect(isOpenedLinkTopicPost("post-2")).toBe(false)
})

test("an app's storage seeds the link Topic Post ids and gets each change", () => {
	// a link Topic Post opened in this session, then the store seeded from the stored ids
	keepOpenedTopicPost({ id: "post-1", kind: "link" })
	const writtenTopicPostIds: string[][] = []
	keepOpenedTopicPostsIn({ read: () => ["post-3"], write: (topicPostIds) => writtenTopicPostIds.push(topicPostIds) })
	expect(isOpenedLinkTopicPost("post-3")).toBe(true)

	// a written Topic Post's load drops its id, and the storage gets the ids left
	keepOpenedTopicPost({ id: "post-3", kind: "written" })
	expect(isOpenedLinkTopicPost("post-3")).toBe(false)
	expect(writtenTopicPostIds.at(-1)).toEqual(["post-1"])
})

test("a page read's post replaces the created draft and keeps its kind for its next loading state", () => {
	// a draft New post just created shows until the read
	keepCreatedTopicPost({ ...TOPIC_POST_LINK_STORY, id: "post-4" })
	expect(toCreatedTopicPost("post-4")).toBeDefined()

	// the read's Topic Post opens, the draft is forgotten, and the Topic Post's kind is kept
	const openedTopicPost = toOpenedTopicPost({
		head: null,
		topicPost: { ...TOPIC_POST_LINK_STORY, id: "post-4" },
		userState: null,
	})
	expect(openedTopicPost?.id).toBe("post-4")
	expect(toCreatedTopicPost("post-4")).toBeUndefined()
	expect(isOpenedLinkTopicPost("post-4")).toBe(true)

	// a Topic Post the user may not read opens as null
	expect(toOpenedTopicPost(null)).toBeNull()
})

test("the store keeps only the newest 200 link Topic Post ids", () => {
	// open 201 link Topic Posts with the app's storage watching
	const writtenTopicPostIds: string[][] = []
	keepOpenedTopicPostsIn({ read: () => [], write: (topicPostIds) => writtenTopicPostIds.push(topicPostIds) })
	for (let i = 0; i <= 200; i++) {
		keepOpenedTopicPost({ id: `limit-${i}`, kind: "link" })
	}

	// the oldest is dropped from the store and from the storage
	expect(isOpenedLinkTopicPost("limit-0")).toBe(false)
	expect(isOpenedLinkTopicPost("limit-200")).toBe(true)
	expect(writtenTopicPostIds.at(-1)).toHaveLength(200)
})
