// a rater's thumbs on an inspection Topic's field notes, rated as a Journal's topic memories are: the save, and the
// SQL that reads a field note's latest correction and its raters' notes for the next Inspection
import { toOneLineText } from "@carlnotes/contracts/text"
import type { TopicMemoryFeedback } from "@carlnotes/contracts/topicMemories"
import { and, eq, sql } from "drizzle-orm"
import { canRateTopicMemories } from "./findingPermissions"
import { type DbTransaction, db } from "./index"
import { lockPersonalSourcesTopic } from "./personalSourcesLocks"
import { inspectionFieldNoteFeedback, inspectionFieldNotes } from "./schema/inspectionFieldNotes"
import { TOPIC_MEMORY_FEEDBACK_PER_PROMPT, type TopicMemoryPromptFeedback, toRaterCanRate } from "./topicMemories"

// a field note's rating counts only while its rater may still rate the Topic's notes
const fieldNoteRaterCanRate = toRaterCanRate(inspectionFieldNotes.topicId, inspectionFieldNoteFeedback.userId)

// a field note's latest correction: the newest thumbs-down note of a rater who may still rate, decrypted as its column
// is
export const inspectionFieldNoteCorrection = sql<string | null>`(
	select ${inspectionFieldNoteFeedback.note} from ${inspectionFieldNoteFeedback}
	where ${inspectionFieldNoteFeedback.fieldNoteId} = ${inspectionFieldNotes.id}
	and ${inspectionFieldNoteFeedback.rating} = 'down' and ${inspectionFieldNoteFeedback.note} is not null
	and ${fieldNoteRaterCanRate}
	order by ${inspectionFieldNoteFeedback.updatedAt} desc, ${inspectionFieldNoteFeedback.userId} limit 1
)`.mapWith(inspectionFieldNoteFeedback.note)

// a field note's newest notes from raters who may still rate, with their thumbs and without who gave them. the json
// holds each note as ciphertext, which the read decrypts
export const inspectionFieldNotePromptFeedback = sql<TopicMemoryPromptFeedback[]>`coalesce((
	select jsonb_agg(jsonb_build_object('rating', field_note_feedback.rating, 'note', field_note_feedback.note)
		order by field_note_feedback.updated_at desc, field_note_feedback.user_id)
	from (select rating, note, updated_at, user_id from ${inspectionFieldNoteFeedback}
		where ${inspectionFieldNoteFeedback.fieldNoteId} = ${inspectionFieldNotes.id}
		and ${inspectionFieldNoteFeedback.note} is not null and ${fieldNoteRaterCanRate}
		order by updated_at desc, user_id limit ${TOPIC_MEMORY_FEEDBACK_PER_PROMPT}) as field_note_feedback
), '[]'::jsonb)`.mapWith(toPlainPromptFeedback)

// the raters' notes with each one decrypted as its column is. a driver that does not parse jsonb returns its text
function toPlainPromptFeedback(value: unknown): TopicMemoryPromptFeedback[] {
	const promptFeedback = (typeof value === "string" ? JSON.parse(value) : value) as TopicMemoryPromptFeedback[]
	return promptFeedback.map(({ rating, note }) => ({
		rating,
		note: inspectionFieldNoteFeedback.note.mapFromDriverValue(note) as string,
	}))
}

// the Topic, the field note, the rater, and their thumb with its note
type SaveInspectionFieldNoteFeedbackOptions = {
	topicId: string
	fieldNoteId: string
	userId: string
	feedback: TopicMemoryFeedback
}

/**
 * Saves one rater's thumb on an active field note. A thumbs-down with no note rejects the field note, which leaves the
 * Binder and what the next Inspection reads.
 */
export function saveInspectionFieldNoteFeedback(
	options: SaveInspectionFieldNoteFeedbackOptions,
): Promise<"saved" | "missing" | "forbidden"> {
	return db.transaction(async (transaction) => {
		// recheck the rater's authority after waiting for writes on the same Topic
		const { topicId, userId } = options
		const topic = await lockPersonalSourcesTopic(transaction, topicId)
		if (!topic) {
			return "missing"
		}
		// a lead can lose access while this request waits on the lock
		if (!(await canRateTopicMemories(userId, topic, transaction))) {
			return "forbidden"
		}
		return writeInspectionFieldNoteFeedback(transaction, options)
	})
}

// the Topic lock protects the active field note and its feedback through this write
async function writeInspectionFieldNoteFeedback(
	transaction: DbTransaction,
	{ topicId, fieldNoteId, userId, feedback }: SaveInspectionFieldNoteFeedbackOptions,
): Promise<"saved" | "missing"> {
	// only the named Topic's active field notes take a thumb
	const [fieldNote] = await transaction
		.select({ id: inspectionFieldNotes.id })
		.from(inspectionFieldNotes)
		.where(
			and(
				eq(inspectionFieldNotes.topicId, topicId),
				eq(inspectionFieldNotes.id, fieldNoteId),
				eq(inspectionFieldNotes.status, "active"),
			),
		)
	if (!fieldNote) {
		return "missing"
	}

	// clear the rater's thumb, with any note it gave
	if (feedback.rating === null) {
		await transaction
			.delete(inspectionFieldNoteFeedback)
			.where(
				and(eq(inspectionFieldNoteFeedback.fieldNoteId, fieldNoteId), eq(inspectionFieldNoteFeedback.userId, userId)),
			)
		return "saved"
	}

	// both thumbs save their own note on one line. only a thumbs-down's note corrects the field note
	const note = toOneLineText(feedback.note ?? "") || null
	const updatedAt = new Date()
	const values = { rating: feedback.rating, note, updatedAt }
	await transaction
		.insert(inspectionFieldNoteFeedback)
		.values({ fieldNoteId, userId, ...values })
		.onConflictDoUpdate({
			target: [inspectionFieldNoteFeedback.fieldNoteId, inspectionFieldNoteFeedback.userId],
			set: values,
		})

	// a thumbs-down with no note rejects the field note
	if (feedback.rating === "down" && !note) {
		await transaction
			.update(inspectionFieldNotes)
			.set({ status: "rejected", updatedAt })
			.where(eq(inspectionFieldNotes.id, fieldNoteId))
	}
	return "saved"
}
