import type { TopicFinding } from "@carlnotes/contracts/findings"
import { toPlainText } from "@carlnotes/contracts/spokenText"

// the same hint identifies every control that opens a Topic Finding note
export const TOPIC_FINDING_NOTE_TOOLTIP = "A topic finding note from Carl"

export const TOPIC_NOTE_LABEL = "Carl's notes"
export const EMPTY_TOPIC_FINDING_NOTE = "No notes yet."

/**
 * Identifies a Topic Finding the same way in a link and its playback label.
 */
export function toTopicFindingTitle(topicFinding: Pick<TopicFinding, "title" | "url">): string {
	return toPlainText(topicFinding.title ?? "").trim() || topicFinding.url
}
