// the pages a Scan's score prompt shows as examples: the bookmarked pages, the pages a weighted reaction signal
// places with them, the pages rated thumbs up, and the pages rated thumbs down
import { MINIMUM_REACTION_SIGNAL } from "@carlnotes/contracts/sourceScoring"
import { db } from "@carlnotes/db"
import { bookmarks, findings, resources } from "@carlnotes/db/schema/scans"
import { teamMembers } from "@carlnotes/db/schema/teams"
import { teamTopics } from "@carlnotes/db/schema/teamTopics"
import { topics } from "@carlnotes/db/schema/topics"
import { and, desc, eq, gte, inArray, max, or, sql } from "drizzle-orm"
import { findingReactionSignals } from "./reactionSignals"
import { MAX_SCORE_EXAMPLE_PAGES, type ScoreExamplePage, type ScoreExamplePages } from "./topicContext"

// the topic fields that decide whose bookmarks count
type BookmarkTopic = { ownerId: string; teamId: string | null }

// one of the topic's findings with its page, as an example list reads it
type FindingPageRow = { findingId: string; title: string | null; url: string }

// a finding with its page and its rating, null for a finding nobody rated
type RatedFindingPageRow = FindingPageRow & { rating: "up" | "down" | null }

// what the example pages are ordered from: the bookmarked pages newest bookmark first, the topic's rated pages and
// its pages with reactions best-scored first, and each finding's reaction signal
type ToScoreExamplePagesOptions = {
	bookmarkedFindingRows: FindingPageRow[]
	ratedOrReactedFindingRows: RatedFindingPageRow[]
	findingReactionSignals: Map<string, number>
}

/**
 * Orders the example pages. The liked ones are the bookmarked pages, then the pages whose reaction signal reaches the
 * minimum, strongest first, then the pages rated thumbs up. A page rated thumbs down is listed with the rated down
 * ones alone, whatever else it has.
 */
export function toScoreExamplePages({
	bookmarkedFindingRows,
	ratedOrReactedFindingRows,
	findingReactionSignals,
}: ToScoreExamplePagesOptions): ScoreExamplePages {
	// a rating of thumbs down outweighs a bookmark and any reaction
	const ratedDownPages = ratedOrReactedFindingRows.filter((findingRow) => findingRow.rating === "down")
	const ratedDownFindingIds = new Set(ratedDownPages.map((ratedDownPage) => ratedDownPage.findingId))

	// the pages whose signal reaches the minimum, strongest first
	const toReactionSignal = (findingId: string): number => findingReactionSignals.get(findingId) ?? 0
	const reactionSignalFindingRows = ratedOrReactedFindingRows
		.filter((findingRow) => toReactionSignal(findingRow.findingId) >= MINIMUM_REACTION_SIGNAL)
		.sort((first, second) => toReactionSignal(second.findingId) - toReactionSignal(first.findingId))

	// each liked page once, in its first group
	const likedFindingIds = new Set<string>()
	const likedOrBookmarkedPages: ScoreExamplePage[] = []
	const likedFindingRows = [
		...bookmarkedFindingRows,
		...reactionSignalFindingRows,
		...ratedOrReactedFindingRows.filter((findingRow) => findingRow.rating === "up"),
	]
	for (const { findingId, title, url } of likedFindingRows) {
		if (ratedDownFindingIds.has(findingId) || likedFindingIds.has(findingId)) {
			continue
		}

		// list the page
		likedFindingIds.add(findingId)
		likedOrBookmarkedPages.push({ title, url })
	}
	return { likedOrBookmarkedPages, ratedDownPages: ratedDownPages.map(({ title, url }) => ({ title, url })) }
}

/**
 * Loads the pages that the score prompt shows as examples, in the order toScoreExamplePages gives them.
 */
export async function loadScoreExamplePages(topicId: string): Promise<ScoreExamplePages> {
	// the topic's owner and owning team decide whose bookmarks count
	const [topic] = await db
		.select({ ownerId: topics.ownerId, teamId: topics.teamId })
		.from(topics)
		.where(eq(topics.id, topicId))
	if (!topic) {
		return { likedOrBookmarkedPages: [], ratedDownPages: [] }
	}

	// Each group contains distinct pages. Even complete overlap cannot displace its first full list.
	const [bookmarkedFindingRows, liked, disliked, reacted] = await Promise.all([
		loadBookmarkedFindingRows(topicId, topic, MAX_SCORE_EXAMPLE_PAGES),
		loadRatedPages(topicId, "up"),
		loadRatedPages(topicId, "down"),
		loadReactedPages(topicId, topic.ownerId),
	])
	// Merge in prompt order, keeping only the first appearance of each page.
	const examples = toScoreExamplePages({
		bookmarkedFindingRows,
		ratedOrReactedFindingRows: [...liked, ...disliked, ...reacted],
		findingReactionSignals: new Map(reacted.map((row) => [row.findingId, row.signal])),
	})
	return { ...examples, likedOrBookmarkedPages: examples.likedOrBookmarkedPages.slice(0, MAX_SCORE_EXAMPLE_PAGES) }
}

// Select the highest scoring ratings before fetching page titles.
function loadRatedPages(topicId: string, rating: "up" | "down") {
	const rated = db
		.select({
			findingId: findings.id,
			resourceId: findings.resourceId,
			score: findings.relevanceScore,
			rating: findings.rating,
		})
		.from(findings)
		.where(and(eq(findings.topicId, topicId), eq(findings.rating, rating)))
		.orderBy(desc(findings.relevanceScore), findings.id)
		.limit(MAX_SCORE_EXAMPLE_PAGES)
		.as("rated")
	// Join only the rated prefix to the page details.
	return db
		.select({ findingId: rated.findingId, rating: rated.rating, title: resources.title, url: resources.url })
		.from(rated)
		.innerJoin(resources, eq(resources.id, rated.resourceId))
		.orderBy(desc(rated.score), rated.findingId)
}

// Skip down-rated pages before limiting, even if they fall outside the negative examples.
function loadReactedPages(topicId: string, ownerId: string) {
	const signals = findingReactionSignals(topicId, ownerId)
	const reacted = db
		.select({
			findingId: findings.id,
			resourceId: findings.resourceId,
			score: findings.relevanceScore,
			rating: findings.rating,
			signal: signals.signal,
		})
		.from(signals)
		.innerJoin(findings, eq(findings.id, signals.findingId))
		.where(and(gte(signals.signal, MINIMUM_REACTION_SIGNAL), sql`${findings.rating} is distinct from 'down'`))
		.orderBy(desc(signals.signal), desc(findings.relevanceScore), findings.id)
		.limit(MAX_SCORE_EXAMPLE_PAGES)
		.as("reacted")
	// Retain the score tie-breaker through the join.
	return db
		.select({
			findingId: reacted.findingId,
			rating: reacted.rating,
			title: resources.title,
			url: resources.url,
			signal: reacted.signal,
		})
		.from(reacted)
		.innerJoin(resources, eq(resources.id, reacted.resourceId))
		.orderBy(desc(reacted.signal), desc(reacted.score), reacted.findingId)
}

/**
 * Loads the topic's findings that someone who still has access bookmarked, with their pages, newest bookmark first.
 */
export async function loadBookmarkedFindingRows(
	topicId: string,
	topic: BookmarkTopic,
	limit?: number,
): Promise<FindingPageRow[]> {
	// a bookmark counts if its user owns the topic or is an active member of a team that holds it
	const hasBookmarkUserAccess = or(
		eq(bookmarks.userId, topic.ownerId),
		topic.teamId
			? inArray(
					bookmarks.userId,
					db
						.select({ userId: teamMembers.userId })
						.from(teamMembers)
						.where(and(eq(teamMembers.teamId, topic.teamId), eq(teamMembers.isActive, true))),
				)
			: sql`false`,
		inArray(
			bookmarks.userId,
			db
				.select({ userId: teamMembers.userId })
				.from(teamMembers)
				.innerJoin(teamTopics, eq(teamTopics.teamId, teamMembers.teamId))
				.where(and(eq(teamTopics.topicId, topicId), eq(teamMembers.isActive, true))),
		),
	)

	// Limit prompt examples before reading page titles. Keep every bookmark for the deletion exemption.
	const ranked = db
		.select({
			findingId: bookmarks.findingId,
			resourceId: findings.resourceId,
			latest: max(bookmarks.createdAt).as("latest"),
		})
		.from(bookmarks)
		.innerJoin(findings, eq(bookmarks.findingId, findings.id))
		.where(
			and(
				eq(findings.topicId, topicId),
				hasBookmarkUserAccess,
				limit !== undefined ? sql`${findings.rating} is distinct from 'down'` : undefined,
			),
		)
		.groupBy(bookmarks.findingId, findings.resourceId)
		.orderBy(desc(max(bookmarks.createdAt)), bookmarks.findingId)
	// Keep the order stable through the page lookup.
	const selected = (limit === undefined ? ranked : ranked.limit(limit)).as("selected_bookmarks")
	return db
		.select({ findingId: selected.findingId, title: resources.title, url: resources.url })
		.from(selected)
		.innerJoin(resources, eq(resources.id, selected.resourceId))
		.orderBy(desc(selected.latest), selected.findingId)
}
