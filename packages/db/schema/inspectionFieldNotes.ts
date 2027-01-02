import { check, index, integer, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core"
import {
	encryptedJson,
	encryptedText,
	primaryId,
	rating,
	timestamps,
	toCiphertextCheckSql,
	toJsonCiphertextCheckSql,
} from "./columns"
import { inspections } from "./inspections"
import { topics } from "./topics"
import { users } from "./users"

// a field note's status: active while the next Inspection reads it, outdated once an Inspection says it no longer
// holds, and rejected once a rater gives it a thumbs-down with no note
const inspectionFieldNoteStatuses = ["active", "outdated", "rejected"] as const

// Retain repository facts and owner decisions for subsequent Inspections.
export const inspectionFieldNotes = pgTable(
	"inspection_field_notes",
	{
		id: primaryId(),
		topicId: text("topic_id")
			.notNull()
			.references(() => topics.id, { onDelete: "cascade" }),
		// the note's text, encrypted. the write checks the length that the ciphertext hides
		text: encryptedText("text").notNull(),
		status: text("status", { enum: inspectionFieldNoteStatuses }).notNull().default("active"),
		// the Inspection that wrote it, and the Inspection that last kept it active
		firstInspectionId: text("first_inspection_id").references(() => inspections.id, { onDelete: "set null" }),
		lastSeenInspectionId: text("last_seen_inspection_id").references(() => inspections.id, {
			onDelete: "set null",
		}),
		...timestamps(),
	},
	// the Topic's notes by status, the Inspection references a delete clears, and the text's ciphertext
	(table) => [
		index("inspection_field_notes_topic_status_idx").on(table.topicId, table.status),
		index("inspection_field_notes_first_inspection_idx").on(table.firstInspectionId),
		index("inspection_field_notes_last_seen_inspection_idx").on(table.lastSeenInspectionId),
		check("inspection_field_notes_ciphertext", toCiphertextCheckSql(table.text)),
	],
)

// one rater's thumb on a field note with the note they gave, as a Topic's raters rate its topic memories
export const inspectionFieldNoteFeedback = pgTable(
	"inspection_field_note_feedback",
	{
		fieldNoteId: text("field_note_id")
			.notNull()
			.references(() => inspectionFieldNotes.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		// the thumb and its encrypted note. the route checks the length that the ciphertext hides
		rating: rating("rating").notNull(),
		note: encryptedText("note"),
		...timestamps(),
	},
	// one thumb for each rater and field note, a rater's thumbs for an account's delete, and the note's ciphertext
	(table) => [
		primaryKey({ columns: [table.fieldNoteId, table.userId] }),
		index("inspection_field_note_feedback_user_idx").on(table.userId),
		check("inspection_field_note_feedback_ciphertext", toCiphertextCheckSql(table.note)),
	],
)

// Pool identity includes the billing owner, team, and immutable GitHub repository. Never reuse an old owner's evidence.
export const repositoryTakeaways = pgTable(
	"repository_takeaways",
	{
		id: primaryId(),
		pool: text("pool").notNull(),
		sourceTopicId: text("source_topic_id")
			.notNull()
			.references(() => topics.id, { onDelete: "cascade" }),
		sourceVisibility: text("source_visibility").notNull(),
		tag: text("tag", { enum: ["product", "performance", "security", "upgrades", "quality"] }).notNull(),
		identity: text("identity").notNull(),
		pathSignature: text("path_signature"),
		evidence: encryptedJson("evidence")
			.$type<{ text: string; path: string; line: number; symbol: string; digest: string }>()
			.notNull(),
		learnedSha: text("learned_sha").notNull(),
		outdatedSha: text("outdated_sha"),
		outdatedAt: timestamp("outdated_at", { withTimezone: true }),
		status: text("status", { enum: inspectionFieldNoteStatuses }).notNull().default("active"),
		version: integer("version").notNull().default(1),
		...timestamps(),
	},
	(table) => [
		index("repository_takeaways_pool_idx").on(table.pool, table.status),
		index("repository_takeaways_source_idx").on(table.sourceTopicId),
		check("repository_takeaways_ciphertext", toJsonCiphertextCheckSql(table.evidence)),
	],
)
// Append-only votes preserve the order of overlapping corrections. Read the last version for each actor.
export const repositoryTakeawayFeedback = pgTable(
	"repository_takeaway_feedback",
	{
		takeawayId: text("takeaway_id")
			.notNull()
			.references(() => repositoryTakeaways.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		version: integer("version").notNull(),
		rating: rating("rating"),
		note: encryptedText("note"),
		...timestamps(),
	},
	(table) => [
		primaryKey({ columns: [table.takeawayId, table.version] }),
		index("repository_takeaway_feedback_actor_idx").on(table.userId),
		check("repository_takeaway_feedback_ciphertext", toCiphertextCheckSql(table.note)),
	],
)
