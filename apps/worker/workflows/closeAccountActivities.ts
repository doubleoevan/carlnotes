// the activities of an account's close: deleting its owned topics a group at a time, purging their pages, rebuilding
// their Dashboards, deleting the account's row, and reporting a close that failed

import {
	ACCOUNT_CLOSE_TOPIC_GROUP_ATTEMPTS,
	type AccountCloseInput,
	toAccountCloseFailureMessage,
} from "@carlnotes/contracts/accountCloseWork"
import { db } from "@carlnotes/db"
import { clearAccountClosing, clearAccountPages, keepReportsOnOtherOwnersTopics } from "@carlnotes/db/accountClosing"
import { deleteDashboardSnapshotRows, toPersonalDashboardSubjects } from "@carlnotes/db/dashboardSnapshotRows"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { deleteStoredObjects, recordPendingObjectDeletions } from "@carlnotes/db/store"
import { deleteUncheckedImage } from "@carlnotes/db/uncheckedImages"
import { deleteLiteLLMKey } from "@carlnotes/models/litellmProxy"
import {
	deleteQueuedChatAttachments,
	queueChatAttachmentDeletions,
} from "@carlnotes/pipeline/chat/chatAttachmentObjectKeys"
import { rebuildPlatformDashboard, rebuildTopicDashboards } from "@carlnotes/pipeline/dashboardRebuild"
import { type DeletedTopicCleanup, deleteTopicWithDeferredCleanup } from "@carlnotes/pipeline/topicDeletion"
import { loadTopicPostObjectKeys } from "@carlnotes/pipeline/topicPosts/topicPostObjectKeys"
import { trackEvent } from "@carlnotes/server/analytics"
import { purgeEdgeCacheTagsAndWait } from "@carlnotes/server/edgePurge"
import { reportError } from "@carlnotes/server/monitoring"
import { Context } from "@temporalio/activity"
import { asc, eq } from "drizzle-orm"
import { runWithHeartbeat } from "../activityHeartbeat"

// how many owned topics one group deletes, one after another
const ACCOUNT_CLOSE_TOPIC_GROUP_SIZE = 4

// the topic whose Dashboards a deleted topic leaves stale
export type ClosingAccountDashboardTopic = DeletedTopicCleanup["topic"]

// what a group's committed deletes leave to the workflow: the edge cache tags to purge, the topics whose Dashboards to
// rebuild, and the failures. a retry of the group starts from the work its last heartbeat saved
type ClosingAccountTopicWork = {
	cacheTags: string[]
	dashboardTopics: ClosingAccountDashboardTopic[]
	failureMessages: string[]
}

// a group's work, and whether the group was the account's last
export type ClosingAccountTopicGroup = ClosingAccountTopicWork & { isLastTopicGroup: boolean }

/**
 * Deletes the next group of the closing account's owned topics one after another, then runs each committed delete's
 * cleanup and deletes its stored objects. A failed delete is retried with the group's topics that are left, and the
 * group returns its failed cleanups with the last attempt's failed delete.
 */
export async function deleteClosingAccountTopicGroupActivity({
	userId,
	actingUserId,
	analyticsProperties,
}: AccountCloseInput): Promise<ClosingAccountTopicGroup> {
	// the work that an earlier attempt of the group committed, which its last heartbeat sent
	const { attempt: topicGroupAttempt, heartbeatDetails } = Context.current().info
	const committedWork = (heartbeatDetails as ClosingAccountTopicWork | undefined) ?? {
		cacheTags: [],
		dashboardTopics: [],
		failureMessages: [],
	}
	const cacheTags = new Set(committedWork.cacheTags)
	const dashboardTopics = [...committedWork.dashboardTopics]
	const cleanupFailureMessages = [...committedWork.failureMessages]
	const toHeartbeatDetails = (): ClosingAccountTopicWork => ({
		cacheTags: [...cacheTags],
		dashboardTopics,
		failureMessages: cleanupFailureMessages,
	})

	// the next group of the account's owned topics
	const ownedTopics = await db
		.select()
		.from(topics)
		.where(eq(topics.ownerId, userId))
		.orderBy(asc(topics.id))
		.limit(ACCOUNT_CLOSE_TOPIC_GROUP_SIZE)

	// delete the group and clean up after every committed delete, even if a later one failed
	const deleteFailure = await runWithHeartbeat(
		async () => {
			// the failed delete that stopped the group, and each committed delete's stored objects
			let topicDeleteFailure: unknown
			const deletedObjectKeys: string[] = []
			const chatDeletionBatches: string[] = []

			// delete the topics one at a time, and run each committed delete's cleanup before the next delete, so the
			// heartbeat holds its cache tags and Dashboard topic if the worker stops. a failed delete stops the group, and
			// a failed cleanup is kept with the committed work, because a retry no longer finds its deleted topic
			try {
				for (const topic of ownedTopics) {
					const deletedTopicCleanup = await deleteTopicWithDeferredCleanup({ topic, actingUserId, analyticsProperties })

					// keep the delete's stored objects and Dashboard topic
					deletedObjectKeys.push(...deletedTopicCleanup.objectKeys)
					if (deletedTopicCleanup.chatDeletionBatchId) {
						chatDeletionBatches.push(deletedTopicCleanup.chatDeletionBatchId)
					}
					dashboardTopics.push(deletedTopicCleanup.topic)

					// run the delete's cleanup, keeping a failed cleanup's failure
					await deletedTopicCleanup.cleanUpDeletedTopic(cacheTags).catch((cleanupError: unknown) => {
						cleanupFailureMessages.push(toAccountCloseFailureMessage(cleanupError))
					})
				}
			} catch (error) {
				topicDeleteFailure = error
			}

			// delete the group's stored objects before the next group starts
			await deleteStoredObjects(deletedObjectKeys)
			for (const batchId of chatDeletionBatches) {
				await deleteQueuedChatAttachments(batchId)
			}
			return topicDeleteFailure
		},
		{ toHeartbeatDetails },
	)

	// send the committed work before a failed attempt ends, so the retry continues it. a failed delete is retried, and a
	// failed cleanup is not, because its topic is gone
	Context.current().heartbeat(toHeartbeatDetails())
	if (deleteFailure !== undefined && topicGroupAttempt < ACCOUNT_CLOSE_TOPIC_GROUP_ATTEMPTS) {
		throw deleteFailure
	}

	// the committed work, with the last attempt's failed delete before the failed cleanups
	const deleteFailureMessages = deleteFailure === undefined ? [] : [toAccountCloseFailureMessage(deleteFailure)]
	return {
		...toHeartbeatDetails(),
		failureMessages: [...deleteFailureMessages, ...cleanupFailureMessages],
		isLastTopicGroup: ownedTopics.length < ACCOUNT_CLOSE_TOPIC_GROUP_SIZE,
	}
}

/**
 * Purges one chunk of the closed topics' edge cache tags, waiting out any rate limit before it returns.
 */
export async function purgeClosingAccountCacheTagsActivity(cacheTags: string[]): Promise<void> {
	await purgeEdgeCacheTagsAndWait(...cacheTags)
}

/**
 * Rebuilds the Dashboards that the closing account's deleted topics left stale, once for every topic.
 */
export async function rebuildClosingAccountDashboardsActivity(
	dashboardTopics: ClosingAccountDashboardTopic[],
): Promise<void> {
	await rebuildTopicDashboards(...dashboardTopics)
}

/**
 * Deletes the closed account's row with everything it keeps outside its topics, then a LiteLLM key stored while it was
 * closing, its pages at the edge, and its stored objects.
 */
export async function deleteClosedAccountActivity({
	userId,
	actingUserId,
	deletedLiteLLMVirtualKey,
	analyticsProperties,
}: AccountCloseInput): Promise<void> {
	// record the keys of everything kept in chat, on any topic, of the topic posts written on other users' topics, of
	// the Dashboards' share images, of the avatar, and of the user's unchecked avatar, then delete the user row
	// and the unchecked image's row in one transaction, so the keys survive the cascade
	const { deletedUserRow, objectKeys, chatDeletionBatchId } = await db.transaction(async (accountDeleteTransaction) => {
		// Block new references before queueing the files that would lose their rows.
		await accountDeleteTransaction.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update")
		const chatDeletionBatchId = await queueChatAttachmentDeletions({ userId }, accountDeleteTransaction)
		// Collect the remaining account objects.

		const topicPostObjectKeys = await loadTopicPostObjectKeys({ authorUserId: userId }, accountDeleteTransaction)
		const dashboardImageKeys = await deleteDashboardSnapshotRows(
			accountDeleteTransaction,
			toPersonalDashboardSubjects(userId),
		)
		await keepReportsOnOtherOwnersTopics(userId, accountDeleteTransaction)
		const [deletedUserRow] = await accountDeleteTransaction.delete(users).where(eq(users.id, userId)).returning({
			litellmVirtualKey: users.litellmVirtualKey,
			avatarKey: users.avatarKey,
			uncheckedAvatarKey: users.uncheckedAvatarKey,
		})
		await deleteUncheckedImage(accountDeleteTransaction, { subjectKind: "userAvatar", subjectId: userId })

		// every key as pending
		const objectKeys = [
			...topicPostObjectKeys,
			...dashboardImageKeys,
			...(deletedUserRow?.avatarKey ? [deletedUserRow.avatarKey] : []),
			...(deletedUserRow?.uncheckedAvatarKey ? [deletedUserRow.uncheckedAvatarKey] : []),
		]
		await recordPendingObjectDeletions({ handle: accountDeleteTransaction, objectKeys })
		return { deletedUserRow, objectKeys, chatDeletionBatchId }
	})

	// delete a LiteLLM key that was stored while the account was closing.
	// a failed delete is reported, and the close goes on
	if (deletedUserRow?.litellmVirtualKey && deletedUserRow.litellmVirtualKey !== deletedLiteLLMVirtualKey) {
		await deleteLiteLLMKey(deletedUserRow.litellmVirtualKey).catch((error: unknown) => {
			console.error(`could not delete the litellm key stored while closing the account of user ${userId}`, error)
			reportError(error, "worker", { userId })
		})
	}

	// the row is gone, so this analytics event is the only record of who closed it. a retry that finds the row gone
	// sends none
	if (deletedUserRow) {
		trackEvent("account_deleted", actingUserId, {
			...analyticsProperties,
			targetUserId: userId,
			isSelf: actingUserId === userId,
		})
	}

	// clear the profile and the Topic and Podcast Dashboards, with the account's avatar at the edge, now that the row
	// is gone. then rebuild the platform Dashboard and delete the objects, whose keys the pending deletions keep
	await clearAccountPages(userId)
	await rebuildPlatformDashboard(true)
	await deleteStoredObjects(objectKeys)
	await deleteQueuedChatAttachments(chatDeletionBatchId)
}

// the closing account, and the failures that stopped its close
type ReportAccountCloseFailureOptions = { userId: string; failureMessages: string[] }

/**
 * Reports the one failure that stopped an account's close, or every failure together, then clears the account's
 * closing mark, so its user can sign in and close it again.
 */
export async function reportAccountCloseFailureActivity({
	userId,
	failureMessages,
}: ReportAccountCloseFailureOptions): Promise<void> {
	// the one failure, or every failure together
	const accountCloseErrors = failureMessages.map((failureMessage) => new Error(failureMessage))
	const reportedAccountCloseError =
		accountCloseErrors.length === 1
			? accountCloseErrors[0]
			: new AggregateError(accountCloseErrors, "Account topic deletion failed")
	reportError(reportedAccountCloseError, "worker", { userId })
	await clearAccountClosing(userId)
}
