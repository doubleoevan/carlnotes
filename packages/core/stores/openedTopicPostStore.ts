// the kind of each Topic Post a card opened or its page loaded, which its page's loading state takes its layout from,
// and a page read's Topic Post as its page opens it
import type { TopicPostPageRead } from "@carlnotes/contracts/pageReads"
import { isLinkTopicPost, type TopicPostResponse } from "@carlnotes/contracts/topicPosts"
import { toTopicPostWithUserState } from "../lib/pageUserStates"
import { forgetCreatedTopicPost } from "./createdTopicPostStore"

// how many link Topic Post ids the store keeps, newest last
const MAX_OPENED_LINK_TOPIC_POST_COUNT = 200

// where an app keeps the link Topic Post ids between page loads
type OpenedTopicPostStorage = { read: () => string[]; write: (topicPostIds: string[]) => void }

// the ids of the link Topic Posts a card opened or a page loaded, and the app's storage for them
const openedLinkTopicPostIds = new Set<string>()
let openedTopicPostStorage: OpenedTopicPostStorage | null = null

/**
 * Keeps the link Topic Post ids in an app's storage, starting from the ids it already holds.
 */
export function keepOpenedTopicPostsIn(storage: OpenedTopicPostStorage): void {
	openedTopicPostStorage = storage
	for (const topicPostId of storage.read()) {
		openedLinkTopicPostIds.add(topicPostId)
	}
	dropOldestOpenedTopicPostIds()
}

/**
 * Keeps whether a Topic Post that a card opened or its page loaded is a link Topic Post.
 */
export function keepOpenedTopicPost(topicPost: { id: string; kind?: string | null }): void {
	// move a link Topic Post's id to the newest end, and drop a written Topic Post's
	openedLinkTopicPostIds.delete(topicPost.id)
	if (isLinkTopicPost(topicPost)) {
		openedLinkTopicPostIds.add(topicPost.id)
	}

	// keep only the newest ids, and write them to the app's storage
	dropOldestOpenedTopicPostIds()
	openedTopicPostStorage?.write([...openedLinkTopicPostIds])
}

/**
 * Returns whether this Topic Post was opened or loaded as a link Topic Post. A Topic Post never seen reads as written.
 */
export function isOpenedLinkTopicPost(topicPostId: string): boolean {
	return openedLinkTopicPostIds.has(topicPostId)
}

/**
 * Returns a page read's Topic Post with the user state merged into the shared copy, in place of a draft New post just
 * created, and keeps its kind for its page's next loading state. Returns null for a Topic Post the user may not read.
 */
export function toOpenedTopicPost(topicPostPageRead: TopicPostPageRead | null): TopicPostResponse | null {
	// the read replaces the created draft
	forgetCreatedTopicPost()
	const openedTopicPost = toTopicPostWithUserState(topicPostPageRead)

	// keep the Topic Post's kind for its next loading state
	if (openedTopicPost) {
		keepOpenedTopicPost(openedTopicPost)
	}
	return openedTopicPost
}

// drop the oldest ids past the store's limit
function dropOldestOpenedTopicPostIds(): void {
	for (const topicPostId of openedLinkTopicPostIds) {
		if (openedLinkTopicPostIds.size <= MAX_OPENED_LINK_TOPIC_POST_COUNT) {
			return
		}
		openedLinkTopicPostIds.delete(topicPostId)
	}
}
