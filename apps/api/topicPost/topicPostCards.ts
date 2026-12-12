// a Topic's Topic Posts as cards: the columns a card and a list read, a Topic's list and its pages, a profile's pages,
// and the card each Topic Post shows

import { CARDS_PAGE_SIZE, type CardsPagePosition } from "@carlnotes/contracts/cardPages"
import { toReactionCount } from "@carlnotes/contracts/home"
import { toTopicPostPath } from "@carlnotes/contracts/seo"
import { type ReactionSummary, type SocialTarget, toSocialTargetKey } from "@carlnotes/contracts/social"
import { toTopicPostImageUrls } from "@carlnotes/contracts/topicImages"
import type { TopicPostCard, TopicPostCardsPage } from "@carlnotes/contracts/topicPosts"
// the tables the cards join, and the author's identity and the reactions each card shows
import { type DbHandle, db } from "@carlnotes/db"
import { topicPosts } from "@carlnotes/db/schema/topicPosts"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, type SQL, sql } from "drizzle-orm"
import { toProfileIdentity } from "../avatars"
import { loadReactionSummaries } from "../social/reactionRows"
import { type TopicPostRow, topicPostRowColumns } from "./topicPosts"

// the Topic Post columns a card and a list read, without the body and the image prompt
const topicPostCardColumns = {
	id: topicPosts.id,
	title: topicPosts.title,
	kind: topicPosts.kind,
	linkUrl: topicPosts.linkUrl,
	linkWordCount: topicPosts.linkWordCount,
	wordCount: topicPosts.wordCount,
	publishedAt: topicPosts.publishedAt,
	summary: topicPosts.summary,
	imageHash: topicPosts.imageHash,
	profileOrder: topicPosts.profileOrder,
}

// what a list of Topic Posts joins: each Topic Post's card columns, its Topic, and its author
const topicPostCardRowColumns = { ...topicPostRowColumns, topicPost: topicPostCardColumns }

// a Topic Post as a list reads it, with its Topic and its author
export type TopicPostCardRow = {
	topicPost: Pick<TopicPostRow["topicPost"], keyof typeof topicPostCardColumns>
	topic: TopicPostRow["topic"]
	author: Omit<TopicPostRow["author"], "image">
}

// count the whole list and its featured Topic Posts in the same snapshot as the page's cards
const topicPostPageCounts = {
	totalCount: sql<number>`count(*) over ()`.mapWith(Number),
	featuredCount: sql<number>`count(${topicPosts.profileOrder}) over ()`.mapWith(Number),
}

// biome-ignore lint/nursery/useExplicitReturnType: the query's type is drizzle's generated builder type
function toTopicPostCardRowQuery(shouldIncludeTotals = false, handle: DbHandle = db) {
	return handle
		.select(shouldIncludeTotals ? { ...topicPostCardRowColumns, ...topicPostPageCounts } : topicPostCardRowColumns)
		.from(topicPosts)
		.innerJoin(topics, eq(topics.id, topicPosts.topicId))
		.innerJoin(users, eq(users.id, topicPosts.authorUserId))
}

/**
 * Loads a Topic's Topic Posts as cards: the user's own drafts first, newest saved first, then the published ones,
 * newest first.
 */
export async function loadTopicPostCards(
	userId: string | null,
	topicId: string,
	window?: { offset: number; limit: number },
): Promise<TopicPostCard[]> {
	// the drafts sort first. a draft has no published time
	const topicPostCardRowQuery = toTopicPostCardRowQuery()
		.where(toTopicPostListFilter(userId, topicId))
		.orderBy(...TOPIC_POST_LIST_ORDER)
	// read reactions only for the requested offset and limit
	const topicPostRows = await (window
		? topicPostCardRowQuery.limit(window.limit).offset(window.offset)
		: topicPostCardRowQuery)
	return toTopicPostCards(topicPostRows)
}

/**
 * Loads one zero-based page of a Topic's Topic Posts as cards, in the order of `loadTopicPostCards`, with how many the
 * whole list holds.
 */
export async function loadTopicPostCardsPage(
	userId: string | null,
	topicId: string,
	page: number,
): Promise<TopicPostCardsPage> {
	// the page's rows and the count of every row together
	const topicPostListFilter = toTopicPostListFilter(userId, topicId)
	const [topicPostRows, [countRow]] = await Promise.all([
		toTopicPostCardRowQuery()
			.where(topicPostListFilter)
			.orderBy(...TOPIC_POST_LIST_ORDER)
			.limit(CARDS_PAGE_SIZE)
			.offset(page * CARDS_PAGE_SIZE),
		db.select({ totalCount: count() }).from(topicPosts).where(topicPostListFilter),
	])
	return { topicPosts: await toTopicPostCards(topicPostRows), totalCount: countRow?.totalCount ?? 0 }
}

// the order of a Topic's Topic Posts: the drafts first, newest saved first, then the published ones newest first, with
// the id breaking ties so a page never repeats a Topic Post
const TOPIC_POST_LIST_ORDER = [
	sql`${topicPosts.publishedAt} desc nulls first`,
	desc(topicPosts.updatedAt),
	desc(topicPosts.id),
]

// the Topic Posts of a Topic that a list holds: the published ones, and the user's own drafts
function toTopicPostListFilter(userId: string | null, topicId: string): SQL | undefined {
	// a draft is listed for its author alone
	const isOwnDraft = userId ? and(isNull(topicPosts.publishedAt), eq(topicPosts.authorUserId, userId)) : sql`false`
	return and(eq(topicPosts.topicId, topicId), sql`(${isNotNull(topicPosts.publishedAt)} or ${isOwnDraft})`)
}

// the profile order of Topic Posts, the featured ones by their position first and then the rest newest first, with the
// id breaking ties
export const PROFILE_TOPIC_POST_ORDER = [
	sql`${topicPosts.profileOrder} is null`,
	asc(topicPosts.profileOrder),
	desc(topicPosts.publishedAt),
	topicPosts.id,
]

/**
 * Loads the Topic Posts' card rows with their Topics and authors, in the ids' order. A Topic Post deleted since its id
 * was read has none.
 */
export async function loadTopicPostCardRowsById(topicPostIds: string[]): Promise<TopicPostCardRow[]> {
	if (topicPostIds.length === 0) {
		return []
	}

	// the Topic Posts with their Topics and authors, each by its id, so the rows follow the ids
	const topicPostRows = await toTopicPostCardRowQuery().where(inArray(topicPosts.id, topicPostIds))
	const topicPostRowById = new Map(topicPostRows.map((topicPostRow) => [topicPostRow.topicPost.id, topicPostRow]))
	return topicPostIds.flatMap((topicPostId) => topicPostRowById.get(topicPostId) ?? [])
}

/**
 * Returns the rows as cards in the rows' order, each with its reaction count, read for all of them at once.
 */
export async function toTopicPostCards(topicPostRows: TopicPostCardRow[]): Promise<TopicPostCard[]> {
	// the reactions on the Topic Posts, in one read. a draft has none
	const reactionSummaryByTarget = await loadReactionSummaries({
		userId: null,
		targets: topicPostRows.map(({ topicPost }) => toTopicPostTarget(topicPost.id)),
	})
	return toTopicPostCardList(topicPostRows, reactionSummaryByTarget)
}

/**
 * Returns the rows as cards in the rows' order, each with its reaction count from reactions already read.
 */
export function toTopicPostCardList(
	topicPostRows: TopicPostCardRow[],
	reactionSummaryByTarget: Map<string, ReactionSummary>,
): TopicPostCard[] {
	return topicPostRows.map((topicPostRow) => {
		const reactionSummary = reactionSummaryByTarget.get(toSocialTargetKey(toTopicPostTarget(topicPostRow.topicPost.id)))
		return toTopicPostCard(topicPostRow, reactionSummary ? toReactionCount(reactionSummary) : 0)
	})
}

/**
 * Returns a Topic Post as the social target its reactions and Comments hang on.
 */
export function toTopicPostTarget(topicPostId: string): SocialTarget {
	return { kind: "post", id: topicPostId }
}

/**
 * Returns a Topic Post as its card shows it, with how many reactions it has.
 */
export function toTopicPostCard({ topicPost, topic, author }: TopicPostCardRow, reactionCount: number): TopicPostCard {
	// the inner join always finds the author
	const authorIdentity = toProfileIdentity(author)
	if (!authorIdentity) {
		throw new Error(`topic post ${topicPost.id} has no author`)
	}

	// the card's fields, with the page's path from the Topic's and the Topic Post's names
	return {
		id: topicPost.id,
		topicId: topic.id,
		topicName: topic.name,
		title: topicPost.title,
		kind: topicPost.kind,
		linkUrl: topicPost.linkUrl,
		linkWordCount: topicPost.linkWordCount,
		author: authorIdentity,
		publishedAt: topicPost.publishedAt?.toISOString() ?? null,
		wordCount: topicPost.wordCount,
		// the Topic Post's image urls, null until its first render finishes
		image: topicPost.imageHash ? toTopicPostImageUrls(topicPost.id, topicPost.imageHash) : null,
		summary: topicPost.summary,
		reactionCount,
		path: toTopicPostPath(topic, topicPost),
	}
}

type TopicPostPageRows = {
	rows: TopicPostCardRow[]
	position: CardsPagePosition
	featuredCount: number
}

// load one page of rows with the list's counts, or the last page that still has rows for a page past the end
async function loadClampedTopicPostPage(
	filter: SQL | undefined,
	order: (typeof topicPosts.id | SQL)[],
	page: number,
): Promise<TopicPostPageRows> {
	const loadRows = (
		handle: DbHandle,
		pageIndex: number,
	): Promise<(TopicPostCardRow & { totalCount?: number; featuredCount?: number })[]> =>
		toTopicPostCardRowQuery(true, handle)
			.where(filter)
			.orderBy(...order)
			.limit(CARDS_PAGE_SIZE)
			.offset(pageIndex * CARDS_PAGE_SIZE)

	// the requested page, or the first page, as read
	const rows = await loadRows(db, page)
	if (rows.length || !page) {
		return {
			rows,
			position: { page, totalCount: rows[0]?.totalCount ?? rows.length },
			featuredCount: rows[0]?.featuredCount ?? 0,
		}
	}

	// a deletion between the count and the read must not change the last page
	return db.transaction(
		async (transaction) => {
			const [counts] = await transaction
				.select({ total: count(), featuredCount: count(topicPosts.profileOrder) })
				.from(topicPosts)
				.innerJoin(topics, eq(topics.id, topicPosts.topicId))
				.innerJoin(users, eq(users.id, topicPosts.authorUserId))
				.where(filter)

			// the last page that still holds a Topic Post
			const totalCount = counts?.total ?? 0
			const pageIndex = Math.min(page, Math.max(0, Math.ceil(totalCount / CARDS_PAGE_SIZE) - 1))
			return {
				rows: totalCount ? await loadRows(transaction, pageIndex) : [],
				position: { page: pageIndex, totalCount },
				featuredCount: counts?.featuredCount ?? 0,
			}
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	)
}

/**
 * Loads a Topic page's Topic Posts as cards: the requested page with its position, or every card if no page is given.
 */
export async function loadTopicPageTopicPosts(
	userId: string | null,
	topicId: string,
	page?: number,
): Promise<{ topicPosts: TopicPostCard[]; position?: CardsPagePosition }> {
	if (page === undefined) {
		return { topicPosts: await loadTopicPostCards(userId, topicId), position: undefined }
	}
	// load the cards of only the page the reader sees
	const { rows, position } = await loadClampedTopicPostPage(
		toTopicPostListFilter(userId, topicId),
		TOPIC_POST_LIST_ORDER,
		page,
	)
	return { topicPosts: await toTopicPostCards(rows), position }
}

/**
 * Loads the requested page in profile order, or the complete list for an unpaged caller.
 */
export async function loadProfileOrderTopicPostPage(
	filter: SQL | undefined,
	page?: number,
): Promise<{ rows: TopicPostCardRow[]; position?: CardsPagePosition; featuredCount: number }> {
	if (page === undefined) {
		const rows = await toTopicPostCardRowQuery()
			.where(and(isNotNull(topicPosts.publishedAt), filter))
			.orderBy(...PROFILE_TOPIC_POST_ORDER)
		return {
			rows,
			position: undefined,
			featuredCount: rows.filter((row) => row.topicPost.profileOrder !== null).length,
		}
	}
	return loadClampedTopicPostPage(and(isNotNull(topicPosts.publishedAt), filter), PROFILE_TOPIC_POST_ORDER, page)
}
