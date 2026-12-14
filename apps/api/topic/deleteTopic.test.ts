// Topic delete tests for an inspection Topic: the Inspections keep their rows, the finding pass's checkpoint objects
// and the Topic's own snapshots are recorded and deleted, no shared snapshot is touched, a Topic of any other kind
// lists no checkpoint, and the delete returns before its objects are deleted
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import {
	ADMIN_USER_ACCESS_ROW,
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toTableRow,
} from "@carlnotes/db/connectionPoolStub"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { topics } from "@carlnotes/db/schema/topics"
import * as store from "@carlnotes/db/store"
import * as feedCaches from "@carlnotes/db/topicFeedCaches"
import * as dashboardRebuild from "@carlnotes/pipeline/dashboardRebuild"
import { TEST_ANALYTICS_PROPERTIES } from "../analyticsTestFixtures"
import { deleteTopic } from "./deleteTopic"

// the two checkpoint objects that the Topic's finding pass wrote at two commits, and the snapshot that the Topic keeps
// of a repository that is not public
const CHECKPOINT_KEYS = [
	"inspections/checkpoints/topic-1/abc/f00d.json",
	"inspections/checkpoints/topic-1/def/f00d.json",
]
const TOPIC_SNAPSHOT_KEYS = ["inspections/snapshots/42/topics/topic-1/abc/f00d.tar.gz"]

// a private Topic owned by owner-1, of the given inspection kind or of none
function toTopicRow(inspectionKind: string | null): unknown[] {
	const createdAt = "2026-11-01 00:00:00+00"
	return toTableRow(topics, {
		id: "topic-1",
		ownerId: "owner-1",
		name: "carlnotes",
		prompt: "carlnotes",
		frequency: "weekly",
		visibility: "private",
		tags: [],
		inspectionKind,
		createdAt,
		updatedAt: createdAt,
	})
}

// the storage listing and delete, the caches, and the Dashboards, each stubbed, and an in-memory Redis
let listStoredObjectKeysSpy: ReturnType<typeof spyOn<typeof store, "listStoredObjectKeys">>
let deleteStoredObjectsSpy: ReturnType<typeof spyOn<typeof store, "deleteStoredObjects">>
beforeEach(() => {
	stubRedisClient()
	listStoredObjectKeysSpy = spyOn(store, "listStoredObjectKeys").mockImplementation(async (keyPrefix) =>
		keyPrefix.startsWith("inspections/checkpoints/") ? CHECKPOINT_KEYS : TOPIC_SNAPSHOT_KEYS,
	)
	deleteStoredObjectsSpy = spyOn(store, "deleteStoredObjects").mockResolvedValue(undefined)

	// the caches and the Dashboards, which these tests do not read
	spyOn(feedCaches, "clearVisitorTopicCaches").mockResolvedValue(undefined)
	spyOn(dashboardRebuild, "rebuildTopicDashboards").mockResolvedValue(undefined)
})

// put the connection pool, Redis, and every spy back after each test
afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
	mock.restore()
})

// delete topic-1 as an admin, with the Topic row of the given kind and the Inspection Repository's GitHub id if it has one,
// and return each query sent
async function deleteTopicAsAdmin(inspectionKind: string | null, githubRepositoryId?: number): Promise<SentQuery[]> {
	// the Topic's row and its Inspection Repository's GitHub id
	const sentQueries = stubConnectionPool(({ text }) => {
		if (text.startsWith("select") && text.includes('from "topics" where "topics"."id" = $1')) {
			return [toTopicRow(inspectionKind)]
		}
		if (text.includes('from "topic_repositories"')) {
			return githubRepositoryId === undefined ? [] : [[githubRepositoryId]]
		}

		// the admin's access row, and no rows for anything else
		return text.startsWith("select") && text.includes('from "users"') ? [ADMIN_USER_ACCESS_ROW] : []
	})

	// the delete goes through
	expect(await deleteTopic("admin-1", "topic-1", TEST_ANALYTICS_PROPERTIES)).toBe(true)
	return sentQueries
}

// the index of the first query whose text starts with the given text
function toQueryIndex(sentQueries: SentQuery[], textStart: string): number {
	return sentQueries.findIndex(({ text }) => text.startsWith(textStart))
}

test("an inspection Topic's delete keeps its Inspections and records and deletes its checkpoint objects", async () => {
	const sentQueries = await deleteTopicAsAdmin("performance")

	// the Topic's checkpoint objects are listed by the Topic's prefix
	expect(listStoredObjectKeysSpy.mock.calls).toEqual([["inspections/checkpoints/topic-1/"]])

	// the Inspections keep their rows for their cost
	const topicDeleteIndex = toQueryIndex(sentQueries, 'delete from "topics"')
	expect(toQueryIndex(sentQueries, 'delete from "inspections"')).toBe(-1)

	// the checkpoint keys are pending before the Topic row goes, and the objects are deleted after it. no snapshot key is
	// recorded or deleted
	const pendingInsertIndex = toQueryIndex(sentQueries, 'insert into "pending_object_deletions"')
	expect(sentQueries[pendingInsertIndex]?.values).toEqual(expect.arrayContaining(CHECKPOINT_KEYS))
	expect(pendingInsertIndex).toBeLessThan(topicDeleteIndex)
	expect(deleteStoredObjectsSpy.mock.calls).toEqual([[CHECKPOINT_KEYS]])
	const sentValues = sentQueries.flatMap(({ values }) => values).map(String)
	expect(sentValues.some((value) => value.startsWith("inspections/snapshots/"))).toBe(false)
})

test("an inspection Topic's delete records and deletes the snapshots that the Topic keeps", async () => {
	const sentQueries = await deleteTopicAsAdmin("performance", 42)

	// the Topic's own snapshots are listed after the repository's prefix, beside the checkpoints
	expect(listStoredObjectKeysSpy.mock.calls).toEqual([
		["inspections/checkpoints/topic-1/"],
		["inspections/snapshots/42/topics/topic-1/"],
	])

	// both are pending before the Topic row goes, and both are deleted after it
	const pendingInsert = sentQueries.find(({ text }) => text.startsWith('insert into "pending_object_deletions"'))
	expect(pendingInsert?.values).toEqual(expect.arrayContaining([...CHECKPOINT_KEYS, ...TOPIC_SNAPSHOT_KEYS]))
	expect(deleteStoredObjectsSpy.mock.calls).toEqual([[[...CHECKPOINT_KEYS, ...TOPIC_SNAPSHOT_KEYS]]])
})

test("a Topic of no inspection kind lists no checkpoint", async () => {
	const sentQueries = await deleteTopicAsAdmin(null)
	expect(listStoredObjectKeysSpy).not.toHaveBeenCalled()
	expect(toQueryIndex(sentQueries, 'delete from "topics"')).toBeGreaterThan(-1)
})

// the delete returns while the object deletes still run
test("a Topic delete returns before its objects are deleted", async () => {
	// object deletes that never finish still let the delete return
	deleteStoredObjectsSpy.mockReturnValue(new Promise<void>(() => {}))
	await deleteTopicAsAdmin("performance")
	expect(deleteStoredObjectsSpy).toHaveBeenCalledTimes(1)
})
