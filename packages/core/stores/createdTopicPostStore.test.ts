// the created draft opens only the page of its own id, and only until that page reads the Topic Post itself
import { expect, test } from "bun:test"
import { TOPIC_POST_NEW_DRAFT_STORY } from "../lib/topicPostStories"
import { forgetCreatedTopicPost, keepCreatedTopicPost, toCreatedTopicPost } from "./createdTopicPostStore"

test("the created draft opens its own page until its page reads the Topic Post", () => {
	keepCreatedTopicPost(TOPIC_POST_NEW_DRAFT_STORY)
	expect(toCreatedTopicPost("another-post")).toBeUndefined()
	expect(toCreatedTopicPost(TOPIC_POST_NEW_DRAFT_STORY.id)).toBe(TOPIC_POST_NEW_DRAFT_STORY)

	// the page's own read replaces it
	forgetCreatedTopicPost()
	expect(toCreatedTopicPost(TOPIC_POST_NEW_DRAFT_STORY.id)).toBeUndefined()
})
