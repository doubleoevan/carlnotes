// the Dashboard rebuild: a topic made private takes its owner's snapshots down at once, purges their edge copies, and
// starts their rebuilds, with Redis unreachable too. a publication starts the rebuilds and leaves the snapshots, the
// share images, and the edge copies in place, so a rebuild that fails leaves the last snapshots readable, and starts
// a new snapshot generation, so a build that loaded before it skips its write
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { readDashboardSnapshotGeneration } from "@carlnotes/db/dashboardSnapshotRows"
import * as platformSnapshots from "@carlnotes/db/platformDashboardSnapshots"
import { restoreRedisClient, stubRedisClient, stubUnreachableRedisClient } from "@carlnotes/db/redisClientStub"
import * as edgePurge from "@carlnotes/server/edgePurge"
import * as monitoring from "@carlnotes/server/monitoring"
import {
	rebuildTopicDashboards,
	rebuildTopicDashboardsAfterPublication,
	rebuildTopicDashboardsById,
} from "./dashboardRebuild"
import * as dashboardWorkflows from "./dashboardWorkflowClient"

// the Dashboards of topic-1, which user-1 owns on team-1
const TOPIC_DASHBOARD_SUBJECTS = [
	{ dashboardKind: "teamDashboard", subjectId: "team-1" },
	{ dashboardKind: "topicDashboard", subjectId: "user-1" },
	{ dashboardKind: "podcastDashboard", subjectId: "user-1" },
]

// start each test on an empty in-memory Redis
beforeEach(() => {
	stubRedisClient()
})

// put the connection pool, the Redis client, and the spies back after each test
afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
	mock.restore()
})

// stub the pool with topic-1's owner and team, and return each query sent
function stubTopicRead(): SentQuery[] {
	const generations = new Map<string, number>()
	return stubConnectionPool(({ text, values }) => {
		// each Dashboard subject's generation counts up on insert, keyed by its first two values
		const key = JSON.stringify(values.slice(0, 2))
		if (text.startsWith('insert into "dashboard_snapshot_generations"')) {
			generations.set(key, (generations.get(key) ?? 0) + 1)
		}

		// a generation read returns the count, and a topic read returns topic-1's owner and team
		if (text.includes('from "dashboard_snapshot_generations"')) {
			return [[generations.get(key) ?? 0]]
		}
		return text.includes('from "topics"') ? [["user-1", "team-1"]] : []
	})
}

// the queries that read or write a Dashboard's snapshots
function toSnapshotQueries(sentQueries: SentQuery[]): SentQuery[] {
	return sentQueries.filter(({ text }) => text.includes('"dashboard_snapshots"'))
}

// the values of each snapshot delete sent, one Dashboard's kind and subject each
function toSnapshotDeleteValues(sentQueries: SentQuery[]): unknown[][] {
	const snapshotDeletes = sentQueries.filter(({ text }) => text.startsWith('delete from "dashboard_snapshots"'))
	return snapshotDeletes.flatMap(({ values }) =>
		Array.from({ length: values.length / 2 }, (_, index) => values.slice(index * 2, index * 2 + 2)),
	)
}

// values as sorted json, which compares what the Dashboards' concurrent rebuilds did in one order
function toSortedJson(values: unknown[]): string[] {
	return values.map((value) => JSON.stringify(value)).sort()
}

test("a personal topic's change deletes, purges, and rebuilds its owner's Topic and Podcast Dashboards", async () => {
	const sentQueries = stubConnectionPool()
	const purgeSpy = spyOn(edgePurge, "purgeEdgeCacheTagsWithDeferredRetry").mockResolvedValue()
	const startSpy = spyOn(dashboardWorkflows, "startDashboardRebuildWorkflow").mockResolvedValue()
	await rebuildTopicDashboards({ ownerId: "user-1", teamId: null }, { ownerId: "user-1", teamId: null })

	// each Dashboard once: its snapshots deleted, its tag purged, and its rebuild started
	expect(toSortedJson(toSnapshotDeleteValues(sentQueries))).toEqual(
		toSortedJson([
			["topicDashboard", "user-1"],
			["podcastDashboard", "user-1"],
		]),
	)
	expect(toSortedJson(purgeSpy.mock.calls)).toEqual(
		toSortedJson([["dashboard:topicDashboard:user-1"], ["dashboard:podcastDashboard:user-1"]]),
	)
	expect(toSortedJson(startSpy.mock.calls.map(([subject]) => subject))).toEqual(
		toSortedJson([
			{ dashboardKind: "topicDashboard", subjectId: "user-1" },
			{ dashboardKind: "podcastDashboard", subjectId: "user-1" },
		]),
	)
})

test("a team topic's change rebuilds its Team Dashboard and its owner's, and a failed start fails nothing", async () => {
	stubConnectionPool()
	spyOn(edgePurge, "purgeEdgeCacheTagsWithDeferredRetry").mockResolvedValue()
	const startSpy = spyOn(dashboardWorkflows, "startDashboardRebuildWorkflow").mockRejectedValue(new Error("down"))
	await rebuildTopicDashboards({ ownerId: "user-1", teamId: "team-1" })
	expect(toSortedJson(startSpy.mock.calls.map(([subject]) => subject))).toEqual(toSortedJson(TOPIC_DASHBOARD_SUBJECTS))
})

test("a change that takes an item out of a topic deletes its Dashboards' snapshots at once, by the topic's id", async () => {
	const sentQueries = stubTopicRead()
	spyOn(edgePurge, "purgeEdgeCacheTagsWithDeferredRetry").mockResolvedValue()
	const startSpy = spyOn(dashboardWorkflows, "startDashboardRebuildWorkflow").mockResolvedValue()
	await rebuildTopicDashboardsById("topic-1")

	expect(toSnapshotQueries(sentQueries).filter((query) => query.text.startsWith("delete"))).toHaveLength(1)
	// the team's and the owner's Dashboards each have their snapshots deleted and their rebuild started
	expect(toSortedJson(toSnapshotDeleteValues(sentQueries))).toEqual(
		toSortedJson(TOPIC_DASHBOARD_SUBJECTS.map(({ dashboardKind, subjectId }) => [dashboardKind, subjectId])),
	)
	expect(toSortedJson(startSpy.mock.calls.map(([subject]) => subject))).toEqual(toSortedJson(TOPIC_DASHBOARD_SUBJECTS))
})

test("a failed batch withdraws each Dashboard separately", async () => {
	// Fail the multi-subject lock before changing any generations.
	const sentQueries = stubConnectionPool(({ text }) => {
		if (text.includes("jsonb_array_elements_text")) {
			throw Error("batch unavailable")
		}
		return text.includes('from "topics"') ? [["user-1", "team-1"]] : []
	})
	const report = spyOn(monitoring, "reportError").mockImplementation(() => {})
	spyOn(edgePurge, "purgeEdgeCacheTagsWithDeferredRetry").mockResolvedValue()
	// Start each rebuild after its own withdrawal.
	const start = spyOn(dashboardWorkflows, "startDashboardRebuildWorkflow").mockResolvedValue()
	await rebuildTopicDashboardsById("topic-1")
	expect(report).toHaveBeenCalledTimes(1)
	expect(toSnapshotDeleteValues(sentQueries)).toHaveLength(3)
	expect(toSortedJson(start.mock.calls.map(([subject]) => subject))).toEqual(toSortedJson(TOPIC_DASHBOARD_SUBJECTS))
})

test("a publication starts the rebuilds and leaves the snapshots, share images, and edge copies in place", async () => {
	const sentQueries = stubTopicRead()
	const purgeSpy = spyOn(edgePurge, "purgeEdgeCacheTagsWithDeferredRetry").mockResolvedValue()
	const startSpy = spyOn(dashboardWorkflows, "startDashboardRebuildWorkflow").mockResolvedValue()
	await rebuildTopicDashboardsAfterPublication("topic-1")

	// nothing reads, writes, or deletes a snapshot, no share image is recorded for deletion, and no tag is purged
	expect(toSnapshotQueries(sentQueries)).toEqual([])
	expect(sentQueries.filter(({ text }) => text.includes('"pending_object_deletions"'))).toEqual([])
	expect(purgeSpy).not.toHaveBeenCalled()

	// the team's and the owner's Dashboards each start a rebuild, which replaces the snapshots as it writes
	expect(toSortedJson(startSpy.mock.calls.map(([subject]) => subject))).toEqual(toSortedJson(TOPIC_DASHBOARD_SUBJECTS))
})

test("a failed platform invalidation still lets a publication rebuild all three subject Dashboards", async () => {
	// The publication committed before the platform read failed.
	stubTopicRead()
	const failure = new Error("platform snapshots unavailable")
	spyOn(platformSnapshots, "invalidatePlatformDashboardSnapshots").mockRejectedValue(failure)
	const report = spyOn(monitoring, "reportError").mockImplementation(() => {})
	const rebuild = spyOn(dashboardWorkflows, "startDashboardRebuildWorkflow").mockResolvedValue()

	// The caller sees success and monitoring records the failed platform step.
	await rebuildTopicDashboardsAfterPublication("topic-1")
	expect(report).toHaveBeenCalledWith(failure, "dashboard", { dashboardKind: "platformDashboard" })
	expect(toSortedJson(rebuild.mock.calls.map(([subject]) => subject))).toEqual(toSortedJson(TOPIC_DASHBOARD_SUBJECTS))
})

test("a publication starts a new snapshot generation for each Dashboard before its rebuild starts", async () => {
	// each Dashboard's generation as its rebuild starts, with none started before the publication
	stubTopicRead()
	const [teamDashboardSubject] = TOPIC_DASHBOARD_SUBJECTS as [{ dashboardKind: "teamDashboard"; subjectId: string }]
	expect(await readDashboardSnapshotGeneration(teamDashboardSubject)).toBe(0)
	const startedGenerations: number[] = []
	spyOn(dashboardWorkflows, "startDashboardRebuildWorkflow").mockImplementation(async (subject) => {
		startedGenerations.push(await readDashboardSnapshotGeneration(subject))
	})
	await rebuildTopicDashboardsAfterPublication("topic-1")

	// a build that read the generation before the publication no longer holds the current one, so it skips its write
	expect(startedGenerations).toHaveLength(3)
	expect(startedGenerations.every((startedGeneration) => Boolean(startedGeneration))).toBe(true)
})

test("a publication with Redis unreachable leaves the last snapshots, and a rebuild that cannot start is reported", async () => {
	// Redis down, with the failed connection's log quiet, and a rebuild that cannot start
	stubUnreachableRedisClient()
	spyOn(console, "error").mockImplementation(() => {})
	const sentQueries = stubTopicRead()
	const startSpy = spyOn(dashboardWorkflows, "startDashboardRebuildWorkflow").mockRejectedValue(new Error("down"))
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})
	await rebuildTopicDashboardsAfterPublication("topic-1")

	// the snapshots the Specials pages read are untouched
	expect(toSnapshotQueries(sentQueries)).toEqual([])

	// each failed start is reported with its Dashboard, and the publication itself fails nothing
	expect(startSpy).toHaveBeenCalledTimes(3)
	expect(toSortedJson(reportErrorSpy.mock.calls.map(([, stage, subject]) => [stage, subject]))).toEqual(
		toSortedJson(TOPIC_DASHBOARD_SUBJECTS.map((subject) => ["dashboard", subject])),
	)
})

test("a topic made private with Redis unreachable still deletes its owner's snapshots at once", async () => {
	// Database generations still advance while the cache is unavailable.
	stubUnreachableRedisClient()
	spyOn(console, "error").mockImplementation(() => {})
	const sentQueries = stubConnectionPool()
	spyOn(edgePurge, "purgeEdgeCacheTagsWithDeferredRetry").mockResolvedValue()
	spyOn(dashboardWorkflows, "startDashboardRebuildWorkflow").mockResolvedValue()
	await rebuildTopicDashboards({ ownerId: "user-1", teamId: null })

	// both of the owner's Dashboards lose their snapshots before any rebuild writes
	expect(toSortedJson(toSnapshotDeleteValues(sentQueries))).toEqual(
		toSortedJson([
			["topicDashboard", "user-1"],
			["podcastDashboard", "user-1"],
		]),
	)
})
