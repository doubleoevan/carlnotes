// the nightly Dashboard build: a private topic counts only in the full snapshot, an unchanged snapshot is not written
// again and only moves its day, what is no longer built is deleted, a build whose snapshots were deleted while it
// loaded writes nothing, a build that fails with Redis unreachable is reported and leaves the saved snapshots as they
// are, only a public summary gets a share image, and the retention delete keeps 400 days
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { DAILY_COUNT_RETENTION_DAYS } from "@carlnotes/contracts/dashboards"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import {
	readDashboardAiSummary,
	shouldWriteDashboardAiSummaries,
	toStoredDashboardAiSummaries,
} from "@carlnotes/db/dashboardSnapshotRows"
import { restoreRedisClient, stubRedisClient, stubUnreachableRedisClient } from "@carlnotes/db/redisClientStub"
import * as store from "@carlnotes/db/store"
import * as dashboardAiSummary from "@carlnotes/pipeline/dashboardAiSummary"
import * as monitoring from "@carlnotes/server/monitoring"
import {
	buildDashboardSnapshotsActivity,
	deleteExpiredDailyCountsActivity,
	drawDashboardShareImagesActivity,
	writeDashboardParagraphsActivity as writeDashboardAiSummariesActivity,
} from "../workflows/buildDashboardSnapshotsActivities"
import { toRangeFirstDay } from "./dashboardSeries"
import {
	buildDashboardSnapshots,
	toDashboardAiSummaryCharts,
	toDashboardAiSummaryReuseHashes,
} from "./dashboardSnapshots"

// the last completed day every build counts up to, and the person whose Topic Dashboard it builds
const LAST_DAY = "2026-11-10"
const SUBJECT = { dashboardKind: "topicDashboard", subjectId: "user-1" } as const

afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
	mock.restore()
})

// a topic's view row as the topic view read selects it, with its sketch of people as the fake Redis stores one
function toTopicViewRow(topicId: string, visibility: string, people: string[]): unknown[] {
	const sketch = Buffer.from(JSON.stringify(people))
	return [
		topicId,
		LAST_DAY,
		"unknown",
		null,
		null,
		null,
		null,
		null,
		null,
		null,
		people.length,
		sketch,
		topicId,
		topicId,
		visibility,
	]
}

// the rows for a public topic with two viewers, a private topic with one, and the saved snapshots given
function toBuildRows({ text }: SentQuery, savedRows: unknown[][] = []): unknown[] {
	if (text.includes('from "daily_view_counts" inner join "topics"')) {
		return [
			toTopicViewRow("topic-public", "public", ["u:a", "u:b"]),
			toTopicViewRow("topic-private", "private", ["u:c"]),
		]
	}

	// one public topic of two, then the saved snapshots, and no findings or Topic Posts
	if (text.includes('from "topics" where')) {
		return [[1, 2]]
	}
	if (text.includes('from "dashboard_snapshots"')) {
		return savedRows
	}
	return text.includes("count(*)") ? [[0, 0]] : []
}

// each written snapshot's selection, access level, body, and hash
function toWrittenSnapshots(sentQueries: SentQuery[]): { key: string; body: unknown; contentHash: string }[] {
	return sentQueries
		.filter(({ text }) => text.startsWith('insert into "dashboard_snapshots"'))
		.map(({ values }) => {
			const [selection, accessLevel, , body, contentHash] = values.slice(values.indexOf("user-1") + 1)
			return { key: `${selection}:${accessLevel}`, body: JSON.parse(String(body)), contentHash: String(contentHash) }
		})
}

test("a private topic counts in the full snapshot only, and an all-public kind writes no full snapshot", async () => {
	stubRedisClient()
	const sentQueries = stubConnectionPool((sentQuery) => toBuildRows(sentQuery))
	expect(await buildDashboardSnapshots(SUBJECT, LAST_DAY)).toEqual(["public", "full"])

	// the topic series and the summary differ by level, and the findings and Topic Posts have no full snapshot
	const writtenSnapshotByKey = new Map(toWrittenSnapshots(sentQueries).map(({ key, body }) => [key, body]))
	expect([...writtenSnapshotByKey.keys()].sort()).toEqual(
		["finding:public", "summary:full", "summary:public", "topic:full", "topic:public", "topicPost:public"].sort(),
	)
	expect(writtenSnapshotByKey.get("topic:public")).toMatchObject({ bars: [{ itemId: "topic-public", count: 2 }] })
	expect(writtenSnapshotByKey.get("topic:full")).toMatchObject({
		bars: [{ itemId: "topic-public" }, { itemId: "topic-private" }],
	})
	expect(writtenSnapshotByKey.get("summary:public")).toMatchObject({ topicCount: 1, viewerCount: 2 })
	expect(writtenSnapshotByKey.get("summary:full")).toMatchObject({ topicCount: 2, viewerCount: 3 })

	// the summary's Topic Post count leaves out the explainer Topic Posts
	const topicPostCountQuery = sentQueries.find(({ text }) => text.includes('from "topic_posts"'))
	expect(topicPostCountQuery?.text).toContain('is distinct from "topics"."explainer_topic_post_id"')
})

test("a build whose snapshots are deleted while its daily counts load writes nothing", async () => {
	// a delete starts a new snapshot generation while the daily counts load
	stubRedisClient()
	let generation = 0
	const sentQueries = stubConnectionPool((sentQuery) => {
		// simulate a deletion while reading daily topic views
		if (sentQuery.text.includes('from "daily_view_counts" inner join "topics"')) {
			generation++
		}
		// return the current generation for subsequent reads
		if (sentQuery.text.includes('from "dashboard_snapshot_generations"')) {
			return [[generation]]
		}
		return toBuildRows(sentQuery)
	})

	// the build changes no summary and writes no snapshot
	expect(await buildDashboardSnapshots(SUBJECT, LAST_DAY)).toEqual([])
	expect(toWrittenSnapshots(sentQueries)).toEqual([])
})

test("a late build leaves a newer daily snapshot in place", async () => {
	// a newer day finished while this build was loading its counts
	stubRedisClient()
	const savedRows = [["id-summary:public", "summary", "public", "newer-hash", "2026-11-11", "Newer note"]]
	const sentQueries = stubConnectionPool((sentQuery) => toBuildRows(sentQuery, savedRows))
	expect(await buildDashboardSnapshots(SUBJECT, LAST_DAY)).toEqual([])

	// the writer locks the Dashboard before reading its stored day and leaves all rows intact
	const lockIndex = sentQueries.findIndex(({ text }) => text.includes("pg_advisory_xact_lock"))
	const readIndex = sentQueries.findIndex(({ text }) => text.includes('from "dashboard_snapshots"'))
	expect(lockIndex).toBeGreaterThanOrEqual(0)
	expect(lockIndex).toBeLessThan(readIndex)
	expect(
		sentQueries.filter(({ text }) => /^(insert into|update|delete from) "dashboard_snapshots"/.test(text)),
	).toEqual([])
})

for (const publicSummaryDay of ["2026-11-09", LAST_DAY]) {
	// describe the refresh based on the summary day
	const isNewDay = publicSummaryDay < LAST_DAY
	const testName = isNewDay
		? "a new day refreshes summaries even when the counts are unchanged"
		: "a same-day rebuild with unchanged counts retries only a missing AI summary"
	test(testName, async () => {
		// build the initial snapshot with stubbed storage
		stubRedisClient()
		const firstQueries = stubConnectionPool((sentQuery) => toBuildRows(sentQuery))
		await buildDashboardSnapshots(SUBJECT, LAST_DAY)

		// the public summary has an AI summary, and the full summary is still missing one
		const savedRows = toWrittenSnapshots(firstQueries).map(({ key, contentHash }) => {
			const [selection, accessLevel] = key.split(":")
			const hasAiSummary = key === "summary:public"
			return [
				`id-${key}`,
				selection,
				accessLevel,
				contentHash,
				hasAiSummary ? publicSummaryDay : LAST_DAY,
				hasAiSummary ? "Earlier note" : null,
			]
		})
		const sentQueries = stubConnectionPool((sentQuery) =>
			toBuildRows(sentQuery, [...savedRows, ["id-stale", "finding", "full", "hash", LAST_DAY, null]]),
		)
		expect(await buildDashboardSnapshots(SUBJECT, LAST_DAY)).toEqual(isNewDay ? ["public", "full"] : ["full"])

		// the rebuild keeps the same data and AI summary, advances the day when needed, and deletes the stale snapshot
		expect(toWrittenSnapshots(sentQueries)).toEqual([])
		const dayMoves = sentQueries.filter(({ text }) => text.startsWith('update "dashboard_snapshots" set "day"'))
		expect(dayMoves.map(({ values }) => [values[0], values.at(-1)])).toEqual(
			isNewDay ? [[LAST_DAY, "id-summary:public"]] : [],
		)
		const snapshotDeletes = sentQueries.filter(({ text }) => text.startsWith('delete from "dashboard_snapshots"'))
		expect(snapshotDeletes.map(({ values }) => values)).toEqual([["id-stale"]])
	})
}

test("a rebuild replaces changed snapshots in place and preserves the share image key", async () => {
	// every snapshot of an earlier build, each saved under an older hash
	stubRedisClient()
	const firstQueries = stubConnectionPool((sentQuery) => toBuildRows(sentQuery))
	await buildDashboardSnapshots(SUBJECT, LAST_DAY)
	const savedRows = toWrittenSnapshots(firstQueries).map(({ key }) => {
		const [selection, accessLevel] = key.split(":")
		return [`id-${key}`, selection, accessLevel, "older-hash", "2026-11-09"]
	})

	// the rebuild changes both summaries
	const sentQueries = stubConnectionPool((sentQuery) => toBuildRows(sentQuery, savedRows))
	expect(await buildDashboardSnapshots(SUBJECT, LAST_DAY)).toEqual(["public", "full"])

	// each saved row takes its new day, body, and hash in place, with no matching AI summary available
	const snapshotWrites = sentQueries.filter(({ text }) => text.startsWith('insert into "dashboard_snapshots"'))
	expect(snapshotWrites).toHaveLength(savedRows.length)
	for (const { text, values } of snapshotWrites) {
		// the columns the write sets on a saved row
		const [, updatedColumnsText = ""] = text.split(" do update set ")
		expect(text).toContain('on conflict ("dashboard_kind","subject_id","selection","access_level") do update set')
		expect(updatedColumnsText).toContain('"body" = ')
		expect(updatedColumnsText.includes('"paragraph"')).toBe(values.includes("summary"))
		expect(updatedColumnsText).not.toContain('"image_key"')
	}

	// no row is deleted, so no read between the two builds finds the Dashboard empty
	expect(sentQueries.filter(({ text }) => text.startsWith('delete from "dashboard_snapshots"'))).toEqual([])
})

test("a private title change with identical counts invalidates only the full summary", async () => {
	stubRedisClient()
	const first = stubConnectionPool((query) => toBuildRows(query))
	await buildDashboardSnapshots(SUBJECT, LAST_DAY)
	const saved = toWrittenSnapshots(first).map(({ key, contentHash }) => [
		key,
		...key.split(":"),
		contentHash,
		LAST_DAY,
		"Earlier note",
	])

	// Replace only the private Topic's title in the daily rows.
	stubConnectionPool((query) => {
		if (query.text.includes('from "daily_view_counts" inner join "topics"')) {
			// rename the private topic in the query result
			const privateTopic = toTopicViewRow("topic-private", "private", ["u:c"])
			privateTopic[13] = "Renamed private Topic"
			return [toTopicViewRow("topic-public", "public", ["u:a", "u:b"]), privateTopic]
		}
		return toBuildRows(query, saved)
	})
	// check the rebuilt snapshot
	expect(await buildDashboardSnapshots(SUBJECT, LAST_DAY)).toEqual(["full"])
})

test.each([true, false])("an AI summary is saved only to the snapshot used as input", async (isCurrentSnapshot) => {
	// return the original snapshot to the writer, then let the guarded update find it or miss it
	stubRedisClient()
	spyOn(dashboardAiSummary, "writeDashboardAiSummaries").mockResolvedValue({ topic: "The topic had two visitors." })
	const sentQueries = stubConnectionPool(({ text }) => {
		if (text.startsWith('select "id", "content_hash", "selection"')) {
			return [
				[
					"id-summary",
					"hash-summary",
					"summary",
					"public",
					{ dashboardKind: "topicDashboard", viewerCount: 2 },
					null,
					SUBJECT.dashboardKind,
					SUBJECT.subjectId,
				],
			]
		}
		return isCurrentSnapshot && text.startsWith('update "dashboard_snapshots"') ? [["id-summary"]] : []
	})

	// a generation that lost its row during the call does not count as a written AI summary
	expect(
		await writeDashboardAiSummariesActivity({
			changedSummaries: [{ ...SUBJECT, accessLevel: "public" }],
			lastDay: LAST_DAY,
		}),
	).toBe(isCurrentSnapshot ? 1 : 0)
	// check the snapshot identity predicates
	const aiSummaryWrite = sentQueries.find(({ text }) => text.startsWith('update "dashboard_snapshots"'))
	expect(aiSummaryWrite?.text).toContain('"dashboard_snapshots"."id" = ')
	expect(aiSummaryWrite?.text).toContain('"dashboard_snapshots"."content_hash" = ')
	expect(aiSummaryWrite?.text).toContain('"dashboard_snapshots"."day" = ')
	// verify the bound id, hash and day
	expect(aiSummaryWrite?.values).toContain("id-summary")
	expect(aiSummaryWrite?.values).toContain("hash-summary")
	expect(aiSummaryWrite?.values).toContain(LAST_DAY)
})

test("a queued AI summary for a superseded day leaves the daily allowance intact", async () => {
	// the requested day no longer has a snapshot, so a stale task skips before it charges the allowance
	stubRedisClient()
	const takeAllowance = spyOn(dashboardAiSummary, "takeDashboardAiSummaryAllowance").mockResolvedValue(async () => {})
	const sentQueries = stubConnectionPool()
	expect(
		await writeDashboardAiSummariesActivity({
			changedSummaries: [{ ...SUBJECT, accessLevel: "public" }],
			lastDay: LAST_DAY,
		}),
	).toBe(0)
	expect(sentQueries[0]?.text).toContain('"dashboard_snapshots"."day" = ')
	expect(sentQueries[0]?.values).toContain(LAST_DAY)
	expect(takeAllowance).not.toHaveBeenCalled()
})

test("a build that fails with Redis unreachable is reported and leaves the saved snapshots as they are", async () => {
	// Redis down, so no sketch can be counted, with the failed connection's log quiet
	stubUnreachableRedisClient()
	spyOn(console, "error").mockImplementation(() => {})
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})

	// a Dashboard whose last build saved a public summary
	const savedRows = [["id-summary:public", "summary", "public", "hash", "2026-11-09"]]
	const sentQueries = stubConnectionPool((sentQuery) => toBuildRows(sentQuery, savedRows))

	// the rebuild's one build fails, and the failure is reported with its Dashboard
	const failedBuild = buildDashboardSnapshotsActivity({ subjects: [SUBJECT], lastDay: LAST_DAY })
	await expect(failedBuild).rejects.toThrow("the topicDashboard user-1 sketch count failed")
	expect(reportErrorSpy.mock.calls.map(([, stage, subject]) => [stage, subject])).toEqual([["dashboard", SUBJECT]])

	// no saved snapshot is written over, moved, or deleted
	const snapshotWrites = sentQueries.filter(({ text }) =>
		/^(insert into|update|delete from) "dashboard_snapshots"/.test(text),
	)
	expect(snapshotWrites).toEqual([])
})

test("the retention delete keeps the last 400 days of daily view and play counts", async () => {
	const sentQueries = stubConnectionPool()
	await deleteExpiredDailyCountsActivity(LAST_DAY)
	const firstKeptDay = toRangeFirstDay(LAST_DAY, DAILY_COUNT_RETENTION_DAYS)
	expect(sentQueries.map(({ text, values }) => [text.split(" where")[0], values])).toEqual([
		['delete from "daily_view_counts"', [firstKeptDay]],
		['delete from "daily_play_counts"', [firstKeptDay]],
	])
})

test.each([true, false])(
	"a public share image attaches only to the snapshot that supplied its bars",
	async (isCurrentSnapshot) => {
		// the public summary with an older image, and the public topic series with one bar
		const bars = [{ itemId: "topic-public", title: "Espresso grinders", path: "/topics/topic-public", count: 2 }]
		const previousImageKey = "dashboards/topicDashboard/user-1/hash-old.png"
		const sentQueries = stubConnectionPool(({ text }) => {
			if (text.startsWith('select "id", "selection"')) {
				return [
					["summary-1", "summary", {}, "hash-new", previousImageKey, SUBJECT.dashboardKind, SUBJECT.subjectId],
					["topic-1", "topic", { bars }, "hash-topic", null, SUBJECT.dashboardKind, SUBJECT.subjectId],
				]
			}
			return isCurrentSnapshot && text.startsWith('update "dashboard_snapshots"') ? [["summary-1"]] : []
		})
		const uploadSpy = spyOn(store, "uploadAttachment").mockResolvedValue()
		await drawDashboardShareImagesActivity([
			{ ...SUBJECT, accessLevel: "full" },
			{ ...SUBJECT, accessLevel: "public" },
		])

		// upload one PNG for the public summary, and keep a stale upload queued for cleanup
		const imageKey = "dashboards/topicDashboard/user-1/summary-1-hash-new.png"
		expect(uploadSpy.mock.calls.map(([key, , contentType]) => [key, contentType])).toEqual([[imageKey, "image/png"]])
		const imageUpdate = sentQueries.find(({ text }) => text.startsWith('update "dashboard_snapshots" set "image_key"'))
		expect(imageUpdate?.values).toEqual(expect.arrayContaining([imageKey, "hash-new", "summary-1"]))
		const pendingInserts = sentQueries.filter(({ text }) => text.startsWith('insert into "pending_object_deletions"'))
		const pendingDeletes = sentQueries.filter(({ text }) => text.startsWith('delete from "pending_object_deletions"'))
		expect(pendingInserts.map(({ values }) => values[0])).toEqual(
			isCurrentSnapshot ? [imageKey, previousImageKey] : [imageKey],
		)
		expect(pendingDeletes.map(({ values }) => values[0])).toEqual(isCurrentSnapshot ? [imageKey] : [])
	},
)

test("each selection resolves public and owner-only facts independently before hashing and writing", () => {
	// give only Findings a separate ranking for the owner
	const summary = {
		dashboardKind: "topicDashboard",
		topicCount: 1,
		findingCount: 1,
		topicPostCount: 1,
		viewerCount: 3,
	} as const
	const row = (
		selection: string,
		title: string,
		accessLevel: "public" | "full" = "public",
	): Parameters<typeof toDashboardAiSummaryCharts>[1][number] => ({
		selection,
		accessLevel,
		body: { bars: [{ title, count: 3 }], pins: [], trends: {} },
	})
	const rows = [
		row("finding", "Private finding", "full"),
		row("topicPost", "Public post"),
		row("finding", "Public finding"),
		row("topic", "Public topic"),
	]

	// check the public and full AI summary inputs separately
	const visible = toDashboardAiSummaryCharts(summary, rows, "public")
	expect(JSON.stringify(visible)).not.toContain("Private")
	expect(visible[1]?.rankedFacts).toEqual(["Finding “Public finding” had 3 visitors."])
	const full = toDashboardAiSummaryCharts(summary, rows, "full")
	expect(full[1]?.rankedFacts).toEqual(["Finding “Private finding” had 3 visitors."])
	expect(full[0]).toEqual(visible[0])
	expect(full[2]?.rankedFacts).toEqual(["Post “Public post” had 3 visitors."])
})

test("changes in totals invalidate reuse even when the leading title and places stay the same", () => {
	// A summary can quote a total independently of the matching ranking.
	const chart = {
		selection: "topic" as const,
		numberLines: ["7 visitors"],
		rankedFacts: ["Same topic"],
		placeLines: [],
	}
	const original = toDashboardAiSummaryReuseHashes([chart])
	const updated = toDashboardAiSummaryReuseHashes([{ ...chart, numberLines: ["9 visitors"] }])
	expect(updated.topic).not.toBe(original.topic)
})

test("a pending batch keeps only notes for still-visible rankings and places and repairs partial responses", () => {
	// change the Topic ranking and keep the Finding and Topic Post visible
	const original = toStoredDashboardAiSummaries(
		null,
		{ topic: "private", finding: "same", topicPost: "post" },
		{
			topic: "Withdrawn title.",
			finding: "Earlier finding.",
			topicPost: "Earlier post.",
		},
	)
	const aiSummaryReuseHashes = { topic: "public", finding: "same", topicPost: "post" }
	const pending = toStoredDashboardAiSummaries(original, aiSummaryReuseHashes)
	expect(pending).not.toContain("Withdrawn title.")
	expect(shouldWriteDashboardAiSummaries(pending)).toBe(true)
	expect(readDashboardAiSummary(pending, "finding", "topic")).toEqual({
		aiSummary: "Earlier finding.",
		isAiSummaryPending: true,
	})

	// keep the earlier Topic Post AI summary pending until a replacement passes validation
	const partial = toStoredDashboardAiSummaries(pending, aiSummaryReuseHashes, {
		topic: "New topic.",
		finding: "Fresh finding.",
	})
	expect(readDashboardAiSummary(partial, "topic", "topic")).toEqual({ aiSummary: "New topic." })
	expect(readDashboardAiSummary(partial, "topicPost", "topic").isAiSummaryPending).toBe(true)
	expect(shouldWriteDashboardAiSummaries(partial)).toBe(true)
	expect(toStoredDashboardAiSummaries(null, aiSummaryReuseHashes)).toBeNull()
	expect(toStoredDashboardAiSummaries("Unverified legacy note.", aiSummaryReuseHashes)).toBeNull()
})

test("an episode split between play pages keeps both formats and the correct public totals", async () => {
	// Fill one page with audio from a single episode. Its video and a private episode start the next page.
	stubRedisClient()
	const playRow = (id: string, format: string, place: number, visibility: string): unknown[] => [
		id,
		format,
		LAST_DAY,
		String(place).padStart(3, "0"),
		null,
		null,
		null,
		null,
		null,
		null,
		null,
		1,
		null,
		id,
		2026,
		1,
		"topic-1",
		"Topic",
		visibility,
	]
	const pages = [
		Array.from({ length: 500 }, (_, i) => playRow("one", "audio", i, "public")),
		[playRow("one", "video", 0, "public"), playRow("two", "video", 0, "private")],
	]
	const queries = stubConnectionPool(({ text }) =>
		text.includes('from "daily_play_counts"') ? (pages.shift() ?? []) : [],
	)
	await buildDashboardSnapshots({ dashboardKind: "podcastDashboard", subjectId: "user-1" }, LAST_DAY)
	const summaries = new Map(toWrittenSnapshots(queries).map(({ key, body }) => [key, body]))
	expect(summaries.get("summary:public")).toMatchObject({ podcastPlayCount: 500, filmPlayCount: 1 })
	expect(summaries.get("summary:full")).toMatchObject({ podcastPlayCount: 500, filmPlayCount: 2 })
	expect(queries.filter(({ text }) => text.includes('from "daily_play_counts"'))).toHaveLength(2)
})
