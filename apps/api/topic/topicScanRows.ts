// a page of scans in newest-first order and the fields the newest scan holds

import { TOPIC_SCANS_PAGE_SIZE } from "@carlnotes/contracts/cardPages"
import type { TopicResponse, TopicScan } from "@carlnotes/contracts/topics"
import { type DbHandle, db, isFindingShown } from "@carlnotes/db"
import { findings, scans } from "@carlnotes/db/schema/scans"
import type { topics } from "@carlnotes/db/schema/topics"
import { loadTopicMemoryGroupCount, type TopicMemoryCounts, toTopicMemoryCounts } from "@carlnotes/db/topicMemories"
import { toScanCostWithPodcastEpisode, toTopicCostSince } from "@carlnotes/db/topicMonthCosts"
import { and, desc, eq, gt, isNull, type SQL, sql } from "drizzle-orm"
import { toLastTopicScanFields, toScanHistory } from "./helpers"
import { startOfUtcMonth } from "./quotas"

// the scan rows, the scan history built from them, and whether the user sees what the scans cost
type ToTopicScanFieldsOptions = {
	scanRows: TopicScanRowWithCount[]
	scanHistory: TopicScan[]
	canViewOwnerDetails: boolean
}

/**
 * Returns the latest succeeded scan, its recap and duration, the month's cost for a user who sees it, the newest page of
 * scans with how many the history lists, and the reader's Journal count. The newest scan's row holds the recap, the
 * month's cost, the scan count, and the Journal groups.
 */
export function toTopicScanFields({
	scanRows,
	scanHistory,
	canViewOwnerDetails,
}: ToTopicScanFieldsOptions): ReturnType<typeof toLastTopicScanFields> &
	Pick<TopicResponse, "monthCostDollars" | "scansPage" | "topicMemoryCount"> {
	const [newestScanRow] = scanRows
	return {
		...toLastTopicScanFields(scanHistory, newestScanRow?.lastScanSummary ?? null),
		monthCostDollars: canViewOwnerDetails ? (newestScanRow?.monthCost ?? 0) : null,
		scansPage: { page: 0, totalCount: newestScanRow?.scanCount ?? 0 },
		topicMemoryCount: newestScanRow?.topicMemoryCount ?? 0,
	}
}

// the topic, the user, and whether the read builds the head
type StartTopicScanRowsReadOptions = Pick<TopicScanRowsQueryOptions, "topic" | "userId" | "isHeadRead">

// the started read of a topic's newest page of scans, and the ids of the scans that the page lists
type TopicScanRowsReads = {
	scanRowsRead: Promise<TopicScanRowWithCount[]>
	pageScanIds: Promise<ReadonlySet<string>>
}

/**
 * Starts the read of a topic's newest page of scans, with the page's scan ids for its podcast episodes. A failed scan
 * read fails the page through its own read, and the page's scan ids catch that same failure so it is never left
 * unhandled.
 */
export function startTopicScanRowsRead({
	topic,
	userId,
	isHeadRead,
}: StartTopicScanRowsReadOptions): TopicScanRowsReads {
	// the newest page of scans, and its ids once the page is read. a topic whose every scan was stopped has an empty
	// history, so its newest stopped scan is read instead, whose row holds the month's cost and the Journal groups
	const scanRowsRead = db.transaction(
		async (handle) => {
			// Read the Scan and every batch of Journal candidates from one snapshot.
			const options = { topic, userId, isHeadRead }
			const scanHistory = await toTopicScanRowsQuery({ ...options, scansPage: 0 }, handle)
			const scanRows = scanHistory.length ? scanHistory : await toNewestStoppedScanRowQuery(options, handle)
			const newestScanRow = scanRows[0]
			if (!newestScanRow) {
				return []
			}

			// Include the Journal count only on the newest Scan.
			const topicAccess = { topicId: topic.id, userId, visibility: topic.visibility }
			const scanMemoryCounts = newestScanRow.memoryCounts
			const topicMemoryCount = scanMemoryCounts?.candidates
				? await loadTopicMemoryGroupCount(handle, topicAccess, scanMemoryCounts.ungrouped)
				: (scanMemoryCounts?.ungrouped ?? 0)
			return scanRows.map((row, index) => ({ ...row, topicMemoryCount: index === 0 ? topicMemoryCount : null }))
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	)
	const pageScanIds = scanRowsRead.then((scanRows) => new Set(scanRows.map((scanRow) => scanRow.id)))
	pageScanIds.catch(() => undefined)
	return { scanRowsRead, pageScanIds }
}

// the scan columns that a topic page shows
type TopicScanRow = Pick<
	typeof scans.$inferSelect,
	// when the scan ran and how it ended
	| "id"
	| "status"
	| "startedAt"
	| "finishedAt"
	| "stoppedAt"
	| "error"
	// what it found and kept, and what it cost
	| "foundCount"
	| "keptCount"
	| "filteredCount"
	| "cost"
>

// a scan row with what the newest scan's row also holds: the reader's Journal groups, for a head read the topic's
// shown finding count and when its newest shown finding was created, the newest recap, for a head read the newest recap
// of a scan that kept findings, and the month's cost. a page's rows also hold how many scans the history lists
export type TopicScanRowWithCount = TopicScanRow & {
	topicMemoryCount: number | null
	shownFindingCount: number | null
	newestShownFindingAt: Date | null
	// the recaps, the month's cost, and the scan count
	lastScanSummary: string | null
	headScanSummary: string | null
	monthCost: number | null
	scanCount: number | null
}

// the topic whose scans to read, the reader, whether the page's head reads the topic's shown findings too, and the
// zero-based history page
type TopicScanRowsQueryOptions = {
	topic: Pick<typeof topics.$inferSelect, "id" | "visibility">
	userId: string | null
	isHeadRead: boolean
	scansPage: number
}

/**
 * Returns the read of one zero-based page of a topic's scan history in display order, with how many scans the history
 * lists, without the scans' recaps. The newest scan's row reads one recap, and two for a head read.
 */
// biome-ignore lint/nursery/useExplicitReturnType: the query's type is drizzle's generated builder type
export function toTopicScanRowsQuery(
	{ topic, userId, isHeadRead, scansPage }: TopicScanRowsQueryOptions,
	handle: DbHandle = db,
) {
	return toScanRowsSelect(handle, { topic, userId, isHeadRead, isScanCountRead: true })
		.where(toHistoryScansFilter(topic.id))
		.orderBy(desc(scans.startedAt), scans.id)
		.limit(TOPIC_SCANS_PAGE_SIZE)
		.offset(scansPage * TOPIC_SCANS_PAGE_SIZE)
}

// the read of a topic's newest scan, stopped or not, for a topic whose history lists none
// biome-ignore lint/nursery/useExplicitReturnType: the query's type is drizzle's generated builder type
function toNewestStoppedScanRowQuery(
	{ topic, userId, isHeadRead }: Omit<TopicScanRowsQueryOptions, "scansPage">,
	handle: DbHandle,
) {
	return toScanRowsSelect(handle, { topic, userId, isHeadRead, isScanCountRead: false })
		.where(eq(scans.topicId, topic.id))
		.orderBy(desc(scans.startedAt), scans.id)
		.limit(1)
}

// the topic, the reader, whether the read is a head read, and whether each row counts the rows the filter matches
type ScanRowsSelectOptions = Omit<TopicScanRowsQueryOptions, "scansPage"> & { isScanCountRead: boolean }

// the select of a topic's scan rows, with what the newest row also holds
// biome-ignore lint/nursery/useExplicitReturnType: the query's type is drizzle's generated builder type
function toScanRowsSelect(
	handle: DbHandle,
	{ topic: { id: topicId, visibility }, userId, isHeadRead, isScanCountRead }: ScanRowsSelectOptions,
) {
	// Count visible singletons once with the newest scan
	const isNewestScan = sql`row_number() over (order by ${scans.startedAt} desc, ${scans.id}) = 1`
	const memoryCounts = sql<TopicMemoryCounts | null>`case when ${isNewestScan}
		then ${toTopicMemoryCounts({ topicId, userId, visibility })} end`.as("memory_counts")

	// a head read's shown finding count and newest shown finding time, once with the newest scan, and null otherwise
	const shownTopicFindings = and(eq(findings.topicId, topicId), isFindingShown)
	const shownFindingCount = isHeadRead
		? sql<number | null>`case when ${isNewestScan}
			then (select count(*) from ${findings} where ${shownTopicFindings}) end`.mapWith(Number)
		: sql<null>`null`
	const newestShownFindingAt = isHeadRead
		? sql<Date | null>`case when ${isNewestScan}
			then (select max(${findings.createdAt}) from ${findings} where ${shownTopicFindings}) end`.mapWith(
				findings.createdAt,
			)
		: sql<null>`null`

	// the recap of the newest succeeded scan that was not stopped, and for a head read the recap of the newest succeeded
	// scan that kept findings, stopped or not, each once with the newest scan
	const succeededTopicScanWithRecap = and(
		eq(scans.topicId, topicId),
		eq(scans.status, "succeeded"),
		sql`${scans.scanSummary} <> ''`,
	)
	const lastScanSummary = sql<string | null>`case when ${isNewestScan}
		then (${toNewestScanSummary(and(succeededTopicScanWithRecap, isNull(scans.stoppedAt)))}) end`
	const headScanSummary = isHeadRead
		? sql<string | null>`case when ${isNewestScan}
			then (${toNewestScanSummary(and(succeededTopicScanWithRecap, gt(scans.keptCount, 0)))}) end`
		: sql<null>`null`

	// the month's cost, stopped scans included, summed once with the newest scan. a page's rows count the history's scans
	const monthCost = sql<number | null>`case when ${isNewestScan}
		then ${toTopicCostSince(topicId, startOfUtcMonth(new Date()))} end`.mapWith(Number)
	const scanCount = isScanCountRead ? sql<number>`count(*) over ()`.mapWith(Number) : sql<null>`null`
	return handle
		.select({
			id: scans.id,
			status: scans.status,
			startedAt: scans.startedAt,
			finishedAt: scans.finishedAt,
			stoppedAt: scans.stoppedAt,
			foundCount: scans.foundCount,
			keptCount: scans.keptCount,
			filteredCount: scans.filteredCount,
			cost: toScanCostWithPodcastEpisode(),
			error: scans.error,
			memoryCounts,
			shownFindingCount,
			newestShownFindingAt,
			lastScanSummary,
			headScanSummary,
			monthCost,
			scanCount,
		})
		.from(scans)
		.$dynamic()
}

/**
 * Returns the filter of the scans a topic's history lists: every scan of the topic but a stopped one.
 */
export function toHistoryScansFilter(topicId: string): SQL | undefined {
	return and(eq(scans.topicId, topicId), isNull(scans.stoppedAt))
}

// the recap of a topic's newest scan that matches the condition, as a subquery that reads one row
function toNewestScanSummary(scanCondition: SQL | undefined): SQL {
	return sql`select ${scans.scanSummary} from ${scans} where ${scanCondition}
		order by ${scans.startedAt} desc, ${scans.id} limit 1`
}

/** Look beyond the first page only if it hid the last successful scan. */
export async function withLastSuccessfulScan(
	topicId: string,
	history: TopicScan[],
	count: number,
	canViewScanCost: boolean,
): Promise<TopicScan[]> {
	if (count <= history.length || history.some((row) => row.status === "succeeded")) {
		return history
	}
	const rows = await db
		.select({
			id: scans.id,
			status: scans.status,
			startedAt: scans.startedAt,
			finishedAt: scans.finishedAt,
			stoppedAt: scans.stoppedAt,
			foundCount: scans.foundCount,
			keptCount: scans.keptCount,
			filteredCount: scans.filteredCount,
			cost: toScanCostWithPodcastEpisode(),
			error: scans.error,
		})
		.from(scans)
		.where(and(toHistoryScansFilter(topicId), eq(scans.status, "succeeded")))
		.orderBy(desc(scans.startedAt), scans.id)
		.limit(1)
	return [...history, ...toScanHistory(rows, canViewScanCost)]
}
