// one page of a profile's or a team's topics in a list's order, with where the page sits and how many of the whole
// list are featured, the page read that keeps a page past the end at the list's last page, the filter of the kinds of
// Topic a list shows, and the filter of the topics that match either of two filters

import { type CardsPagePosition, toShownPageIndex } from "@carlnotes/contracts/cardPages"
import { topicKinds } from "@carlnotes/contracts/enums"
import { TOPIC_KIND_DEFINITIONS } from "@carlnotes/contracts/topicKinds"
import { type DbHandle, db } from "@carlnotes/db"
import { topics } from "@carlnotes/db/schema/topics"
import { asc, count, inArray, type SQL, sql } from "drizzle-orm"

// a topic's row
type TopicRow = typeof topics.$inferSelect

// one page of rows, where it sits, and how many of the whole list are featured
export type RowPage<Row> = { rows: Row[]; position: CardsPagePosition; featuredCount: number }

// one page of topic rows, where it sits, and how many of the whole list are featured
export type TopicRowPage = RowPage<TopicRow>

// how many rows the whole list holds, and how many of them are featured
type ListCounts = { totalCount: number; featuredCount: number }

// the topics of the list, their order, the zero-based page, how many rows a page holds, and the position that marks a
// featured topic, if the list counts them
type LoadTopicRowPageOptions = {
	topicFilter: SQL | undefined
	order: SQL[]
	page: number
	pageSize: number
	featurePosition?: SQL
}

/**
 * Loads one zero-based page of the topics that match the filter in the order, with the topic id breaking ties, where
 * the page sits, and how many of the whole list have a featured position. A page past the end is the last page.
 */
export async function loadTopicRowPage({
	topicFilter,
	order,
	page,
	pageSize,
	featurePosition = sql`null`,
}: LoadTopicRowPageOptions): Promise<TopicRowPage> {
	const topicPage = await loadClampedPage({
		page,
		pageSize,
		// one page of the list's topics in its order, each with the whole list's counts
		loadPageRows: (handle, pageIndex) =>
			handle
				.select({
					topic: topics,
					totalCount: sql<number>`count(*) over ()`.mapWith(Number),
					featuredCount: sql<number>`count(${featurePosition}) over ()`.mapWith(Number),
				})
				.from(topics)
				.where(topicFilter)
				.orderBy(...order, asc(topics.id))
				.limit(pageSize)
				.offset(pageIndex * pageSize),
		// the whole list's counts
		loadListCounts: async (handle) => {
			const [topicCounts] = await handle
				.select({ totalCount: count(), featuredCount: count(featurePosition) })
				.from(topics)
				.where(topicFilter)
			return topicCounts
		},
	})
	return { ...topicPage, rows: topicPage.rows.map((pageRow) => pageRow.topic) }
}

// the zero-based page, how many rows a page holds, the read of one page of rows that each have the whole list's
// counts, and the read of the whole list's counts
type LoadClampedPageOptions<PageRow> = {
	page: number
	pageSize: number
	loadPageRows: (handle: DbHandle, pageIndex: number) => Promise<PageRow[]>
	loadListCounts: (handle: DbHandle) => Promise<ListCounts | undefined>
}

/**
 * Loads one zero-based page of a list's rows, with where the page sits and how many of the whole list are featured. A
 * page past the end is the last page that still holds a row, read in one snapshot with the counts that place it.
 */
export async function loadClampedPage<PageRow extends Partial<ListCounts>>({
	page,
	pageSize,
	loadPageRows,
	loadListCounts,
}: LoadClampedPageOptions<PageRow>): Promise<RowPage<PageRow>> {
	// the requested page, or the first page, as read
	const pageRows = await loadPageRows(db, page)
	if (pageRows.length || !page) {
		return {
			rows: pageRows,
			position: { page, totalCount: pageRows[0]?.totalCount ?? 0 },
			featuredCount: pageRows[0]?.featuredCount ?? 0,
		}
	}

	// a page past the end reads the last page that still holds a row, against the counts it was read with
	return db.transaction(
		async (lastPageTransaction) => {
			const listCounts = await loadListCounts(lastPageTransaction)

			// the last page that still holds a row
			const totalCount = listCounts?.totalCount ?? 0
			const pageIndex = toShownPageIndex({ page, totalCount, pageSize })
			return {
				rows: totalCount ? await loadPageRows(lastPageTransaction, pageIndex) : [],
				position: { page: pageIndex, totalCount },
				featuredCount: listCounts?.featuredCount ?? 0,
			}
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	)
}

/**
 * Returns the filter of the kinds of Topic that a list shows, or undefined if the request names no kind. Several kinds
 * have commas between them.
 */
export function toTopicFeedKindFilter(topicFeedKindsQuery: string | undefined): SQL | undefined {
	if (!topicFeedKindsQuery) {
		return undefined
	}
	const requestedFeedKinds = topicFeedKindsQuery.split(",")
	const shownTopicKinds = topicKinds.filter((topicKind) =>
		requestedFeedKinds.includes(TOPIC_KIND_DEFINITIONS[topicKind].topicFeedKind),
	)
	return inArray(topics.topicKind, shownTopicKinds)
}

// two filters of topics, a missing one adding no topic
type EitherTopicFilterOptions = { topicFilter: SQL | undefined; otherTopicFilter: SQL | undefined }

/**
 * Returns the filter of the topics that match either filter, as one list of topic ids. Each filter reads its topics
 * through its own index. An OR of the two with an IN list inside would scan every topic instead.
 */
export function toEitherTopicFilter({ topicFilter, otherTopicFilter }: EitherTopicFilterOptions): SQL {
	// the ids of the first filter's topics. a missing filter matches no topic, as it adds none to an OR
	const topicIds = db
		.select({ topicId: topics.id })
		.from(topics)
		.where(topicFilter ?? sql`false`)

	// the ids of the other filter's topics, read as one list with the first
	const otherTopicIds = db
		.select({ topicId: topics.id })
		.from(topics)
		.where(otherTopicFilter ?? sql`false`)
	return inArray(topics.id, topicIds.unionAll(otherTopicIds))
}
