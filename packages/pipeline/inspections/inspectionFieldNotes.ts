// an inspection Topic's field notes as an Inspection reads them: the active ones newest first with their raters' thumbs
// and notes, the ones raters rejected, and the background block that the finding pass, the architecture read, and the
// podcast episode's script splice, which is empty for a Topic with none
import { toOneLineText } from "@carlnotes/contracts/text"
import { db } from "@carlnotes/db"
import {
	inspectionFieldNoteCorrection,
	inspectionFieldNotePromptFeedback,
} from "@carlnotes/db/inspectionFieldNoteFeedback"
import { inspectionFieldNotes } from "@carlnotes/db/schema/inspectionFieldNotes"
import type { TopicMemoryPromptFeedback } from "@carlnotes/db/topicMemories"
import { fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { fenceUntrusted, writePrompt } from "@carlnotes/models/prompts/write"
import { and, desc, eq } from "drizzle-orm"
import { toCorrectedNoteText } from "../topicMemoryPrompt"

// the most field notes a prompt reads as background, and the most rejected ones the field notes pass reads
const FIELD_NOTE_BACKGROUND_LIMIT = 40
const REJECTED_FIELD_NOTE_LIMIT = 40

// an active field note: its id, its text, its latest correction, and its raters' newest notes with their thumbs
export type ActiveInspectionFieldNote = {
	id: string
	text: string
	correction: string | null
	feedback: TopicMemoryPromptFeedback[]
}

/**
 * Returns a Topic's active field notes, newest first, at most the limit.
 */
export function loadActiveInspectionFieldNotes(
	topicId: string,
	limit = FIELD_NOTE_BACKGROUND_LIMIT,
): Promise<ActiveInspectionFieldNote[]> {
	// each note with its latest correction and its raters' newest notes
	const fieldNoteColumns = {
		id: inspectionFieldNotes.id,
		text: inspectionFieldNotes.text,
		correction: inspectionFieldNoteCorrection,
		feedback: inspectionFieldNotePromptFeedback,
	}

	// the Topic's active notes, newest first
	return db
		.select(fieldNoteColumns)
		.from(inspectionFieldNotes)
		.where(and(eq(inspectionFieldNotes.topicId, topicId), eq(inspectionFieldNotes.status, "active")))
		.orderBy(desc(inspectionFieldNotes.createdAt), desc(inspectionFieldNotes.id))
		.limit(limit)
}

/**
 * Returns the texts of a Topic's field notes that raters rejected, the latest rejection first, at most the limit.
 */
export async function loadRejectedInspectionFieldNoteTexts(topicId: string): Promise<string[]> {
	// the rejected notes, the latest rejection first
	const rejectedRows = await db
		.select({ text: inspectionFieldNotes.text })
		.from(inspectionFieldNotes)
		.where(and(eq(inspectionFieldNotes.topicId, topicId), eq(inspectionFieldNotes.status, "rejected")))
		.orderBy(desc(inspectionFieldNotes.updatedAt), desc(inspectionFieldNotes.id))
		.limit(REJECTED_FIELD_NOTE_LIMIT)
	return rejectedRows.map(({ text }) => text)
}

/**
 * Returns the texts of a Topic's active field notes that a prompt reads as background, newest first, each corrected
 * as a topic memory is if a rater corrected it.
 */
export async function loadInspectionFieldNoteTexts(topicId: string): Promise<string[]> {
	const fieldNotes = await loadActiveInspectionFieldNotes(topicId)
	return fieldNotes.map(({ text, correction }) => toCorrectedNoteText(text, correction))
}

/**
 * Writes the field notes background block, each note on its own line fenced under the nonce, or nothing if there are
 * no field notes. The finding pass passes its own nonce, so a resumed pass keeps its cached context.
 */
export async function writeInspectionFieldNotesBlock(
	fieldNotes: string[],
	nonce: string = crypto.randomUUID(),
): Promise<string> {
	// no field notes write no block and fetch no template
	if (fieldNotes.length === 0) {
		return ""
	}

	// the notes as one fenced list, which the template takes as written
	const { template } = await fetchPromptTemplate("inspection-field-notes-background")
	const fieldNoteLines = fieldNotes.map((fieldNote) => `- ${toOneLineText(fieldNote)}`).join("\n")
	return writePrompt(template, {}, { fieldNotes: fenceUntrusted(fieldNoteLines, nonce) })
}
