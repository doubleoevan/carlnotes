// a Topic's limit on its Findings: the filter that closes a Scan by keeping the top maxTopicFindings and leaving a
// filtered finding for each one it removes, and the open places that a Scan fills from the pages filtered before

import type { PersonalSourceScoreBonus } from "@carlnotes/contracts/sourceScoring"
import { db } from "@carlnotes/db"
import { toVisibleAuthorFilter } from "@carlnotes/db/contentFilters"
import { hasPublicSkill } from "@carlnotes/db/findingSkills"
import { findings, resources } from "@carlnotes/db/schema/scans"
import { comments } from "@carlnotes/db/schema/social"
import { topics } from "@carlnotes/db/schema/topics"
import { and, eq, exists, inArray, isNotNull, not, or, sql } from "drizzle-orm"
import { rebuildTopicDashboardsById } from "../dashboardRebuild"
import { type FilteredResource, saveFilteredFindings } from "./filteredFindings"
import { loadBookmarkedFindingRows } from "./scoreExamplePages"

// a row that the limit ranks: its id, its score, when it was found, and whether it is exempt from the limit
type RankedFindingRow = { id: string; relevanceScore: number; createdAt: Date; isExempt: boolean }

// a Topic's Finding as the limit reads it: what ranks it, the page it points at, what a filtered finding keeps, and the
// package of a Finding about a major release
export type TopicFindingRow = RankedFindingRow & {
	url: string
	resourceId: string
	reviewedContextHash: string | null
	reviewedContentHash: string | null
	personalSourceScoreBonus: PersonalSourceScoreBonus
	title: string | null
	packageKey: string | null
	packageVersion: string | null
}

// a Topic's limit and its Findings
type TopicFindings = { maxTopicFindings: number; findingRows: TopicFindingRow[] }

// a filtered page ranks as the oldest row, so a tie stays with the Finding that the Topic keeps
const FILTERED_RESOURCE_CREATED_AT = new Date(0)

/**
 * Keeps only the Topic's top maxTopicFindings Findings by relevance score. A bookmark, a rating, a Comment or a public
 * Skill Topic of its package exempts a Finding from the limit. If chosenPageUrls is set, a Finding of any other page is
 * removed first unless it is exempt. Each removed Finding leaves a filtered finding, written in the transaction that
 * deletes it. Returns the urls of the Findings that remain and how many were removed.
 */
export async function filterTopicFindings(
	topicId: string,
	chosenPageUrls?: ReadonlySet<string>,
	reviewUrls?: string[],
): Promise<{ keptFindingUrls: Set<string>; filteredFindingCount: number }> {
	// a deleted Topic has nothing to filter
	const topicFindings = await loadTopicFindings(topicId, reviewUrls)
	if (!topicFindings) {
		return { keptFindingUrls: new Set(), filteredFindingCount: 0 }
	}

	// a page that the Source did not choose takes no place in the limit
	const { findingRows, maxTopicFindings } = topicFindings
	const isUnchosenFinding = ({ isExempt, url }: TopicFindingRow): boolean =>
		!isExempt && chosenPageUrls?.has(url) === false
	const unchosenFindingRows = findingRows.filter(isUnchosenFinding)
	const rankedFindingRows = findingRows.filter((findingRow) => !isUnchosenFinding(findingRow))

	// decide which Findings fall outside the limit. a re-score can lower a score, and filtering by score alone would
	// delete a Finding its user bookmarked or wrote on
	const filteredIdSet = new Set([
		...unchosenFindingRows.map((findingRow) => findingRow.id),
		...findingIdsToFilter(rankedFindingRows, maxTopicFindings),
	])
	const removedFindingRows = findingRows.filter((findingRow) => filteredIdSet.has(findingRow.id))

	// each removed Finding leaves its filtered finding in the transaction that deletes it
	if (removedFindingRows.length > 0) {
		await db.transaction(async (transaction) => {
			await saveFilteredFindings(transaction, topicId, removedFindingRows)
			await transaction.delete(findings).where(inArray(findings.id, [...filteredIdSet]))
		})
		// The deletion can withdraw both public windows. Rebuild from the committed set of Findings.
		await rebuildTopicDashboardsById(topicId)
	}

	// return the urls of the Findings that remain, and how many were filtered out
	const keptFindingUrls = new Set(
		findingRows.filter((findingRow) => !filteredIdSet.has(findingRow.id)).map((findingRow) => findingRow.url),
	)
	return { keptFindingUrls, filteredFindingCount: removedFindingRows.length }
}

/**
 * Returns the filtered pages that rank inside the Topic's limit, best scored first: the Topic's Findings and the filtered
 * pages are ranked together by the filter's own rule, and each filtered page that the filter would keep goes back to the
 * model. A full Topic whose Findings all score at least as well keeps every filtered page out.
 */
export async function loadFilteredResourcesInsideLimit(
	topicId: string,
	filteredResources: FilteredResource[],
): Promise<FilteredResource["resource"][]> {
	// no filtered page asks for no ranking
	const topicFindings = filteredResources.length > 0 ? await loadTopicFindings(topicId, []) : null
	if (!topicFindings) {
		return []
	}

	// rank each filtered page as a row that is not exempt and older than every Finding
	const filteredResourceRows = filteredResources.map(({ resource, relevanceScore }) => ({
		id: resource.id,
		relevanceScore,
		createdAt: FILTERED_RESOURCE_CREATED_AT,
		isExempt: false,
	}))
	const filteredIdSet = new Set(
		findingIdsToFilter([...topicFindings.findingRows, ...filteredResourceRows], topicFindings.maxTopicFindings),
	)
	return filteredResources.filter(({ resource }) => !filteredIdSet.has(resource.id)).map(({ resource }) => resource)
}

/**
 * Returns the Topic's finding ids that are not exempt and rank beyond maxTopicFindings by relevance score. A tie goes to the
 * newer finding, so a Topic already full of top-scored ones can still update from a later Scan.
 */
export function findingIdsToFilter(findingRows: RankedFindingRow[], maxTopicFindings: number): string[] {
	// rank the rows that are not exempt and drop everything past the limit
	const rankedFilterableRows = findingRows
		.filter((findingRow) => !findingRow.isExempt)
		.sort(
			(first, second) =>
				second.relevanceScore - first.relevanceScore || second.createdAt.getTime() - first.createdAt.getTime(),
		)
	return rankedFilterableRows.slice(maxTopicFindings).map((findingRow) => findingRow.id)
}

// the Topic's limit on kept Findings and its Findings as the limit reads them, or null for a Topic that is gone
export async function loadTopicFindings(topicId: string, reviewUrls?: string[]): Promise<TopicFindings | null> {
	// the Topic's limit on kept Findings, and what the access check needs
	const [topic] = await db
		.select({ maxTopicFindings: topics.maxTopicFindings, ownerId: topics.ownerId, teamId: topics.teamId })
		.from(topics)
		.where(eq(topics.id, topicId))
	if (!topic) {
		return null
	}

	// Count visible Comments in place so no commented Finding is lost to an ID list limit.
	const hasComment = exists(
		db
			.select({ id: comments.id })
			.from(comments)
			.where(and(eq(comments.findingId, findings.id), toVisibleAuthorFilter(topic.ownerId, comments.authorUserId))),
	)
	const bookmarks = await loadBookmarkedFindingRows(topicId, topic)
	const bookmarkedIds = bookmarks.map(({ findingId }) => findingId)

	// Skip all exempt rows for ranking. At close, include the Scan's own exempt pages in the kept set.
	const isExempt = sql<boolean>`(${hasPublicSkill} or ${hasComment} or ${inArray(findings.id, bookmarkedIds)} or ${isNotNull(findings.rating)})`
	const includeFinding = reviewUrls ? or(not(isExempt), inArray(resources.url, reviewUrls)) : undefined
	// the Topic's Findings with their ranking scores, when each was found, the url it points at, whether it is exempt
	// from the limit, and what its filtered finding would keep. a rating exempts a Finding, and so does a public Skill
	const findingRows = await db
		.select({
			id: findings.id,
			relevanceScore: findings.relevanceScore,
			createdAt: findings.createdAt,
			url: resources.url,
			isExempt: isExempt.mapWith(Boolean),
			resourceId: findings.resourceId,
			reviewedContextHash: findings.reviewedContextHash,
			reviewedContentHash: findings.reviewedContentHash,
			personalSourceScoreBonus: findings.personalSourceScoreBonus,
			title: resources.title,
			packageKey: findings.packageKey,
			packageVersion: findings.packageVersion,
		})
		.from(findings)
		.innerJoin(resources, eq(findings.resourceId, resources.id))
		.where(and(eq(findings.topicId, topicId), includeFinding))
	return { maxTopicFindings: topic.maxTopicFindings, findingRows }
}
