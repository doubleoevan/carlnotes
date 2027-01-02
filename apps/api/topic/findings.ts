// Finding reads shared by Topic pages, feeds, search and Brews News.

import type { TopicFinding } from "@carlnotes/contracts/findings"
import { toUrlHost } from "@carlnotes/contracts/sources"
import { db, isFindingShown } from "@carlnotes/db"
import { podcastEpisodeChapters } from "@carlnotes/db/schema/podcast"
import { bookmarks, consumptions, findings, resources, scans } from "@carlnotes/db/schema/scans"
import { reportThresholdCrossing } from "@carlnotes/server/monitoring"
import { and, desc, eq, gt, inArray, type SQL, sql } from "drizzle-orm"
import { type FindingSkills, loadFindingSkills } from "./findingSkills"

// the most findings one read of a topic returns, about forty times the largest topic in production
export const TOPIC_FINDINGS_READ_LIMIT = 1000

// the columns of a topic finding row: its identity, the scan that produced it, its resource metadata, its review, and
// the package that it is about
export const TOPIC_FINDING_COLUMNS = {
	findingId: findings.id,
	scanId: findings.scanId,
	resourceId: resources.id,
	url: resources.url,
	resourceKind: resources.kind,
	title: resources.title,
	resourceCreatedAt: resources.createdAt,
	fetchedAt: resources.fetchedAt,
	relevanceScore: findings.relevanceScore,
	relevanceExplanation: findings.relevanceExplanation,
	viewCount: findings.viewCount,
	rating: findings.rating,
	packageKey: findings.packageKey,
}

// a user's own columns on a finding row are consumed and bookmarked. a visitor's are null
export const USER_FINDING_COLUMNS = { consumedAt: consumptions.consumedAt, bookmarkedAt: bookmarks.createdAt }
export const VISITOR_FINDING_COLUMNS = { consumedAt: sql<Date | null>`null`, bookmarkedAt: sql<Date | null>`null` }

// one page of a topic's findings in relevance order: the row it starts at and how many rows it reads
export type FindingPageWindow = { offset: number; rowCount: number }

/**
 * Returns the condition that joins a user's consumed row to a finding.
 */
export function toConsumptionJoinCondition(userId: string): SQL | undefined {
	return and(eq(consumptions.findingId, findings.id), eq(consumptions.userId, userId))
}

/**
 * Returns the condition that joins a user's bookmark row to a finding.
 */
export function toBookmarkJoinCondition(userId: string): SQL | undefined {
	return and(eq(bookmarks.findingId, findings.id), eq(bookmarks.userId, userId))
}

// the topic whose findings are read, the user reading them, the invite gate, and an optional page window
type LoadTopicFindingsOptions = {
	topicId: string
	userId: string | null
	// when an invite topic's subscription activated. null reads no findings, and undefined skips the gate
	subscriberActivatedAt?: Date | null
	// one page of the findings, which can reach past the read limit
	pageWindow?: FindingPageWindow
	// whether to leave out the findings rated thumbs down
	isRatedDownExcluded?: boolean
	// the podcast episode whose chapters narrate the only findings to read
	chapterPodcastEpisodeId?: string
}

/**
 * Loads a topic's findings joined to their resources with the user's consumed state, most relevant first,
 * up to the read limit or within one page window.
 * An "invite" visibility topic requires a subscription activation date to load findings, and a read that reaches the limit sends a warning.
 */
export async function loadTopicFindings({
	topicId,
	userId,
	subscriberActivatedAt,
	pageWindow,
	isRatedDownExcluded = false,
	chapterPodcastEpisodeId,
}: LoadTopicFindingsOptions): Promise<TopicFinding[]> {
	// no active subscription on an invite topic means no findings at all
	if (subscriberActivatedAt === null) {
		return []
	}

	// the activation gate keeps only findings whose scan started after the user's subscription activated,
	// and a read that leaves out the findings rated thumbs down keeps only the shown findings
	const topicFindingFilter = subscriberActivatedAt
		? and(eq(findings.topicId, topicId), gt(scans.startedAt, subscriberActivatedAt))
		: eq(findings.topicId, topicId)
	const findingFilter = and(
		topicFindingFilter,
		isRatedDownExcluded ? isFindingShown : undefined,
		chapterPodcastEpisodeId ? toChapterFindingFilter(chapterPodcastEpisodeId) : undefined,
	)

	// join each topic finding with its resource and its scan, with the user's consumed and bookmarked dates
	const findingQuery = db
		.select({ ...TOPIC_FINDING_COLUMNS, ...(userId ? USER_FINDING_COLUMNS : VISITOR_FINDING_COLUMNS) })
		.from(findings)
		.innerJoin(resources, eq(findings.resourceId, resources.id))
		.innerJoin(scans, eq(findings.scanId, scans.id))
		.$dynamic()

	// left join a user's consumed and bookmark rows. a visitor skips the join
	const markedQuery = userId
		? findingQuery
				.leftJoin(consumptions, toConsumptionJoinCondition(userId))
				.leftJoin(bookmarks, toBookmarkJoinCondition(userId))
		: findingQuery

	// the most relevant first, with the id breaking ties so every page window reads the same order
	const findingRows = await markedQuery
		.where(findingFilter)
		.orderBy(desc(findings.relevanceScore), findings.id)
		.limit(pageWindow?.rowCount ?? TOPIC_FINDINGS_READ_LIMIT)
		.offset(pageWindow?.offset ?? 0)

	// a whole topic's read that reaches the limit is reported, so the limit can be raised before a real topic reaches it
	if (!pageWindow && findingRows.length >= TOPIC_FINDINGS_READ_LIMIT) {
		reportThresholdCrossing({
			condition: "topic-findings-read-limit",
			message: "a topic's finding read reached its limit",
			values: { findingCount: findingRows.length, readLimit: TOPIC_FINDINGS_READ_LIMIT },
		})
	}

	// shape each row into a topic finding with its isConsumed flag and the Skill of its package
	const findingSkills = await loadFindingSkills(findingRows, userId)
	return findingRows.map((findingRow) => toTopicFinding(findingRow, findingSkills))
}

// the findings that a podcast episode's chapters narrate
function toChapterFindingFilter(podcastEpisodeId: string): SQL {
	const chapterFindingIds = db
		.select({ findingId: podcastEpisodeChapters.findingId })
		.from(podcastEpisodeChapters)
		.where(eq(podcastEpisodeChapters.podcastEpisodeId, podcastEpisodeId))
	return inArray(findings.id, chapterFindingIds)
}

// the joined row a finding read returns: the finding, its resource metadata, and the user's own columns
export type TopicFindingRow = {
	findingId: string
	scanId: string
	resourceId: string
	url: string
	resourceKind: TopicFinding["resourceKind"]
	title: TopicFinding["title"]
	// the resource's dates
	resourceCreatedAt: Date
	fetchedAt: Date
	// the relevance, view count, rating, package, and the user's own columns
	relevanceScore: TopicFinding["relevanceScore"]
	relevanceExplanation: TopicFinding["relevanceExplanation"]
	viewCount: TopicFinding["viewCount"]
	rating: TopicFinding["rating"]
	packageKey: string | null
	consumedAt: Date | null
	bookmarkedAt: Date | null
}

/**
 * Shapes one joined finding row into a TopicFinding, with the user's consumed and bookmarked states set and the Skill
 * of its package.
 */
export function toTopicFinding(findingRow: TopicFindingRow, findingSkills: FindingSkills): TopicFinding {
	return {
		findingId: findingRow.findingId,
		scanId: findingRow.scanId,
		resourceId: findingRow.resourceId,
		url: findingRow.url,
		resourceKind: findingRow.resourceKind,
		title: findingRow.title,
		// the source host for the metadata, its favicon path, and the published and fetched times
		source: toUrlHost(findingRow.url),
		faviconPath: null,
		publishedAt: findingRow.resourceCreatedAt.toISOString(),
		fetchedAt: findingRow.fetchedAt.toISOString(),
		// the relevance explanation, view count, rating, and the user's consumed and bookmarked states
		relevanceScore: findingRow.relevanceScore,
		relevanceExplanation: findingRow.relevanceExplanation,
		viewCount: findingRow.viewCount,
		rating: findingRow.rating,
		isConsumed: findingRow.consumedAt !== null,
		isBookmarked: findingRow.bookmarkedAt !== null,
		teamBookmarks: [],
		...findingSkills.get(findingRow.findingId),
	}
}

/**
 * The default topic feed hides consumed topic findings. The "All" view keeps them.
 */
export function filteredTopicFindings(topicFindings: TopicFinding[], includeConsumed: boolean): TopicFinding[] {
	return includeConsumed ? topicFindings : topicFindings.filter((finding) => !finding.isConsumed)
}

/**
 * "# new" is the count of topic findings that the user has not consumed, leaving out the findings rated thumbs down.
 */
export function newTopicFindingCount(topicFindings: TopicFinding[]): number {
	return topicFindings.filter((finding) => !finding.isConsumed && finding.rating !== "down").length
}
