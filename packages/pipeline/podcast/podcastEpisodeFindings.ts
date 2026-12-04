import { SHORT_PODCAST_EPISODE_FINDINGS } from "@carlnotes/contracts/podcastEpisodes"
import type { findings } from "@carlnotes/db/schema/scans"
import { clampScore } from "../review/scorePolicy"

// a bookmark, a thumbs up, and a url Source's own page each boost an unnarrated Finding
const PODCAST_EPISODE_SCORE_BONUS = 0.2

// a Finding selected for a Podcast Episode chapter, with its Resource and source url
export type SelectedPodcastEpisodeFinding = Pick<TopicFindingRow, "findingId" | "resourceId" | "sourceUrl">

// the chapter references and ranking inputs for one Finding on the Topic
export type TopicFindingRow = {
	findingId: string
	resourceId: string
	sourceUrl: string
	// deleting the original Scan leaves its Findings without a Scan id
	foundScanId: string | null
	relevanceScore: number
	rating: (typeof findings.$inferSelect)["rating"]
	isBookmarked: boolean
	isUrlSourcePage: boolean
}

// the Topic's Findings best first, when each Resource was last narrated,
// the Scan whose Findings go first, and how many Findings the Podcast Episode narrates at most
type ToSelectedPodcastEpisodeFindingsOptions = {
	topicFindingRows: TopicFindingRow[]
	lastNarratedAtByResourceId: ReadonlyMap<string, number>
	scanId: string
	maxFindings: number
	continuityFindingIds?: ReadonlySet<string>
}

/**
 * Selects chapters from unnarrated Findings, with a limited number of previously narrated likes and bookmarks.
 */
export function toSelectedPodcastEpisodeFindings({
	topicFindingRows,
	lastNarratedAtByResourceId,
	scanId,
	maxFindings,
	continuityFindingIds,
}: ToSelectedPodcastEpisodeFindingsOptions): SelectedPodcastEpisodeFinding[] {
	// a rediscovered page keeps its history even when its Finding has a new id
	const eligibleFindings = topicFindingRows.filter((topicFinding) => topicFinding.rating !== "down")
	const unnarratedFindings = eligibleFindings.filter(
		(topicFinding) => !lastNarratedAtByResourceId.has(topicFinding.resourceId),
	)
	if (unnarratedFindings.length === 0) {
		return []
	}

	// among unnarrated Findings, prefer the current Scan on a tie, then continuity with a Topic Memory
	const isFindingFromCurrentScan = (topicFinding: TopicFindingRow): boolean => topicFinding.foundScanId === scanId
	const rankedUnnarratedFindings = unnarratedFindings.toSorted(
		(firstFinding, secondFinding) =>
			toFindingScoreWithBonuses(secondFinding) - toFindingScoreWithBonuses(firstFinding) ||
			Number(isFindingFromCurrentScan(secondFinding)) - Number(isFindingFromCurrentScan(firstFinding)) ||
			Number(Boolean(continuityFindingIds?.has(secondFinding.findingId))) -
				Number(Boolean(continuityFindingIds?.has(firstFinding.findingId))),
	)

	// a full episode may revisit three liked or bookmarked Findings and a short one may revisit one
	const { likedOrBookmarkedFindings, fallbackNarratedFindings } = toNarratedFindingGroups(
		eligibleFindings,
		lastNarratedAtByResourceId,
	)
	const returningLikedOrBookmarkedFindingLimit = maxFindings === SHORT_PODCAST_EPISODE_FINDINGS ? 1 : 3
	const returningLikedOrBookmarkedFindings = likedOrBookmarkedFindings.slice(0, returningLikedOrBookmarkedFindingLimit)

	// narrate the current Scan first and keep the original relevance order within each group
	const selectedUnnarratedFindingSet = new Set(
		rankedUnnarratedFindings.slice(0, maxFindings - returningLikedOrBookmarkedFindings.length),
	)
	const selectedUnnarratedFindings = unnarratedFindings.filter((topicFinding) =>
		selectedUnnarratedFindingSet.has(topicFinding),
	)
	const selectedFindings = [
		...selectedUnnarratedFindings.filter(isFindingFromCurrentScan),
		...selectedUnnarratedFindings.filter((topicFinding) => !isFindingFromCurrentScan(topicFinding)),
		...returningLikedOrBookmarkedFindings,
	]

	// other repeats fill only the places left after every unnarrated Finding has a chapter
	selectedFindings.push(...fallbackNarratedFindings.slice(0, maxFindings - selectedFindings.length))
	return selectedFindings.map(({ findingId, resourceId, sourceUrl }) => ({ findingId, resourceId, sourceUrl }))
}

// rotate both groups by oldest coverage first, breaking ties by the original relevance order
function toNarratedFindingGroups(
	eligibleFindings: TopicFindingRow[],
	lastNarratedAtByResourceId: ReadonlyMap<string, number>,
): { likedOrBookmarkedFindings: TopicFindingRow[]; fallbackNarratedFindings: TopicFindingRow[] } {
	// the previous episode still counts even when its Findings have since left the feed
	let lastEpisodePublishedAt = 0
	for (const publishedAt of lastNarratedAtByResourceId.values()) {
		lastEpisodePublishedAt = Math.max(lastEpisodePublishedAt, publishedAt)
	}

	// ordinary repeats can fill a thin episode without using a place reserved for a like or bookmark
	const likedOrBookmarkedFindings: TopicFindingRow[] = []
	const fallbackNarratedFindings: TopicFindingRow[] = []
	for (const topicFinding of eligibleFindings) {
		const lastNarratedAt = lastNarratedAtByResourceId.get(topicFinding.resourceId)
		if (lastNarratedAt === undefined) {
			continue
		}

		// a liked or bookmarked Finding sits out the episode immediately after its last appearance
		if (!topicFinding.isBookmarked && topicFinding.rating !== "up") {
			fallbackNarratedFindings.push(topicFinding)
		} else if (lastNarratedAt < lastEpisodePublishedAt) {
			likedOrBookmarkedFindings.push(topicFinding)
		}
	}

	// only Resources with a recorded appearance reach these lists
	const lastNarratedAt = (topicFinding: TopicFindingRow): number =>
		lastNarratedAtByResourceId.get(topicFinding.resourceId) ?? 0
	const compareFindingsByLastNarratedAt = (firstFinding: TopicFindingRow, secondFinding: TopicFindingRow): number =>
		lastNarratedAt(firstFinding) - lastNarratedAt(secondFinding)
	return {
		likedOrBookmarkedFindings: likedOrBookmarkedFindings.sort(compareFindingsByLastNarratedAt),
		fallbackNarratedFindings: fallbackNarratedFindings.sort(compareFindingsByLastNarratedAt),
	}
}

// add a score bonus for each of a Finding's bookmark, thumbs up, and url Source page, keeping the score at 1 or below
function toFindingScoreWithBonuses(topicFindingRow: TopicFindingRow): number {
	const bonusCount = [
		topicFindingRow.isBookmarked,
		topicFindingRow.rating === "up",
		topicFindingRow.isUrlSourcePage,
	].filter(Boolean).length
	return clampScore(topicFindingRow.relevanceScore + bonusCount * PODCAST_EPISODE_SCORE_BONUS)
}
