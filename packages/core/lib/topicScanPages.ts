// the scan history's pages: five scans on screen at a time, sliced from the server's pages of scans, and the words of a
// Topic's delete

import { fetchTopicScansPage } from "@carlnotes/client/topicClient"
import { TOPIC_SCANS_PAGE_SIZE } from "@carlnotes/contracts/cardPages"
import { TABLE_PAGE_SIZE } from "@carlnotes/contracts/pagination"
import { toCountLabel } from "@carlnotes/contracts/text"
import { isInspectionTopic, type TopicKindFields, toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import type { TopicResponse, TopicScan } from "@carlnotes/contracts/topics"
import type { ServerCardPages } from "../hooks/useServerPagedCards"
import { toCardsPageRows } from "./cardSections"

// how many scans one page of the scan history shows
export const TOPIC_SCAN_HISTORY_PAGE_SIZE = TABLE_PAGE_SIZE

/**
 * Returns how many scans a topic's history lists, from the count of a page read that holds the newest page alone.
 */
function toTopicScanCount({ scans, scansPage }: Pick<TopicResponse, "scans" | "scansPage">): number {
	return scansPage?.totalCount ?? scans.length
}

/**
 * Returns the words of a Topic's delete: the action's label, the confirmation's title, and the line of a failed delete,
 * which name an inspection Topic an inspection.
 */
export function toDeleteTopicCopy(topic: TopicKindFields): {
	actionLabel: string
	title: string
	failedLine: string
} {
	const { topicNoun } = toTopicKindDefinition(topic)
	return {
		actionLabel: `Delete ${topicNoun}`,
		title: `Delete this ${topicNoun}?`,
		failedLine: `That ${topicNoun} didn't get deleted. Try again.`,
	}
}

/**
 * Returns what the delete dialog says goes with a Topic: its findings and its scans, or for an inspection Topic its
 * Inspection Findings and its Inspections.
 */
export function toDeleteTopicLine(
	topic: Pick<TopicResponse, "name" | "findings" | "scans" | "scansPage" | "inspectionCounts" | keyof TopicKindFields>,
): string {
	// an inspection Topic counts what its editor's read counted
	if (isInspectionTopic(topic)) {
		const { inspectionFindingCount = 0, inspectionCount = 0 } = topic.inspectionCounts ?? {}
		return `'${topic.name}' and its ${toCountLabel(inspectionFindingCount, "finding")} and ${toCountLabel(inspectionCount, "inspection")} go with it.`
	}
	return `'${topic.name}' and its ${toCountLabel(topic.findings.length, "finding")} and ${toCountLabel(toTopicScanCount(topic), "scan")} go with it.`
}

/**
 * Returns the scan history's pages of a topic's scans. A topic page that holds the newest page of scans reads each
 * later page from the server, and one that holds the whole history shows every page from it.
 */
export function toTopicScanPages({
	id: topicId,
	scans,
	scansPage,
}: Pick<TopicResponse, "id" | "scans" | "scansPage">): ServerCardPages<TopicScan> {
	// the server's page of scans, or the whole history as one page that holds every page on screen
	const wholeHistoryPageSize =
		Math.max(1, Math.ceil(scans.length / TOPIC_SCAN_HISTORY_PAGE_SIZE)) * TOPIC_SCAN_HISTORY_PAGE_SIZE
	return {
		queryKey: ["topic-scans", topicId],
		loadedPage: { rows: scans, page: scansPage?.page ?? 0, totalCount: toTopicScanCount({ scans, scansPage }) },
		fetchPage: (page) => fetchTopicScansPage(topicId, page).then(toCardsPageRows("scans")),
		pageSize: TOPIC_SCAN_HISTORY_PAGE_SIZE,
		fetchedPageSize: scansPage ? TOPIC_SCANS_PAGE_SIZE : wholeHistoryPageSize,
	}
}
