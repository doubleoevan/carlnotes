// the rows a topic page's head is built from, taken from the rows that the page itself loads

import type { TopicFinding } from "@carlnotes/contracts/findings"
import type { sources } from "@carlnotes/db/schema/topics"
import type { ScanFinding } from "../jsonLd"
import type { TopicWithOwner } from "./accessibleFindings"
import type { TopicScanRowWithGroups } from "./topicScanRows"

// what a topic page's head reads, from the rows that the page loads: the topic with its owner, its ready Sources, its
// shown findings, its last scan summary, its last scan's shown findings, when its feed last changed, and whether it has
// a published podcast episode
export type TopicPageHeadRows = {
	topicWithOwner: TopicWithOwner
	sourceCount: number
	keptCount: number
	// what the description and the structured data read
	scanSummary: string | null
	lastScanFindings: ScanFinding[]
	feedUpdatedAt: Date
	hasPublishedPodcastEpisode: boolean
}

// the rows that a topic page loaded, which its head is built from
type ToTopicPageHeadRowsOptions = {
	topicWithOwner: TopicWithOwner
	topicSourceRows: Pick<typeof sources.$inferSelect, "status">[]
	scanRows: TopicScanRowWithGroups[]
	lastScanId?: string
	topicFindings: TopicFinding[]
	hasPublishedPodcastEpisode: boolean
}

/**
 * Returns a topic page's head rows from the rows the page loaded, read as toTopicPreview, lastScan, scanFindings, and
 * loadTopicFeedUpdatedAt read them.
 */
export function toTopicPageHeadRows({
	topicWithOwner,
	topicSourceRows,
	scanRows,
	lastScanId,
	topicFindings,
	hasPublishedPodcastEpisode,
}: ToTopicPageHeadRowsOptions): TopicPageHeadRows {
	// the newest scan's row holds the topic's shown finding count, its newest shown finding's time, and the summary of
	// the newest succeeded scan that kept findings
	const [newestScanRow] = scanRows
	return {
		topicWithOwner,
		sourceCount: topicSourceRows.filter((topicSource) => topicSource.status === "ready").length,
		keptCount: newestScanRow?.shownFindingCount ?? 0,
		scanSummary: newestScanRow?.headScanSummary ?? null,
		// the last scan's shown findings, most relevant first
		lastScanFindings: topicFindings
			.filter((topicFinding) => topicFinding.scanId === lastScanId && topicFinding.rating !== "down")
			.map(({ title, url, relevanceExplanation }) => ({ title, url, relevanceExplanation })),
		feedUpdatedAt: newestScanRow?.newestShownFindingAt ?? topicWithOwner.topic.createdAt,
		hasPublishedPodcastEpisode,
	}
}
