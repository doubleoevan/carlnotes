// deleting a topic: every row it owns goes in one transaction with its object keys recorded, then the objects

import { toTopicPath } from "@carlnotes/contracts/seo"
import { type DbHandle, db } from "@carlnotes/db"
import { toInspectionCheckpointKeyPrefix, toInspectionTopicSnapshotKeyPrefix } from "@carlnotes/db/inspectionObjectKeys"
import { chatRoomAttachments } from "@carlnotes/db/schema/chat"
import { inspectionRepositories } from "@carlnotes/db/schema/inspections"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { topicImages } from "@carlnotes/db/schema/topicImages"
import { attachments, topics } from "@carlnotes/db/schema/topics"
import {
	deleteStoredObjects,
	listStoredObjectKeys,
	recordPendingObjectDeletions,
	toStoredObjectKeys,
} from "@carlnotes/db/store"
import { type ReleasedTopicFeaturedOrders, releaseTopicFeaturedOrders } from "@carlnotes/db/topicFeaturedOrders"
import { clearVisitorTopicCaches } from "@carlnotes/db/topicFeedCaches"
import { clearUnseenCommentMentions, loadTopicMentionedUserIds } from "@carlnotes/db/unseenCommentMentions"
import { loadVisitorPagesOfTopic } from "@carlnotes/db/visitorPageCaches"
import { rebuildTopicDashboards } from "@carlnotes/pipeline/dashboardRebuild"
import { notifyIndexNow } from "@carlnotes/pipeline/indexNow"
import { loadTopicPodcastEpisodeObjectKeys } from "@carlnotes/pipeline/podcast/removePodcastEpisode"
import {
	toPodcastEpisodeImageObjectKeys,
	toTopicImageObjectKeys,
} from "@carlnotes/pipeline/topicImages/topicImageFiles"
import { trackEvent } from "@carlnotes/server/analytics"
import { appUrl } from "@carlnotes/server/appUrl"
import { and, eq, isNotNull } from "drizzle-orm"
import { isAllowed } from "../authorization"
import { loadChatAttachmentObjectKeys } from "../chat/chatAttachmentReads"
import type { AnalyticsProperties } from "../currentUser"
import { loadTopicPostObjectKeys } from "../topicPost/topicPostObjectKeys"

// A closing account drains committed cleanups in small groups while keeping featured-order mutations serial.
export type DeletedTopicCleanup = {
	topic: { ownerId: string; teamId: string | null }
	objectKeys: string[]
	cleanup: (tags?: Set<string>) => Promise<void>
}

/**
 * Deletes a topic and everything it includes. Only allowed by an owner or admin.
 */
export async function deleteTopic(
	userId: string,
	topicId: string,
	analyticsProperties: AnalyticsProperties,
	batch?: DeletedTopicCleanup[],
): Promise<boolean> {
	// authorize the delete through the access gate: owner, or admin
	const [topic] = await db.select().from(topics).where(eq(topics.id, topicId))
	if (!topic || !(await isAllowed(userId, "topic:delete", topic))) {
		return false
	}

	// the users that the topic's comments mention, and the copies of every page that shows the topic, read while the
	// rows exist
	const mentionedUserIds = await loadTopicMentionedUserIds(topicId)
	const visitorPagesOfTopic = await loadVisitorPagesOfTopic(topicId)

	// an inspection Topic's checkpoint objects of the finding pass and its own snapshots, listed from storage before the
	// transaction. a public repository's snapshots are shared with every Topic that inspects it, so none is listed
	const inspectionObjectKeys = topic.inspectionKind ? await listInspectionTopicObjectKeys(topicId) : []

	// record every stored object's key and delete the topic in one transaction, so the keys survive the cascade to the
	// sources, findings, invites, subscriptions, and attachment rows. a scan, a podcast episode, and an Inspection keep
	// their rows
	let releasedFeaturedOrders: ReleasedTopicFeaturedOrders = { isHomeOrderReleased: false, releasedProfileUserIds: [] }
	const objectKeys = await db.transaction(async (transaction) => {
		const topicObjectKeys = [...(await loadTopicObjectKeys(topicId, transaction)), ...inspectionObjectKeys]
		await recordPendingObjectDeletions({ handle: transaction, objectKeys: topicObjectKeys })
		// the topic and its podcast episodes leave the home's featured items and their owner's featured profile items
		releasedFeaturedOrders = await releaseTopicFeaturedOrders(topicId, transaction)
		await transaction.delete(topics).where(eq(topics.id, topicId))
		return topicObjectKeys
	})

	const cleanup = async (pendingCacheTags?: Set<string>): Promise<void> => {
		// clear the topic's cached visitor copies, which purges its pages and image files from the edge, and the cached
		// unseen Comment Mentions that its comments held once the rows are gone, then delete the objects and rebuild the
		// topic's Dashboards
		await clearVisitorTopicCaches({
			topicId,
			ownerId: topic.ownerId,
			visibility: topic.visibility,
			isDeleted: true,
			...releasedFeaturedOrders,
			visitorPagesOfTopic,
			pendingCacheTags,
		})
		await clearUnseenCommentMentions(mentionedUserIds)
		if (!batch) {
			await deleteStoredObjects(objectKeys)
		}

		// a deleted public topic's url is gone, so notify IndexNow to drop it
		if (topic.visibility === "public") {
			void notifyIndexNow([`${appUrl()}${toTopicPath(topic)}`])
		}

		// record who deleted the topic. the row is gone, so this event is the only account of who deleted it
		trackEvent("topic_deleted", userId, { ...analyticsProperties, topicId, isTopicOwner: topic.ownerId === userId })
	}
	if (batch) {
		batch.push({ topic: { ownerId: topic.ownerId, teamId: topic.teamId }, objectKeys, cleanup })
	} else {
		await cleanup()
		await rebuildTopicDashboards(topic)
	}
	return true
}

// the keys of every stored object a topic holds: its attachments, its chat attachments, its chat rooms' shared files,
// its podcast episodes' audio, chapter audio, and images, its own image, and its Topic Posts' images and discussion
// audio
async function loadTopicObjectKeys(topicId: string, handle: DbHandle): Promise<string[]> {
	const [
		attachmentRows,
		chatAttachmentObjectKeys,
		chatRoomAttachmentRows,
		podcastEpisodeObjectKeys,
		podcastEpisodeImageRows,
		topicImageRows,
		topicPostObjectKeys,
	] = await Promise.all([
		handle.select({ objectKey: attachments.objectKey }).from(attachments).where(eq(attachments.topicId, topicId)),
		loadChatAttachmentObjectKeys({ topicId }, handle),
		handle
			.select({ objectKey: chatRoomAttachments.objectKey })
			.from(chatRoomAttachments)
			.where(eq(chatRoomAttachments.topicId, topicId)),
		loadTopicPodcastEpisodeObjectKeys(topicId, handle),
		handle
			.select({ id: podcastEpisodes.id, imageHash: podcastEpisodes.imageHash })
			.from(podcastEpisodes)
			.where(and(eq(podcastEpisodes.topicId, topicId), isNotNull(podcastEpisodes.imageHash))),
		handle.select({ hash: topicImages.hash }).from(topicImages).where(eq(topicImages.topicId, topicId)),
		loadTopicPostObjectKeys({ topicId }, handle),
	])
	return [
		...toStoredObjectKeys(attachmentRows),
		...chatAttachmentObjectKeys,
		...toStoredObjectKeys(chatRoomAttachmentRows),
		...podcastEpisodeObjectKeys,
		...podcastEpisodeImageRows.flatMap((episodeRow) =>
			episodeRow.imageHash ? toPodcastEpisodeImageObjectKeys(episodeRow.id, episodeRow.imageHash) : [],
		),
		...topicImageRows.flatMap((imageRow) => toTopicImageObjectKeys(topicId, imageRow.hash)),
		...topicPostObjectKeys,
	]
}

// an inspection Topic's checkpoint objects, and the snapshots that it keeps of a repository that is not public
async function listInspectionTopicObjectKeys(topicId: string): Promise<string[]> {
	// the snapshots sit after the repository's prefix, which the Inspection Repository names
	const [inspectionRepository] = await db
		.select({ githubRepositoryId: inspectionRepositories.githubRepositoryId })
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.topicId, topicId))
	const snapshotKeyPrefixes = inspectionRepository
		? [toInspectionTopicSnapshotKeyPrefix(inspectionRepository.githubRepositoryId, topicId)]
		: []

	// every object under the checkpoints' prefix and the snapshots' prefix
	const keyPrefixes = [toInspectionCheckpointKeyPrefix(topicId), ...snapshotKeyPrefixes]
	const objectKeyLists = await Promise.all(keyPrefixes.map((keyPrefix) => listStoredObjectKeys(keyPrefix)))
	return objectKeyLists.flat()
}
