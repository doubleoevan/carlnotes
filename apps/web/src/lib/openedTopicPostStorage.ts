// the browser's local storage for the link Topic Post ids the Topic Post page's loading state reads
import { keepOpenedTopicPostsIn } from "@carlnotes/core/stores/openedTopicPostStore"

// the local storage key of the link Topic Post ids
const OPENED_LINK_TOPIC_POSTS_KEY = "openedLinkTopicPosts"

/**
 * Keeps the link Topic Post ids in local storage, so a refresh or a direct open shows a link Topic Post's loading
 * state.
 */
export function keepOpenedTopicPostsInLocalStorage(): void {
	keepOpenedTopicPostsIn({
		read: () => {
			// a missing, unreadable, or malformed entry reads as no ids
			try {
				const storedOpenedLinkTopicPostIds: unknown = JSON.parse(
					localStorage.getItem(OPENED_LINK_TOPIC_POSTS_KEY) ?? "[]",
				)
				return Array.isArray(storedOpenedLinkTopicPostIds)
					? storedOpenedLinkTopicPostIds.filter((id) => typeof id === "string")
					: []
			} catch {
				return []
			}
		},
		write: (topicPostIds) => {
			// a full or blocked storage keeps the ids in memory alone
			try {
				localStorage.setItem(OPENED_LINK_TOPIC_POSTS_KEY, JSON.stringify(topicPostIds))
			} catch {}
		},
	})
}
