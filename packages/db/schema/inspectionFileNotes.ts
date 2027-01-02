import { bigint, check, index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core"
import { encryptedJson, primaryId, toJsonCiphertextCheckSql } from "./columns"
import { inspectionRepositories } from "./inspectionRepositories"
import { users } from "./users"

// Fence a file read across Topics without indexing any source path or fact.
export const inspectionFileNotes = pgTable(
	"inspection_file_notes",
	{
		id: primaryId(),
		ownerId: text("owner_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		githubRepositoryId: bigint("github_repository_id", { mode: "number" }).notNull(),
		inputDigest: text("input_digest").notNull(),
		writer: text("writer").notNull(),
		generation: integer("generation").notNull().default(1),
		deadline: timestamp("deadline", { withTimezone: true }).notNull(),
		payload: encryptedJson("payload").$type<{
			owner: string
			repository: number
			digest: string
			id: string
			note: unknown
		}>(),
	},
	(table) => [
		uniqueIndex("inspection_file_input").on(table.ownerId, table.githubRepositoryId, table.inputDigest),
		check("inspection_file_note_ciphertext", toJsonCiphertextCheckSql(table.payload)),
	],
)

// Keep a note only while an authorized Topic retains its matching snapshot.
export const inspectionFileNoteSources = pgTable(
	"inspection_file_note_sources",
	{
		noteId: text("note_id")
			.notNull()
			.references(() => inspectionFileNotes.id, { onDelete: "cascade" }),
		topicId: text("topic_id")
			.notNull()
			.references(() => inspectionRepositories.topicId, { onDelete: "cascade" }),
		snapshot: text("snapshot").notNull(),
		expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.noteId, table.topicId, table.snapshot] }),
		index("inspection_file_source_topic").on(table.topicId),
		index("inspection_file_source_snapshot").on(table.snapshot),
		index("inspection_file_source_expiry").on(table.expiresAt),
	],
)
