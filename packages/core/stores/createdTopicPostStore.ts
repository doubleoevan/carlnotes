// the draft that New post just created, which its page opens in the editor at once instead of loading it first
import type { TopicPostResponse } from "@carlnotes/contracts/topicPosts"

// the created draft, until its page's own read replaces it
let createdTopicPost: TopicPostResponse | null = null

/**
 * Keeps the draft that New post created for its page to open.
 */
export function keepCreatedTopicPost(topicPost: TopicPostResponse): void {
	createdTopicPost = topicPost
}

/**
 * Returns the created draft if it is the Topic Post with this id.
 */
export function toCreatedTopicPost(topicPostId: string): TopicPostResponse | undefined {
	return createdTopicPost?.id === topicPostId ? createdTopicPost : undefined
}

/**
 * Forgets the created draft once its page has read the Topic Post itself.
 */
export function forgetCreatedTopicPost(): void {
	createdTopicPost = null
}
