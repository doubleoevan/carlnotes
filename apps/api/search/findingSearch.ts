// the site search's finding reader: the findings whose resource title, else its url, contains the query, on the
// topics the user may open, under the same invite activation gate the topic page reads, each as its topic's feed shows
// it with the user's consumed and bookmarked states and whether the user may rate and bookmark it
import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import type { FindingSearchRow, FindingSearchTopic, SearchRow } from "@carlnotes/contracts/search"
import { toTopicPath } from "@carlnotes/contracts/seo"
import { toTopicImageUrlsOrNull } from "@carlnotes/contracts/topicImages"
import { db, isFindingShown } from "@carlnotes/db"
import { toActivatedScanFilter } from "@carlnotes/db/contentFilters"
import { loadUserAccess } from "@carlnotes/db/quotas"
import { bookmarks, consumptions, findings, resources, scans } from "@carlnotes/db/schema/scans"
import { topics } from "@carlnotes/db/schema/topics"
import { and, eq, inArray, like, type SQL, sql } from "drizzle-orm"
import { toContainsLikePattern } from "../likePattern"
import { loadLatestPodcastEpisodes } from "../podcast/latestPodcastEpisodes"
import { loadTopicFindingPermissions } from "../topic/findingPermissions"
import { loadFindingSkills } from "../topic/findingSkills"
import {
	TOPIC_FINDING_COLUMNS,
	toBookmarkJoinCondition,
	toConsumptionJoinCondition,
	toTopicFinding,
	USER_FINDING_COLUMNS,
	VISITOR_FINDING_COLUMNS,
} from "../topic/findings"
import { toFindableTopicFilter, toTopicViewFilter } from "../topic/permissions"

// who is searching, whether they are an admin, the trimmed query, the most rows to read, the filter the finding's
// topic's tags must pass, and the finding filter, the shown findings by default
export type SearchFindingsOptions = {
	userId: string | null
	isAdmin: boolean
	query: string
	limit: number
	topicTagFilter?: SQL
	findingFilter?: SQL
}

// the shortest query the finding search reads. a trigram index narrows nothing under three characters, so a shorter
// query would read every resource
const FINDING_SEARCH_MIN_CHARS = 3

/**
 * Returns the shown findings whose resource title, else its url, contains the query, on the topics the user may open,
 * shorter titles first. An invite topic's findings are kept only from the user's subscription's activation on.
 */
export async function searchFindings(searchFindingsOptions: SearchFindingsOptions): Promise<FindingSearchRow[]> {
	// a query too short for the trigram index finds no finding
	if (searchFindingsOptions.query.length < FINDING_SEARCH_MIN_CHARS) {
		return []
	}

	// the matching findings
	return readFindingRows(searchFindingsOptions.userId, toFindingSearchQuery(searchFindingsOptions))
}

/** Reads the displayed Findings together, applying the same access and action permissions as search. */
export async function loadTopicUpdateFindings(
	findingIds: string[],
	userId: string | null,
): Promise<FindingSearchRow[]> {
	if (!findingIds.length) {
		return []
	}
	const isAdmin = userId ? (await loadUserAccess(userId)).isAdmin : false
	return readFindingRows(
		userId,
		toFindingQuery({
			userId,
			isAdmin,
			limit: findingIds.length,
			match: inArray(findings.id, findingIds),
		}),
	)
}

// Search and Brews News present the same Finding and the current reader's permissions.
async function readFindingRows(
	userId: string | null,
	query: ReturnType<typeof toFindingQuery>,
): Promise<FindingSearchRow[]> {
	const findingRows = await query
	if (findingRows.length === 0) {
		return []
	}

	// whether the user may rate and bookmark each topic's findings, read for every topic at once, and the Skills of the
	// findings' packages
	const [findingPermissionsByTopicId, findingSkills] = await Promise.all([
		loadTopicFindingPermissions(
			userId,
			findingRows.map((findingRow) => findingRow.topic),
		),
		loadFindingSkills(findingRows, userId),
	])

	// shape each finding as its topic's feed shows it, in a search row linked to its topic's page
	return findingRows.map((findingRow) => ({
		kind: "finding",
		id: findingRow.findingId,
		name: findingRow.title ?? findingRow.url,
		path: toTopicPath(findingRow.topic),
		date: findingRow.resourceCreatedAt.toISOString(),
		keptAt: findingRow.keptAt.toISOString(),
		count: findingRow.viewCount,
		finding: toTopicFinding(findingRow, findingSkills),
		topic: {
			...toFindingSearchTopic(findingRow.topic, findingPermissionsByTopicId),
			image: toTopicImageUrlsOrNull(findingRow.topic.id, findingRow.topic.imageHash),
			topicKind: findingRow.topic.topicKind,
			packageSkill: findingRow.topic.packageSkill ?? undefined,
		},
	}))
}

/**
 * Returns a finding row's topic, with whether the user may rate and bookmark its findings.
 */
export function toFindingSearchTopic(
	{ id, name, prompt, visibility }: Pick<typeof topics.$inferSelect, "id" | "name" | "prompt" | "visibility">,
	findingPermissionsByTopicId: Map<string, { canRate: boolean; canBookmark: boolean }>,
): FindingSearchTopic {
	const topicFindingPermissions = findingPermissionsByTopicId.get(id) ?? { canRate: false, canBookmark: false }
	return { id, name, prompt, visibility, ...topicFindingPermissions }
}

/**
 * Returns the latest podcast episode the user may listen to of each finding row's topic, once per topic, with its chapters.
 */
export async function loadFindingTopicPodcastEpisodes(
	searchRows: SearchRow[],
	userId: string | null,
): Promise<PodcastEpisode[]> {
	// the finding rows' topics, each once
	const topicIds = [
		...new Set(searchRows.flatMap((searchRow) => (searchRow.kind === "finding" ? [searchRow.topic.id] : []))),
	]
	if (topicIds.length === 0) {
		return []
	}

	// the topics' access fields, then each one's latest podcast episode
	const topicRows = await db
		.select({
			id: topics.id,
			name: topics.name,
			ownerId: topics.ownerId,
			visibility: topics.visibility,
			imageHash: topics.imageHash,
		})
		.from(topics)
		.where(inArray(topics.id, topicIds))
	return [...(await loadLatestPodcastEpisodes(topicRows, userId)).values()]
}

/**
 * Returns the finding search's query: the title or url match through its trigram index, on the shown findings of the
 * topics the user may open, shorter titles first.
 */
// biome-ignore lint/nursery/useExplicitReturnType: drizzle's select builder type is generated, and naming it here would break on an upgrade
export function toFindingSearchQuery({ query, ...options }: SearchFindingsOptions) {
	const titleOrUrl = sql`lower(coalesce(${resources.title}, ${resources.url}))`
	return toFindingQuery({ ...options, match: like(titleOrUrl, toContainsLikePattern(query)) })
}

// biome-ignore lint/nursery/useExplicitReturnType: the query builder owns its generated result type
function toFindingQuery({
	userId,
	isAdmin,
	limit,
	topicTagFilter,
	findingFilter = isFindingShown,
	match,
}: Omit<SearchFindingsOptions, "query"> & { match: SQL }) {
	// each matched resource's findings as the topic feed reads them, their topics, and the scans that last reviewed them
	const findingQuery = db
		.select({
			// the finding as its topic's feed reads it, the user's consumed and bookmarked states, and the topic the row
			// names and checks
			...TOPIC_FINDING_COLUMNS,
			...(userId ? USER_FINDING_COLUMNS : VISITOR_FINDING_COLUMNS),
			topic: {
				id: topics.id,
				name: topics.name,
				prompt: topics.prompt,
				ownerId: topics.ownerId,
				visibility: topics.visibility,
				teamId: topics.teamId,
				imageHash: topics.imageHash,
				topicKind: topics.topicKind,
				packageSkill: topics.packageSkill,
			},
			keptAt: findings.createdAt,
		})
		.from(resources)
		.innerJoin(findings, eq(findings.resourceId, resources.id))
		.innerJoin(topics, eq(findings.topicId, topics.id))
		.innerJoin(scans, eq(findings.scanId, scans.id))
		.$dynamic()

	// left join a user's consumed and bookmark rows. a visitor skips the join
	const markedQuery = userId
		? findingQuery
				.leftJoin(consumptions, toConsumptionJoinCondition(userId))
				.leftJoin(bookmarks, toBookmarkJoinCondition(userId))
		: findingQuery

	// the findings of the topics that the view rules allow, and for an admin of every topic that runs Scans, shorter
	// titles first. an invite topic's findings start at the activation of the user's subscription
	const topicViewFilter = toFindableTopicFilter({ isAdmin, viewFilter: toTopicViewFilter(userId) })
	return markedQuery
		.where(and(match, findingFilter, topicViewFilter, topicTagFilter, toActivatedScanFilter(userId)))
		.orderBy(sql`length(coalesce(${resources.title}, ${resources.url}))`, findings.id)
		.limit(limit)
}
