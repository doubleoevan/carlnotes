// a Topic's cost this month tests: the Topic page, the activity page and the feed send one shared cost read, each Scan
// with its Podcast Episode and film, the activity drill-down's rows add up to its Topic's cost, and an inspection
// Topic's cost reads the Inspections that its owner paid for
import { afterEach, expect, test } from "bun:test"
import { db } from "@carlnotes/db"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { scans } from "@carlnotes/db/schema/scans"
import { topics } from "@carlnotes/db/schema/topics"
import { toScanCostWithPodcastEpisode, toTopicCostSince } from "@carlnotes/db/topicMonthCosts"
import { loadTopics, toActivityTopics } from "./activityTopics"
import { loadTopicFeedData } from "./topic/feedData"
import { startTopicScanRowsRead } from "./topic/topicScanRows"

// a Scan's cost with what it led to, as every page's query names it, with its whitespace and parameters made plain
const SCAN_COST_WITH_PODCAST_EPISODE = toPlainSql(
	db.select({ cost: toScanCostWithPodcastEpisode() }).from(scans).toSQL().sql,
)
	.replace(/^select \(/, "(")
	.replace(/ from "scans"$/, "")

// put the connection pool back after each test
afterEach(() => {
	restoreConnectionPool()
})

// a query's text with its whitespace on one line and its parameters unnumbered
function toPlainSql(text: string): string {
	return text.replace(/\s+/g, " ").replace(/\$\d+/g, "$")
}

// whether any query sent reads each Scan with what it led to
function isScanCostWithPodcastEpisodeSent(sentQueries: SentQuery[]): boolean {
	return sentQueries.some(({ text }) => toPlainSql(text).includes(SCAN_COST_WITH_PODCAST_EPISODE))
}

test("a Scan's cost names its own Scan's Podcast Episode and film, even in a query that reads one table", () => {
	expect(SCAN_COST_WITH_PODCAST_EPISODE).toBe(
		'("scans"."cost" + coalesce((select sum("episodes"."cost" + coalesce("topic_videos"."cost", 0)) from "episodes" ' +
			'left join "topic_videos" on "topic_videos"."episode_id" = "episodes"."id" where "episodes"."scan_id" = "scans"."id"), 0))',
	)
})

test("the Topic page, the activity page and the feed read the same cost this month", async () => {
	// the Topic page's month cost
	const topicPageQueries = stubConnectionPool(() => [])
	await startTopicScanRowsRead({
		topic: { id: "topic-1", visibility: "public" },
		userId: "owner-1",
		isHeadRead: false,
	}).scanRowsRead
	expect(isScanCostWithPodcastEpisodeSent(topicPageQueries)).toBe(true)

	// the activity page's month cost and each drill-down row's cost
	restoreConnectionPool()
	const activityQueries = stubConnectionPool(() => [])
	await loadTopics({ topicIds: ["topic-1"], signedInUserId: "owner-1" })
	expect(activityQueries.filter(({ text }) => toPlainSql(text).includes(SCAN_COST_WITH_PODCAST_EPISODE))).toHaveLength(
		2,
	)

	// the feed's month cost
	restoreConnectionPool()
	const feedQueries = stubConnectionPool(() => [])
	await loadTopicFeedData([{ id: "topic-1" } as typeof topics.$inferSelect], "owner-1")
	expect(isScanCostWithPodcastEpisodeSent(feedQueries)).toBe(true)
})

test("the activity drill-down's rows add up to its Topic's cost", () => {
	// two Scans, one with a Podcast Episode and a film, and the Topic's cost the shared read returns
	const scanRow = {
		topicId: "topic-1",
		status: "succeeded" as const,
		error: null,
		finishedAt: null,
		stoppedAt: null,
		foundCount: 1,
		keptCount: 1,
	}
	const [ownerTopic] = toActivityTopics({
		topicRows: [
			{
				id: "topic-1",
				ownerId: "owner-1",
				owner: { userId: "owner-1", username: "owner", avatarSource: "generated", avatarVersion: null },
				team: null,
				name: "Agents",
				visibility: "public",
				frequency: "daily",
				createdAt: new Date("2026-12-01T00:00:00Z"),
				updatedAt: new Date("2026-12-01T00:00:00Z"),
				monthCostDollars: "1.53",
			},
		],
		scanRows: [
			{ ...scanRow, id: "scan-1", startedAt: new Date("2026-12-02T09:00:00Z"), costDollars: "0.12" },
			{ ...scanRow, id: "scan-2", startedAt: new Date("2026-12-03T09:00:00Z"), costDollars: "1.41" },
		],
		scanTotalsByTopic: new Map(),
		subscriberCountByTopic: new Map(),
	})
	const rowCents = ownerTopic?.scans.reduce((total, scan) => total + scan.costCents, 0)
	expect(rowCents).toBe(153)
	expect(ownerTopic?.monthCostCents).toBe(153)
})

test("an inspection Topic's cost reads its Inspections that its owner paid for and the platform did not sponsor", () => {
	const monthCostSql = toPlainSql(
		db
			.select({ cost: toTopicCostSince(topics.id, new Date("2026-12-01T00:00:00Z")) })
			.from(topics)
			.toSQL().sql,
	)
	expect(monthCostSql).toContain(
		'(select coalesce(sum("inspections"."cost"), 0) from "inspections" where ("inspections"."topic_id" = "topics"."id" ' +
			'and "inspections"."owner_id" = (select "topics"."owner_id" from "topics" where "topics"."id" = "inspections"."topic_id") ' +
			'and "inspections"."uses_free_public_inspection_allowance" = $ and "inspections"."started_at" >= $))',
	)
})
