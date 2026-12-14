import { readTabValue, removeTabValue, writeTabValue } from "@/lib/tabStorage"

// the tab's storage key for the topic a visitor clicked Follow on before signing up
const PENDING_TOPIC_FOLLOW_KEY = "carlnotes:pending-topic-follow"

/**
 * Keeps the topic a signed-out visitor clicked Follow on, for this tab only, so the topic page follows it once they
 * return signed in. Only this site can write the tab's storage, so another site cannot follow a topic for a visitor.
 */
export function savePendingTopicFollow(topicId: string): void {
	writeTabValue(PENDING_TOPIC_FOLLOW_KEY, topicId)
}

/**
 * Returns whether the tab kept a pending follow of this topic, and clears it either way so it is followed only once.
 */
export function takePendingTopicFollow(topicId: string): boolean {
	// read the kept topic, then clear it
	const pendingTopicId = readTabValue(PENDING_TOPIC_FOLLOW_KEY)
	removeTabValue(PENDING_TOPIC_FOLLOW_KEY)
	return pendingTopicId === topicId
}
