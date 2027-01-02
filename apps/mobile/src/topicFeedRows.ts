import type { TopicFinding } from "@carlnotes/contracts/findings"
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import type { TopicDetails, TopicFeedResponse, TopicSectionKey } from "@carlnotes/contracts/topics"
import { TOPICS_PER_PAGE } from "@carlnotes/contracts/topics"
import {
	EMPTY_FILTERED_FINDINGS,
	EMPTY_TOPIC_FINDINGS,
	toTopicsPageSections,
} from "@carlnotes/core/lib/topicFeedLabels"

// one recycled list contains headings, finding cards, an inspection Topic's findings list, empty lines, a new topic
// line, and expansion buttons
export type TopicFeedRow = { key: string } & (
	| { kind: "pagination"; sectionKey: "yours" | "subscribed"; pageIndex: number; pageCount: number }
	| { kind: "section"; sectionKey: TopicSectionKey; topicCount: number; isExpanded: boolean }
	| { kind: "topic"; topic: TopicDetails; isFirstInSection: boolean }
	| { kind: "findings"; topic: TopicDetails; findingRows: TopicFindingRow[] }
	// an inspection Topic's findings list, which reads its own findings
	| { kind: "inspectionFindings"; topic: TopicDetails }
	| { kind: "empty"; text: string }
	| { kind: "newTopic" }
	| { kind: "more"; topicKey: string; findingCount: number; isExpanded: boolean }
)

// one topic's rows within its section, whether it leads the section, and the topics the user expanded
type ToTopicPreviewRowsOptions = {
	topic: TopicDetails
	sectionKey: TopicSectionKey
	isFirstInSection: boolean
	expandedTopicKeys?: ReadonlySet<string>
}

// the feed, the one open section, and the topics the user expanded
type ToTopicFeedRowsOptions = {
	topicFeed: TopicFeedResponse
	openSection: TopicSectionKey | null
	expandedTopicKeys?: ReadonlySet<string>
}

// a finding with its rank in the topic, and whether it ends the topic's list
export type TopicFindingRow = {
	finding: TopicFinding
	topicFindingRank: number | null
	isLast: boolean
}

/**
 * Flattens Home into distinct recycling types with identity scoped to its section.
 */
export function toTopicFeedRows({ topicFeed, openSection, expandedTopicKeys }: ToTopicFeedRowsOptions): TopicFeedRow[] {
	const rows: TopicFeedRow[] = []
	for (const section of toTopicsPageSections(topicFeed.sections)) {
		// keep every section reachable while only one is expanded
		rows.push({
			key: section.key,
			kind: "section",
			sectionKey: section.key,
			topicCount: section.position?.totalCount ?? section.topics.length,
			isExpanded: section.key === openSection,
		})

		// a closed section shows only its heading
		if (section.key !== openSection) {
			continue
		}

		// the open section's topics, or its line that starts a new topic
		if ((section.position?.totalCount ?? section.topics.length) === 0) {
			rows.push({ key: `${section.key}:newTopic`, kind: "newTopic" })
		}
		// append the preview rows for each topic
		for (const [i, topic] of section.topics.entries()) {
			rows.push(...toTopicPreviewRows({ topic, sectionKey: section.key, isFirstInSection: i === 0, expandedTopicKeys }))
		}
		// check whether this section needs page controls
		const { key, position } = section
		if (
			(key === "yours" || key === "subscribed") &&
			position &&
			position.totalCount > 0 &&
			(position.page > 0 || position.totalCount > TOPICS_PER_PAGE)
		) {
			// append the pagination row
			rows.push({
				key: `${key}:pages`,
				kind: "pagination",
				sectionKey: key,
				pageIndex: position.page,
				pageCount: Math.max(position.page + 1, Math.ceil(position.totalCount / TOPICS_PER_PAGE)),
			})
		}
	}

	// every heading, then the open section's rows under its heading
	return rows
}

/**
 * Selects Home topics for visitors and the account's initial Topic section.
 */
export function toInitialTopicSection(topicFeed: TopicFeedResponse): TopicSectionKey {
	// the public feed has no account-owned section
	if (!topicFeed.sections.some((section) => section.key === "yours")) {
		return "home"
	}
	// the web's first-open-section rule
	const ownTopicCount = topicFeed.sections.find((section) => section.key === "yours")?.topics.length ?? 0
	const subscribedTopicCount = topicFeed.sections.find((section) => section.key === "subscribed")?.topics.length ?? 0
	return ownTopicCount === 0 && subscribedTopicCount > 0 ? "subscribed" : "yours"
}

/**
 * Numbers unpinned findings and marks the last separator in their shared card.
 */
export function toTopicFindingRows(findings: TopicFinding[]): TopicFindingRow[] {
	let topicFindingRank = 0
	return findings.map((finding, i) => {
		// bookmarks occupy the rank slot without consuming a number
		if (!finding.isBookmarked) {
			topicFindingRank += 1
		}
		return {
			finding,
			topicFindingRank: finding.isBookmarked ? null : topicFindingRank,
			isLast: i === findings.length - 1,
		}
	})
}

// show five findings until the user expands this topic in place
function toTopicPreviewRows({
	topic,
	sectionKey,
	isFirstInSection,
	expandedTopicKeys,
}: ToTopicPreviewRowsOptions): TopicFeedRow[] {
	// include the section in every key when a topic occurs in more than one section
	const prefix = `${sectionKey}:${topic.id}`
	const rows: TopicFeedRow[] = [{ key: prefix, kind: "topic", topic, isFirstInSection }]

	// an inspection Topic's findings list reads its own findings, with its own more toggle
	if (isInspectionTopic(topic)) {
		rows.push({ key: `${prefix}:inspectionFindings`, kind: "inspectionFindings", topic })
		return rows
	}

	// the first five findings until the user expands the topic
	const isExpanded = expandedTopicKeys?.has(prefix) ?? false
	const previewFindings = isExpanded ? topic.findings : topic.findings.slice(0, 5)

	// the findings card, or the empty line for a topic with none to show
	if (previewFindings.length > 0) {
		rows.push({ key: `${prefix}:findings`, kind: "findings", topic, findingRows: toTopicFindingRows(previewFindings) })
	}
	if (previewFindings.length === 0) {
		rows.push({
			key: `${prefix}:empty`,
			kind: "empty",
			text: topic.lastScanAt ? EMPTY_FILTERED_FINDINGS : EMPTY_TOPIC_FINDINGS,
		})
	}

	// the toggle for the findings past the first five
	if (topic.findings.length > 5) {
		rows.push({
			key: `${prefix}:more`,
			kind: "more",
			topicKey: prefix,
			findingCount: topic.findings.length - 5,
			isExpanded,
		})
	}
	return rows
}
