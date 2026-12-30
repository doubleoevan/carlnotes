import type { TopicFinding } from "@carlnotes/contracts/findings"
import { toPlainText } from "@carlnotes/contracts/spokenText"
import type { TopicDetails } from "@carlnotes/contracts/topics"

// the same hint identifies every control that opens a Topic Finding note
export const TOPIC_FINDING_NOTE_TOOLTIP = "A topic finding note from Carl"

// Match the section, the individual finding and its tooltip to the same assignment.
const TOPIC_FINDING_LABELS = {
	section: "Topic findings",
	heading: "Topic Finding",
	tooltip: TOPIC_FINDING_NOTE_TOOLTIP,
}
const SKILL_FINDING_LABELS = {
	section: "Skill discoveries",
	heading: "Skill discovery",
	tooltip: "A Skill discovery note from Carl",
}

/** Use Skill labels in the interface while preserving the Topic Finding actions and data. */
export function toTopicFindingLabels(topic: Pick<TopicDetails, "packageSkill">): typeof TOPIC_FINDING_LABELS {
	return topic.packageSkill ? SKILL_FINDING_LABELS : TOPIC_FINDING_LABELS
}

export const TOPIC_NOTE_LABEL = "Carl's notes"
export const EMPTY_TOPIC_FINDING_NOTE = "No notes yet."

/**
 * Identifies a Topic Finding the same way in a link and its playback label.
 */
export function toTopicFindingTitle(topicFinding: Pick<TopicFinding, "title" | "url">): string {
	return toPlainText(topicFinding.title ?? "").trim() || topicFinding.url
}
