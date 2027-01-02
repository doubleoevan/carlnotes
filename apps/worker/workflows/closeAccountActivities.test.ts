// account close activity tests: a topic group deletes its topics one at a time, a failed delete cleans up the committed
// deletes before it, a retry continues their work and keeps their failed cleanups, the row's delete records every key
// the account kept and runs its row's steps before the rebuild, a LiteLLM key stored while the account was closing goes
// too, and a failure is reported and clears the closing mark

import { afterEach, expect, mock, spyOn, test } from "bun:test"
import type { AccountCloseInput } from "@carlnotes/contracts/accountCloseWork"
import * as clearPagesModule from "@carlnotes/db/clearPages"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { topics } from "@carlnotes/db/schema/topics"
import * as store from "@carlnotes/db/store"
import * as litellmProxy from "@carlnotes/models/litellmProxy"
import * as dashboardRebuild from "@carlnotes/pipeline/dashboardRebuild"
import * as topicDeletion from "@carlnotes/pipeline/topicDeletion"
import * as analytics from "@carlnotes/server/analytics"
import * as monitoring from "@carlnotes/server/monitoring"
import { MockActivityEnvironment } from "@temporalio/testing"
import { getTableColumns } from "drizzle-orm"
import {
	type ClosingAccountTopicGroup,
	deleteClosedAccountActivity,
	deleteClosingAccountTopicGroupActivity,
	reportAccountCloseFailureActivity,
} from "./closeAccountActivities"

// the connection pool's own query and the spies, put back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// a close of user-1's own account, which read no LiteLLM key
const ACCOUNT_CLOSE_INPUT: AccountCloseInput = {
	userId: "user-1",
	actingUserId: "user-1",
	deletedLiteLLMVirtualKey: null,
	analyticsProperties: {},
}

// run the topic group activity of user-1's close in the mock activity context
function runTopicGroupActivity(activityEnvironment: MockActivityEnvironment): Promise<ClosingAccountTopicGroup> {
	return activityEnvironment.run(
		deleteClosingAccountTopicGroupActivity,
		ACCOUNT_CLOSE_INPUT,
	) as Promise<ClosingAccountTopicGroup>
}

// the topic group select returns a row of each topic id with its other columns null, and the other queries return no
// rows
function stubOwnedTopics(topicIds: string[]): SentQuery[] {
	const otherColumnValues = Object.keys(getTableColumns(topics))
		.slice(1)
		.map(() => null)
	return stubConnectionPool(({ text }) =>
		text.includes('from "topics"') ? topicIds.map((topicId) => [topicId, ...otherColumnValues]) : [],
	)
}

// the topic whose delete fails, and the topic whose cleanup fails
type FailingTopicIds = { deleteFailure?: string; cleanupFailure?: string }

// the topics deleted and cleaned up, in order, and the most deletes that ran at once
type TopicDeleteRecord = {
	deletedTopicIds: string[]
	cleanedTopicIds: string[]
	readMaxRunningDeleteCount: () => number
}

// a topic delete that takes a moment, records how many deletes overlap, and queues a cleanup that adds the topic's tag
function stubTopicDeletes(failingTopicIds: FailingTopicIds = {}): TopicDeleteRecord {
	// the deletes that ran, the most that overlapped, and the cleanups that finished
	const deletedTopicIds: string[] = []
	const cleanedTopicIds: string[] = []
	let runningDeleteCount = 0
	let maxRunningDeleteCount = 0

	// each delete overlaps any other that runs, then returns its cleanup, or fails if the test says so
	spyOn(topicDeletion, "deleteTopicWithDeferredCleanup").mockImplementation(async ({ topic }) => {
		// count the deletes running while this one takes a moment
		runningDeleteCount += 1
		maxRunningDeleteCount = Math.max(maxRunningDeleteCount, runningDeleteCount)
		await Bun.sleep(5)
		runningDeleteCount -= 1

		// fail, or return the cleanup
		if (topic.id === failingTopicIds.deleteFailure) {
			throw new Error("delete failed")
		}
		deletedTopicIds.push(topic.id)
		return {
			topic: { ownerId: "user-1", teamId: topic.id === "topic-1" ? "team-1" : null },
			objectKeys: [`objects/${topic.id}`],
			chatDeletionBatchId: null,
			cleanUpDeletedTopic: async (cacheTags) => {
				if (topic.id === failingTopicIds.cleanupFailure) {
					throw new Error("cache failed")
				}
				cacheTags?.add(`topic:${topic.id}`)
				cleanedTopicIds.push(topic.id)
			},
		}
	})
	return { deletedTopicIds, cleanedTopicIds, readMaxRunningDeleteCount: () => maxRunningDeleteCount }
}

test("a topic group deletes four topics one at a time, then deletes their objects", async () => {
	// four owned topics, and stubbed object deletes
	stubOwnedTopics(["topic-1", "topic-2", "topic-3", "topic-4"])
	const { deletedTopicIds, readMaxRunningDeleteCount } = stubTopicDeletes()
	const deleteStoredObjectsSpy = spyOn(store, "deleteStoredObjects").mockResolvedValue(undefined)

	// the deletes never overlap, and a full group may not be the last
	const topicGroup = await runTopicGroupActivity(new MockActivityEnvironment())
	expect(deletedTopicIds).toEqual(["topic-1", "topic-2", "topic-3", "topic-4"])
	expect(readMaxRunningDeleteCount()).toBe(1)
	expect(topicGroup.isLastTopicGroup).toBe(false)
	expect(topicGroup.failureMessages).toEqual([])

	// the group's objects are deleted once, and its tags and Dashboard topics are returned
	expect(deleteStoredObjectsSpy.mock.calls).toEqual([
		[["objects/topic-1", "objects/topic-2", "objects/topic-3", "objects/topic-4"]],
	])
	expect(topicGroup.cacheTags).toEqual(["topic:topic-1", "topic:topic-2", "topic:topic-3", "topic:topic-4"])
	expect(topicGroup.dashboardTopics).toHaveLength(4)
})

// each committed delete's cleanup runs before the next delete, so a stopped worker's heartbeat already holds its work
test("each committed delete is cleaned up before the next delete starts", async () => {
	// two owned topics, and a record of every delete and cleanup in the order they ran
	stubOwnedTopics(["topic-1", "topic-2"])
	spyOn(store, "deleteStoredObjects").mockResolvedValue(undefined)
	const topicGroupSteps: string[] = []
	spyOn(topicDeletion, "deleteTopicWithDeferredCleanup").mockImplementation(async ({ topic }) => {
		topicGroupSteps.push(`delete ${topic.id}`)
		return {
			topic: { ownerId: "user-1", teamId: null },
			objectKeys: [],
			chatDeletionBatchId: null,
			cleanUpDeletedTopic: async () => {
				topicGroupSteps.push(`clean up ${topic.id}`)
			},
		}
	})

	// the deletes and cleanups alternate
	await runTopicGroupActivity(new MockActivityEnvironment())
	expect(topicGroupSteps).toEqual(["delete topic-1", "clean up topic-1", "delete topic-2", "clean up topic-2"])
})

test("a group of fewer than four topics is the last", async () => {
	stubOwnedTopics(["topic-1"])
	stubTopicDeletes()
	spyOn(store, "deleteStoredObjects").mockResolvedValue(undefined)
	const topicGroup = await runTopicGroupActivity(new MockActivityEnvironment())
	expect(topicGroup.isLastTopicGroup).toBe(true)
})

test("a failed delete cleans up the committed deletes before it and sends their work before the retry", async () => {
	// three owned topics, the third's delete fails, and the first's cleanup fails
	stubOwnedTopics(["topic-1", "topic-2", "topic-3"])
	const { cleanedTopicIds } = stubTopicDeletes({ deleteFailure: "topic-3", cleanupFailure: "topic-1" })
	const deleteStoredObjectsSpy = spyOn(store, "deleteStoredObjects").mockResolvedValue(undefined)

	// the first attempt fails with the delete's error, for a retry
	const activityEnvironment = new MockActivityEnvironment({ attempt: 1 })
	const heartbeatDetails: unknown[] = []
	activityEnvironment.on("heartbeat", (heartbeatDetail: unknown) => heartbeatDetails.push(heartbeatDetail))
	const topicGroupFailure = await runTopicGroupActivity(activityEnvironment).catch((error: unknown) => error)
	expect(topicGroupFailure).toMatchObject({ message: "delete failed" })

	// the committed deletes' cleanups ran, their objects were deleted, and their work went out in the last heartbeat
	expect(cleanedTopicIds).toEqual(["topic-2"])
	expect(deleteStoredObjectsSpy.mock.calls).toEqual([[["objects/topic-1", "objects/topic-2"]]])
	expect(heartbeatDetails.at(-1)).toEqual({
		cacheTags: ["topic:topic-2"],
		dashboardTopics: [
			{ ownerId: "user-1", teamId: "team-1" },
			{ ownerId: "user-1", teamId: null },
		],
		failureMessages: ["cache failed"],
	})
})

// a failed cleanup is not retried, because a retry no longer finds its deleted topic, so its failure is kept
test("a cleanup that fails without a failed delete ends the group's attempt with its failure", async () => {
	// two owned topics, and the first's cleanup fails
	stubOwnedTopics(["topic-1", "topic-2"])
	stubTopicDeletes({ cleanupFailure: "topic-1" })
	spyOn(store, "deleteStoredObjects").mockResolvedValue(undefined)

	// the first attempt returns the failure instead of throwing for a retry
	const topicGroup = await runTopicGroupActivity(new MockActivityEnvironment({ attempt: 1 }))
	expect(topicGroup.failureMessages).toEqual(["cache failed"])
	expect(topicGroup.cacheTags).toEqual(["topic:topic-2"])
})

// a retry that deletes the rest returns the cleanup failure that an earlier attempt's heartbeat sent
test("a retry returns the cleanup failures of an earlier attempt", async () => {
	// the earlier attempt's work with its failed cleanup, and one topic left
	stubOwnedTopics(["topic-3"])
	stubTopicDeletes()
	spyOn(store, "deleteStoredObjects").mockResolvedValue(undefined)
	const earlierWork = { cacheTags: [], dashboardTopics: [], failureMessages: ["cache failed"] }

	// the retry deletes the topic and returns the earlier failure
	const topicGroup = await runTopicGroupActivity(
		new MockActivityEnvironment({ attempt: 2, heartbeatDetails: earlierWork }),
	)
	expect(topicGroup.failureMessages).toEqual(["cache failed"])
	expect(topicGroup.cacheTags).toEqual(["topic:topic-3"])
})

test("the last attempt returns every failure with the committed work, the earlier attempts' work included", async () => {
	// the earlier attempt's work, and one topic left whose delete fails again, with a cleanup that fails too
	stubOwnedTopics(["topic-1", "topic-3"])
	stubTopicDeletes({ deleteFailure: "topic-3", cleanupFailure: "topic-1" })
	spyOn(store, "deleteStoredObjects").mockResolvedValue(undefined)
	const earlierWork = {
		cacheTags: ["topic:topic-2"],
		dashboardTopics: [{ ownerId: "user-1", teamId: null }],
		failureMessages: [],
	}

	// both failures are returned, with the earlier attempt's work kept
	const topicGroup = await runTopicGroupActivity(
		new MockActivityEnvironment({ attempt: 3, heartbeatDetails: earlierWork }),
	)
	expect(topicGroup.failureMessages).toEqual(["delete failed", "cache failed"])
	expect(topicGroup.cacheTags).toEqual(["topic:topic-2"])
	expect(topicGroup.dashboardTopics).toEqual([
		{ ownerId: "user-1", teamId: null },
		{ ownerId: "user-1", teamId: "team-1" },
	])
	expect(topicGroup.isLastTopicGroup).toBe(true)
})

// the user row's delete returns the LiteLLM key, the avatar, and the unchecked avatar given, and the chat attachment
// read returns one key. returns each query sent
function stubClosedUserRow(deletedUserRow: (string | null)[]): SentQuery[] {
	return stubConnectionPool(({ text }) => {
		if (text.startsWith('delete from "users"')) {
			return [deletedUserRow]
		}
		// Simulate one queued key and its post-commit read.
		if (text.includes('from "chat_attachments"')) {
			return [[]]
		}
		return text.includes('from "pending_object_deletions"') ? [["topics/t1/chat-attachments/user-1/a1/notes.pdf"]] : []
	})
}

// the spies on the pages' clear and the object deletes
type ClosedAccountStepSpies = {
	clearPagesSpy: ReturnType<typeof spyOn<typeof clearPagesModule, "clearPages">>
	deleteStoredObjectsSpy: ReturnType<typeof spyOn<typeof store, "deleteStoredObjects">>
}

// the row's delete and the steps after it, with the Dashboards, the pages, and the object deletes spied
function stubClosedAccountSteps(): ClosedAccountStepSpies {
	spyOn(dashboardRebuild, "rebuildPlatformDashboard").mockResolvedValue(undefined)
	return {
		clearPagesSpy: spyOn(clearPagesModule, "clearPages").mockResolvedValue(undefined),
		deleteStoredObjectsSpy: spyOn(store, "deleteStoredObjects").mockResolvedValue(undefined),
	}
}

test("the row's delete records every key the account kept and deletes its objects and pages after it", async () => {
	// a user with an avatar, an unchecked avatar, and one chat attachment
	const { clearPagesSpy, deleteStoredObjectsSpy } = stubClosedAccountSteps()
	const avatarKeys = ["avatars/user-1/3f2a.png", "avatars/user-1/7d4e.png"]
	const sentQueries = stubClosedUserRow([null, ...avatarKeys])
	await deleteClosedAccountActivity(ACCOUNT_CLOSE_INPUT)

	// Queue chat keys before the cascade and avatars once the delete returns them.
	const pendingObjectDeletionInserts = sentQueries.filter(({ text }) =>
		text.startsWith('insert into "pending_object_deletions"'),
	)
	const userDeleteIndex = sentQueries.findIndex(({ text }) => text.startsWith('delete from "users"'))
	expect(pendingObjectDeletionInserts).toHaveLength(2)
	// Check the queue writes on opposite sides of the cascade.
	expect(sentQueries.indexOf(pendingObjectDeletionInserts[0] as SentQuery)).toBeLessThan(userDeleteIndex)
	expect(pendingObjectDeletionInserts[0]?.text).toContain('from "chat_attachments"')
	expect(sentQueries.indexOf(pendingObjectDeletionInserts[1] as SentQuery)).toBeGreaterThan(userDeleteIndex)
	expect(pendingObjectDeletionInserts[1]?.values).toEqual(expect.arrayContaining(avatarKeys))

	// the objects, the unchecked image's row, and the profile, Dashboards, and avatar at the edge go after it
	expect(deleteStoredObjectsSpy.mock.calls).toEqual([
		[avatarKeys],
		[["topics/t1/chat-attachments/user-1/a1/notes.pdf"]],
	])
	const uncheckedImageDelete = sentQueries.find(({ text }) => text.startsWith('delete from "unchecked_images"'))
	expect(uncheckedImageDelete?.values).toEqual(["userAvatar", "user-1"])
	expect(clearPagesSpy).toHaveBeenCalledWith({
		profileUserIds: ["user-1"],
		dashboardSubjects: [
			{ dashboardKind: "topicDashboard", subjectId: "user-1" },
			{ dashboardKind: "podcastDashboard", subjectId: "user-1" },
		],
		extraCacheTags: ["user-avatar:user-1"],
	})
})

// the steps that need the row's data run right after its delete, so a failed rebuild leaves nothing a retry cannot do
test("a failed platform Dashboard rebuild comes after the row's key delete, event, and page clear", async () => {
	// a user with a key stored while closing, and a rebuild that fails
	const { clearPagesSpy } = stubClosedAccountSteps()
	spyOn(dashboardRebuild, "rebuildPlatformDashboard").mockRejectedValue(new Error("rebuild failed"))
	const deleteLiteLLMKeySpy = spyOn(litellmProxy, "deleteLiteLLMKey").mockResolvedValue(undefined)
	const trackEventSpy = spyOn(analytics, "trackEvent").mockImplementation(() => {})
	stubClosedUserRow(["sk-late", null, null])

	// the activity fails, after the key delete, the event, and the page clear
	await expect(deleteClosedAccountActivity(ACCOUNT_CLOSE_INPUT)).rejects.toThrow("rebuild failed")
	expect(deleteLiteLLMKeySpy).toHaveBeenCalledWith("sk-late")
	expect(trackEventSpy.mock.calls.map(([event]) => event)).toEqual(["account_deleted"])
	expect(clearPagesSpy).toHaveBeenCalledTimes(1)
})

test("a LiteLLM key stored while the account was closing is deleted, and the key the request deleted is not", async () => {
	// the row's delete returns a key that the request never read
	stubClosedAccountSteps()
	const deleteLiteLLMKeySpy = spyOn(litellmProxy, "deleteLiteLLMKey").mockResolvedValue(undefined)
	stubClosedUserRow(["sk-late", null, null])
	await deleteClosedAccountActivity(ACCOUNT_CLOSE_INPUT)
	expect(deleteLiteLLMKeySpy.mock.calls).toEqual([["sk-late"]])

	// a failed delete of the late key is reported, and the close still finishes
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})
	spyOn(console, "error").mockImplementation(() => {})
	deleteLiteLLMKeySpy.mockRejectedValue(new Error("litellm key/delete failed: 500"))
	await deleteClosedAccountActivity(ACCOUNT_CLOSE_INPUT)
	expect(reportErrorSpy.mock.calls[0]?.[2]).toEqual({ userId: "user-1" })

	// the key that the request deleted is not deleted a second time
	deleteLiteLLMKeySpy.mockClear()
	stubClosedUserRow(["sk-stored", null, null])
	await deleteClosedAccountActivity({ ...ACCOUNT_CLOSE_INPUT, deletedLiteLLMVirtualKey: "sk-stored" })
	expect(deleteLiteLLMKeySpy).not.toHaveBeenCalled()
})

test("a failed close reports its one failure, or every failure together, and clears the closing mark", async () => {
	// a spied report and the mark's write
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})
	const sentQueries = stubConnectionPool()

	// one failure is reported as itself
	await reportAccountCloseFailureActivity({ userId: "user-1", failureMessages: ["delete failed"] })
	expect(reportErrorSpy.mock.calls[0]?.[0]).toMatchObject({ message: "delete failed" })
	expect(reportErrorSpy.mock.calls[0]?.[1]).toBe("worker")

	// two failures are reported together
	await reportAccountCloseFailureActivity({ userId: "user-1", failureMessages: ["delete failed", "cache failed"] })
	const aggregateFailure = reportErrorSpy.mock.calls[1]?.[0] as AggregateError
	expect(aggregateFailure).toBeInstanceOf(AggregateError)
	expect(aggregateFailure.errors.map((error: Error) => error.message)).toEqual(["delete failed", "cache failed"])

	// each report clears the mark
	const closingMarkClears = sentQueries.filter(
		({ text, values }) => text.startsWith('update "users"') && text.includes('"closing_at" =') && values.includes(null),
	)
	expect(closingMarkClears).toHaveLength(2)
})

test("closing the owner locks the Topic and clears retained Inspections before removal", async () => {
	// use the real delete transaction with one retained Inspection and one pending Topic upload
	const emptyTopicFields = Object.keys(getTableColumns(topics))
		.slice(1)
		.map(() => null)
	// return the owned Topic and the billed Inspection under the deletion locks
	const accountClosureQueries = stubConnectionPool(({ text }) => {
		if (text.includes('from "topics"') && text.includes('"topics"."owner_id"')) {
			return [["owned", ...emptyTopicFields]]
		}
		// the locked row still has content to clear
		if (text.includes('from "inspections"') && text.includes("num_nonnulls")) {
			return [["billed", true, null, null, null, "platform", "full", "private", null, null, null]]
		}
		return text.includes('from "attachments"') ? [["attachment-1", "topic-upload"]] : []
	})
	// run the account activity with no external side effects
	const deleteStoredObjectsSpy = spyOn(store, "deleteStoredObjects").mockResolvedValue()
	spyOn(analytics, "trackEvent").mockImplementation(() => {})
	await runTopicGroupActivity(new MockActivityEnvironment())
	const topicLockIndex = accountClosureQueries.findIndex(
		({ text }) => text.includes('from "topics"') && text.endsWith("for update"),
	)
	const inspectionCleanupIndex = accountClosureQueries.findIndex(({ text }) => text.startsWith('update "inspections"'))
	const topicDeletionIndex = accountClosureQueries.findIndex(({ text }) => text.startsWith('delete from "topics"'))
	// the foreign key may detach the accounting row only after the scrub
	expect(topicLockIndex).toBeGreaterThan(-1)
	expect(inspectionCleanupIndex).toBeGreaterThan(topicLockIndex)
	expect(topicDeletionIndex).toBeGreaterThan(inspectionCleanupIndex)
	expect(accountClosureQueries[inspectionCleanupIndex]?.text).toContain('"read_evidence" =')
	expect(deleteStoredObjectsSpy).toHaveBeenCalledWith(["topic-upload"])
})
