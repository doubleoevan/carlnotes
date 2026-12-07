// what a committed change to a Topic's name or visibility leaves stale: its cached copies, its vectors, its
// Dashboards, its mentioned users' unseen Comment Mentions, and the urls IndexNow is told
import type { Visibility } from "@carlnotes/contracts/enums"
import { toTopicPath } from "@carlnotes/contracts/seo"
import type { topics } from "@carlnotes/db/schema/topics"
import { clearVisitorTopicCaches } from "@carlnotes/db/topicFeedCaches"
import { clearUnseenCommentMentions, loadTopicMentionedUserIds } from "@carlnotes/db/unseenCommentMentions"
import { appUrl } from "@carlnotes/server/appUrl"
import { reportError } from "@carlnotes/server/monitoring"
import { rebuildTopicDashboards } from "./dashboardRebuild"
import { notifyIndexNow } from "./indexNow"
import { saveTopicVectors } from "./meanVectors"

/**
 * Tells IndexNow the urls a save changed: a topic's url if it turns public, its old url if it stops being public,
 * and both if a rename moves a public topic.
 */
export function notifyIndexNowOfTopicChange({
	savedTopic,
	previousTopic,
}: {
	savedTopic: { id: string; name: string; visibility: (typeof topics.$inferSelect)["visibility"] }
	previousTopic: { name: string; visibility: (typeof topics.$inferSelect)["visibility"] } | null
}): void {
	// the topic's indexed path after the save and before it. only a public topic's page is indexed
	const topicPath = savedTopic.visibility === "public" ? toTopicPath(savedTopic) : null
	const previousTopicPath =
		previousTopic?.visibility === "public" ? toTopicPath({ id: savedTopic.id, name: previousTopic.name }) : null
	if (topicPath === previousTopicPath) {
		return
	}
	// send the path that appeared and the path that went away
	const changedPaths = [topicPath, previousTopicPath].filter((changedPath) => changedPath !== null)
	void notifyIndexNow(changedPaths.map((changedPath) => `${appUrl()}${changedPath}`))
}

// the saved topic, and its visibility before and after the save
type SaveTopicVectorsOnVisibilityChangeOptions = {
	topicId: string
	visibility: (typeof topics.$inferSelect)["visibility"]
	previousVisibility: (typeof topics.$inferSelect)["visibility"]
}

/**
 * Saves a topic's vectors again if a save changed its visibility. A failed save is reported and never fails the topic's
 * save.
 */
export async function saveTopicVectorsOnVisibilityChange({
	topicId,
	visibility,
	previousVisibility,
}: SaveTopicVectorsOnVisibilityChangeOptions): Promise<void> {
	if (visibility === previousVisibility) {
		return
	}
	await saveTopicVectorsReportingFailure(topicId)
}

/**
 * Saves a topic's vectors again, reporting a failed save instead of throwing it.
 */
export async function saveTopicVectorsReportingFailure(topicId: string): Promise<void> {
	await saveTopicVectors(topicId).catch((error: unknown) => reportError(error, "database", { topicId }))
}

// the Topic as a committed change saved it and as it was before, and the featured items the change released
type RefreshChangedTopicOptions = {
	savedTopic: { id: string; name: string; visibility: Visibility }
	previousTopic: Pick<typeof topics.$inferSelect, "name" | "visibility" | "ownerId" | "teamId">
	shouldPurgePublicCopies?: boolean
	isHomeOrderReleased?: boolean
	releasedProfileUserIds?: string[]
}

/**
 * Refreshes what a committed change to a Topic's name or visibility left stale, for every path that makes one: the
 * Topic's cached visitor copies and its pages at the edge, and if its visibility changed, its mentioned users' unseen
 * Comment Mentions, its Dashboards, and its vectors. IndexNow is told the urls the change made or removed.
 */
export async function refreshChangedTopic({
	savedTopic,
	previousTopic,
	shouldPurgePublicCopies = false,
	isHomeOrderReleased = false,
	releasedProfileUserIds = [],
}: RefreshChangedTopicOptions): Promise<void> {
	// drop the topic's cached visitor copies, and purge its pages, and its image files if it left the public set, from
	// the edge
	await clearVisitorTopicCaches({
		topicId: savedTopic.id,
		ownerId: previousTopic.ownerId,
		visibility: savedTopic.visibility,
		previousVisibility: shouldPurgePublicCopies ? "public" : previousTopic.visibility,
		isHomeOrderReleased,
		releasedProfileUserIds,
	})

	// a changed visibility changes who may read the topic's comments and see it on a Dashboard, so clear the cached
	// mentions of its mentioned users and rebuild its Dashboards
	if (savedTopic.visibility !== previousTopic.visibility) {
		await clearUnseenCommentMentions(await loadTopicMentionedUserIds(savedTopic.id))
		await rebuildTopicDashboards(previousTopic)
	}

	// tell IndexNow if the change made the topic public or changed its url, and save its vectors again if its visibility
	// changed
	notifyIndexNowOfTopicChange({ savedTopic, previousTopic })
	await saveTopicVectorsOnVisibilityChange({
		topicId: savedTopic.id,
		visibility: savedTopic.visibility,
		previousVisibility: previousTopic.visibility,
	})
}
