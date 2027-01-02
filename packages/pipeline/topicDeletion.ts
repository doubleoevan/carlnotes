// deleting a topic that the caller may delete: every row it owns goes in one transaction with its object keys recorded,
// then the objects

import type { AnalyticsEventProperties } from "@carlnotes/contracts/analyticsEvents"
import { toTopicPath } from "@carlnotes/contracts/seo"
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import { type DbHandle, db } from "@carlnotes/db"
import { toInspectionCheckpointKeyPrefix, toInspectionTopicSnapshotKeyPrefix } from "@carlnotes/db/inspectionObjectKeys"
import { clearTopicInspectionContent } from "@carlnotes/db/inspectionRetention"
import { TopicOwnerChangedError } from "@carlnotes/db/personalSourcesLocks"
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
import { trackEvent } from "@carlnotes/server/analytics"
import { appUrl } from "@carlnotes/server/appUrl"
import { and, eq, isNotNull } from "drizzle-orm"
import { loadChatAttachmentObjectKeys } from "./chat/chatAttachmentObjectKeys"
import { rebuildTopicDashboards } from "./dashboardRebuild"
import { notifyIndexNow } from "./indexNow"
import { loadTopicPodcastEpisodeObjectKeys } from "./podcast/removePodcastEpisode"
import { toPodcastEpisodeImageObjectKeys, toTopicImageObjectKeys } from "./topicImages/topicImageFiles"
import { loadTopicPostObjectKeys } from "./topicPosts/topicPostObjectKeys"

// A closing account drains committed cleanups in small groups while keeping featured-order mutations serial.
export type DeletedTopicCleanup = {
	topic: { ownerId: string; teamId: string | null }
	objectKeys: string[]
	cleanUpDeletedTopic: (pendingCacheTags?: Set<string>) => Promise<void>
}

// the topic row to delete, the user who deletes it, and the analytics properties of the delete
type DeleteAllowedTopicOptions = {
	topic: typeof topics.$inferSelect
	actingUserId: string
	analyticsProperties: AnalyticsEventProperties
}

/**
 * Deletes a topic that the acting user may delete, and everything it includes, then runs its cleanup, starts its
 * object deletes, and rebuilds its Dashboards.
 */
export async function deleteAllowedTopic(deleteAllowedTopicOptions: DeleteAllowedTopicOptions): Promise<void> {
	// the delete, its cleanup, and its object deletes, which run without waiting
	const deletedTopicCleanup = await deleteTopicWithDeferredCleanup(deleteAllowedTopicOptions)
	await deletedTopicCleanup.cleanUpDeletedTopic()
	void deleteStoredObjects(deletedTopicCleanup.objectKeys)
	await rebuildTopicDashboards(deleteAllowedTopicOptions.topic)
}

/**
 * Deletes a topic that the acting user may delete, and everything it includes, and returns its cleanup and the keys of
 * its stored objects for the caller to run and delete later.
 */
export async function deleteTopicWithDeferredCleanup({
	topic,
	actingUserId,
	analyticsProperties,
}: DeleteAllowedTopicOptions): Promise<DeletedTopicCleanup> {
	// the users that the topic's comments mention, and the copies of every page that shows the topic, read while the
	// rows exist
	const topicId = topic.id
	const mentionedUserIds = await loadTopicMentionedUserIds(topicId)
	const visitorPagesOfTopic = await loadVisitorPagesOfTopic(topicId)

	// an inspection Topic's checkpoint objects of the finding pass and its own snapshots, listed from storage before the
	// transaction. a public repository's snapshots are shared with every Topic that inspects it, so none is listed
	const inspectionObjectKeys = isInspectionTopic(topic) ? await listInspectionTopicObjectKeys(topicId) : []

	// record every stored object's key and delete the topic in one transaction, so the keys survive the cascade to the
	// sources, findings, invites, subscriptions, and attachment rows. a scan, a podcast episode, and an Inspection keep
	// their rows
	let releasedFeaturedOrders: ReleasedTopicFeaturedOrders = { isHomeOrderReleased: false, releasedProfileUserIds: [] }
	const objectKeys = await db.transaction(async (topicDeleteTransaction) => {
		// block new foreign key references while collecting files and detaching Inspections. a takeover can have given the
		// topic to somebody else since the caller checked who may delete it
		const [lockedTopic] = await topicDeleteTransaction
			.select({ id: topics.id, ownerId: topics.ownerId })
			.from(topics)
			.where(eq(topics.id, topicId))
			.for("update")
		if (lockedTopic && lockedTopic.ownerId !== topic.ownerId) {
			throw new TopicOwnerChangedError()
		}

		// detach the Inspections, and record the files that the cascade would forget
		await clearTopicInspectionContent(topicDeleteTransaction, topicId)
		const topicObjectKeys = [...(await loadTopicObjectKeys(topicId, topicDeleteTransaction)), ...inspectionObjectKeys]
		await recordPendingObjectDeletions({ handle: topicDeleteTransaction, objectKeys: topicObjectKeys })
		// the topic and its podcast episodes leave the home's featured items and their owner's featured profile items
		releasedFeaturedOrders = await releaseTopicFeaturedOrders(topicId, topicDeleteTransaction)
		await topicDeleteTransaction.delete(topics).where(eq(topics.id, topicId))
		return topicObjectKeys
	})

	const cleanUpDeletedTopic = async (pendingCacheTags?: Set<string>): Promise<void> => {
		// clear the topic's cached visitor copies, which purges its pages and image files from the edge, and the cached
		// unseen Comment Mentions that its comments held once the rows are gone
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

		// a deleted public topic's url is gone, so notify IndexNow to drop it
		if (topic.visibility === "public") {
			void notifyIndexNow([`${appUrl()}${toTopicPath(topic)}`])
		}

		// record who deleted the topic. the row is gone, so this event is the only account of who deleted it
		trackEvent("topic_deleted", actingUserId, {
			...analyticsProperties,
			topicId,
			isTopicOwner: topic.ownerId === actingUserId,
		})
	}

	return { topic: { ownerId: topic.ownerId, teamId: topic.teamId }, objectKeys, cleanUpDeletedTopic }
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
		...podcastEpisodeImageRows.flatMap((podcastEpisodeImageRow) =>
			podcastEpisodeImageRow.imageHash
				? toPodcastEpisodeImageObjectKeys(podcastEpisodeImageRow.id, podcastEpisodeImageRow.imageHash)
				: [],
		),
		...topicImageRows.flatMap((topicImageRow) => toTopicImageObjectKeys(topicId, topicImageRow.hash)),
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
