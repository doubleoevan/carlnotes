// the workflow of an account's close: its owned topics a group at a time, their pages and Dashboards, then its row

import {
	ACCOUNT_CLOSE_TOPIC_GROUP_ATTEMPTS,
	type AccountCloseInput,
	toAccountCloseFailureMessage,
} from "@carlnotes/contracts/accountCloseWork"
import { toChunks } from "@carlnotes/contracts/arrays"
import { HEARTBEAT_TIMEOUT_MS } from "@carlnotes/pipeline/stageTimeouts"
import { ApplicationFailure, proxyActivities } from "@temporalio/workflow"
import type * as activities from "./closeAccountActivities"
import type { ClosingAccountDashboardTopic } from "./closeAccountActivities"

// a group of four topic deletes, their cleanups, and their stored object deletes, which heartbeat while they run
const TOPIC_GROUP_TIMEOUT_MS = 30 * 60 * 1000

// the purges, the Dashboard rebuild, the row's delete, and the failure's report, each with three attempts
const ACCOUNT_CLOSE_STEP_TIMEOUT_MS = 10 * 60 * 1000
const ACCOUNT_CLOSE_STEP_ATTEMPTS = 3

// how many edge cache tags one purge sends
const PURGE_CACHE_TAG_CHUNK_SIZE = 100

// a topic group is retried with the group's topics that are left, and its last attempt returns its failures
const { deleteClosingAccountTopicGroupActivity } = proxyActivities<typeof activities>({
	startToCloseTimeout: TOPIC_GROUP_TIMEOUT_MS,
	heartbeatTimeout: HEARTBEAT_TIMEOUT_MS,
	retry: { maximumAttempts: ACCOUNT_CLOSE_TOPIC_GROUP_ATTEMPTS },
})

// the steps after the topics
const {
	purgeClosingAccountCacheTagsActivity,
	rebuildClosingAccountDashboardsActivity,
	deleteClosedAccountActivity,
	reportAccountCloseFailureActivity,
} = proxyActivities<typeof activities>({
	startToCloseTimeout: ACCOUNT_CLOSE_STEP_TIMEOUT_MS,
	retry: { maximumAttempts: ACCOUNT_CLOSE_STEP_ATTEMPTS },
})

/**
 * Closes an account whose request canceled its billing and signed it out. Its owned topics go four at a time, one after
 * another, until a group fails. The deleted topics' pages are purged and their Dashboards rebuilt either way, then the
 * row goes. A failure is reported and clears the account's closing mark, so its user can sign in and close it again.
 */
export async function closeAccountWorkflow(accountCloseInput: AccountCloseInput): Promise<void> {
	// the failures, the edge cache tags to purge, and the topics whose Dashboards to rebuild, one for each team
	const failureMessages: string[] = []
	const cacheTags = new Set<string>()
	const dashboardTopics = new Map<string, ClosingAccountDashboardTopic>()

	// delete the owned topics a group at a time. a failed group stops the deletes of the topics after it
	for (let isLastTopicGroup = false; !isLastTopicGroup && !failureMessages.length; ) {
		try {
			// one group, then its tags and its topics' Dashboards beside the earlier groups'
			const topicGroup = await deleteClosingAccountTopicGroupActivity(accountCloseInput)
			for (const cacheTag of topicGroup.cacheTags) {
				cacheTags.add(cacheTag)
			}
			for (const dashboardTopic of topicGroup.dashboardTopics) {
				dashboardTopics.set(JSON.stringify([dashboardTopic.ownerId, dashboardTopic.teamId]), dashboardTopic)
			}

			// the group's failures, and whether it was the last
			failureMessages.push(...topicGroup.failureMessages)
			isLastTopicGroup = topicGroup.isLastTopicGroup
		} catch (error) {
			failureMessages.push(toAccountCloseFailureMessage(error))
		}
	}

	// purge the edge cache tags in chunks of a hundred, each waiting out any rate limit before the next is sent
	for (const cacheTagChunk of toChunks([...cacheTags], PURGE_CACHE_TAG_CHUNK_SIZE)) {
		await runStep(() => purgeClosingAccountCacheTagsActivity(cacheTagChunk), failureMessages)
	}

	// rebuild the deleted topics' Dashboards once
	if (dashboardTopics.size) {
		await runStep(() => rebuildClosingAccountDashboardsActivity([...dashboardTopics.values()]), failureMessages)
	}

	// delete the row once every topic is gone
	if (!failureMessages.length) {
		await runStep(() => deleteClosedAccountActivity(accountCloseInput), failureMessages)
	}

	// report a close that failed, and fail the workflow, so a later close may start it again
	if (failureMessages.length) {
		await reportAccountCloseFailureActivity({ userId: accountCloseInput.userId, failureMessages })
		throw ApplicationFailure.nonRetryable(failureMessages.join("\n"), "AccountCloseFailed")
	}
}

// run one step, keeping its failure so that the steps after it still run
async function runStep(runActivity: () => Promise<void>, failureMessages: string[]): Promise<void> {
	try {
		await runActivity()
	} catch (error) {
		failureMessages.push(toAccountCloseFailureMessage(error))
	}
}
