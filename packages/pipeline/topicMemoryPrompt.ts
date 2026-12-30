// ranked Journal material shared by review, Coffee Break, and Topic Post Discussions
import { toOneLineText } from "@carlnotes/contracts/text"
import { toUtcDay } from "@carlnotes/contracts/time"
import type { TopicMemoryPerson } from "@carlnotes/contracts/topicMemories"
import { TOPIC_MEMORY_PROMPT_LIMIT } from "@carlnotes/contracts/topicMemoryWork"
import { loadRankedTopicMemories } from "@carlnotes/db/rankedTopicMemories"
import type { TopicMemoryPromptFeedback } from "@carlnotes/db/topicMemories"
import { fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { writeTopicMemoryBackground } from "@carlnotes/models/prompts/topicMemoryBackground"
import { reportError } from "@carlnotes/server/monitoring"

// UTF-8 bytes provide a conservative bound for byte-pair tokenization, even for short non-English text
export const TOPIC_MEMORY_PROMPT_BYTE_LIMIT = 1800
const encoder = new TextEncoder()

type TopicMemoryPromptRow = {
	text: string
	correction: string | null
	lastSeenAt: Date
	factDate?: string | null
	person?: TopicMemoryPerson | null
	feedback?: TopicMemoryPromptFeedback[]
}

/** Reads ranked topic memories for one Topic. Published scripts request public Topics only. */
export async function loadTopicMemoryPrompt({
	topicId,
	embeddings: topicMemoryEmbeddings,
	isPublicOnly,
}: {
	topicId: string
	embeddings?: number[][]
	isPublicOnly?: boolean
}): Promise<string> {
	// fetch the prompt fragment only when there is Journal material to render
	const rankedTopicMemories = await loadBackgroundTopicMemories({
		topicId,
		embeddings: topicMemoryEmbeddings,
		isPublicOnly,
	})
	if (rankedTopicMemories.length === 0) {
		return ""
	}
	const { template: topicMemoryTemplate } = await fetchPromptTemplate("topic-memory-background")
	return toTopicMemoryPromptText(rankedTopicMemories, { topicMemoryTemplate: topicMemoryTemplate })
}

/**
 * Reads the ranked topic memories that a prompt or a podcast episode plan uses as background. A failed read is reported
 * and returns none.
 */
export async function loadBackgroundTopicMemories(
	options: Parameters<typeof loadRankedTopicMemories>[0],
): ReturnType<typeof loadRankedTopicMemories> {
	try {
		return await loadRankedTopicMemories(options)
	} catch (error) {
		// the caller goes on with no topic memories
		console.error(`could not read the topic memories of topic ${options.topicId}`, error)
		reportError(new Error("the topic memories could not be read"), "worker", { topicId: options.topicId })
		return []
	}
}

type ToTopicMemoryPromptTextOptions = {
	topicMemoryTemplate?: string
	onIncludedClaim?: (topicMemoryRow: TopicMemoryPromptRow) => void
}

/**
 * Renders the ranked rows that fit, with corrections inside the same fence as the claims.
 */
export function toTopicMemoryPromptText(
	topicMemoryRows: TopicMemoryPromptRow[],
	{ topicMemoryTemplate, onIncludedClaim }: ToTopicMemoryPromptTextOptions = {},
): string {
	// budget the formatted lines before fencing them with a fixed overhead
	const topicMemoryLines: string[] = []
	let remainingPromptBytes = TOPIC_MEMORY_PROMPT_BYTE_LIMIT
	// a longer correction can exhaust the remaining budget before the page limit
	let includedClaimCount = 0
	for (const topicMemoryRow of topicMemoryRows) {
		if (includedClaimCount === TOPIC_MEMORY_PROMPT_LIMIT) {
			break
		}
		// skip an oversized claim without using a slot
		const topicMemoryLine = toDatedClaimLine(topicMemoryRow)
		const claimLineBytes = encoder.encode(topicMemoryLine).length + 1
		// a dated claim is never split. one that does not fit is left out, and a shorter one after it still fits
		if (claimLineBytes > remainingPromptBytes) {
			continue
		}
		// count only complete claims against the total
		includedClaimCount++
		topicMemoryLines.push(topicMemoryLine)
		onIncludedClaim?.(topicMemoryRow)
		remainingPromptBytes -= claimLineBytes
		// each of the claim's notes follows it on a line of its own
		for (const { rating: topicMemoryRating, note: topicMemoryFeedbackNote } of topicMemoryRow.feedback ?? []) {
			const topicMemoryFeedbackLine = toRatingNoteLine({ rating: topicMemoryRating, note: topicMemoryFeedbackNote })
			const feedbackLineBytes = encoder.encode(topicMemoryFeedbackLine).length + 1
			// a note past the remaining bytes is left out
			if (feedbackLineBytes <= remainingPromptBytes) {
				topicMemoryLines.push(topicMemoryFeedbackLine)
				remainingPromptBytes -= feedbackLineBytes
			}
		}
	}

	return topicMemoryLines.length > 0 ? writeTopicMemoryBackground(topicMemoryLines.join("\n"), topicMemoryTemplate) : ""
}

/**
 * Returns a rated note as a prompt reads it: the note's text, or with a correction the words not to say and the
 * correction. Topic memories and field notes read the same way.
 */
export function toCorrectedNoteText(text: string, correction: string | null): string {
	return correction ? `do not say ${text}; the correction says ${correction}` : text
}

/**
 * Returns one rater's thumb and note on the line under the rated note's line in a prompt.
 */
export function toRatingNoteLine({ rating, note }: TopicMemoryPromptFeedback): string {
	return `  ${rating === "up" ? "Thumbs up" : "Thumbs down"} note: ${toOneLineText(note)}`
}

// keep event and observation dates separate so Carl can interpret dates in a historical Scan
function toDatedClaimLine({ text, correction, factDate, person, lastSeenAt }: TopicMemoryPromptRow): string {
	const claim = toCorrectedNoteText(text, correction)
	const datePrecision = factDate?.length === 4 ? "year" : factDate?.length === 7 ? "month" : "date"
	const eventDate = factDate ? `Event ${datePrecision} ${factDate}. ` : ""
	const identity = person ? `Person ${person.name} (${person.identifyingDetail}). ` : ""
	// a row saved with a line break stays one row of the block
	return toOneLineText(`- [${eventDate}${identity}Last seen in the ${toUtcDay(lastSeenAt)} Scan] ${claim}`)
}
