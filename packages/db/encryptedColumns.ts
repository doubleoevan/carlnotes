// every column that holds ciphertext: the columns of the encrypted column types, and the chat and Personal sources
// columns that their code encrypts. the step that encrypts the plaintext values that the typed columns held before they
// were encrypted, and the rotation that encrypts again every value under a key other than the ring's first
import { requireCurrentEncryptionKey } from "@carlnotes/server/encryptionKeys"
import {
	decryptPrivateText,
	encryptPrivateText,
	LEGACY_PRIVATE_TEXT_PREFIX,
	PRIVATE_TEXT_PREFIX,
	toPrivateMarker,
} from "@carlnotes/server/privateText"
import { getTableName, type SQL, sql } from "drizzle-orm"
import type { PgColumn } from "drizzle-orm/pg-core"
import { type DbHandle, db } from "./index"
import {
	chatAttachments,
	chatProposals,
	chatRoomAttachments,
	chatRoomMessages,
	chatRoomSummaries,
	chatTurns,
	linkPreviews,
} from "./schema/chat"
import { toCiphertextCheckSql, toJsonCiphertextCheckSql } from "./schema/columns"
import {
	githubRepositoryGrants,
	inspectionConnectionEvents,
	inspectionConnections,
	inspectionFieldNoteFeedback,
	inspectionFieldNotes,
	inspectionFindingEvents,
	inspectionFindingRatings,
	inspectionFindings,
	inspectionRepositories,
	inspections,
	repositoryTakeawayFeedback,
	repositoryTakeaways,
} from "./schema/inspections"
import {
	findingPersonalAnnotations,
	personalSourceEntries,
	personalSourcesEmailChoices,
	personalSourcesEmailReplies,
	personalSourcesLegacyOutputs,
	topicPersonalSourceContexts,
} from "./schema/personalSources"
import { podcastEpisodeChapters, podcastEpisodes, topicVideos } from "./schema/podcast"
import { attachments } from "./schema/topics"

// include late plaintext writes from replicas still serving during deployment
const TRANSITIONAL_ENCRYPTED_TEXT_COLUMNS: PgColumn[] = [
	chatRoomSummaries.summary,
	attachments.context,
	chatAttachments.context,
	chatAttachments.rawText,
	chatRoomAttachments.context,
]

// how many values one read finds and one statement writes
const REWRITE_BATCH_SIZE = 100

// the length checks that an encrypted value outgrows, which the migration that adds the ciphertext checks drops
const OUTGROWN_LENGTH_CHECK_NAMES = [
	"inspection_findings_title_length",
	"inspection_field_notes_text_length",
	"inspection_field_note_feedback_note_length",
]

// a check constraint as the database defines it
type CheckDefinition = { tableName: string; checkName: string; checkSql: string }

/**
 * Lists mapped encrypted columns, including the columns that still accept legacy reads.
 */
export const ENCRYPTED_TYPE_COLUMNS: PgColumn[] = [
	...TRANSITIONAL_ENCRYPTED_TEXT_COLUMNS,
	// an inspection's commit subject and its findings' text
	inspectionConnections.credential,
	inspectionConnections.inventory,
	inspectionConnections.selectedModel,
	inspectionConnectionEvents.modelId,
	inspections.providerModelId,
	githubRepositoryGrants.fullName,
	repositoryTakeaways.evidence,
	repositoryTakeawayFeedback.note,
	inspections.commitSubject,
	inspections.readEvidence,
	inspections.inspectionPackageChanges,
	inspectionRepositories.readBaseline,
	inspectionRepositories.privateRepository,
	inspectionRepositories.privateModulePaths,
	inspections.privateModulePaths,
	inspectionFindings.qualityEvidence,
	inspectionFindings.fixGuidance,
	inspectionFindings.evidenceDigest,
	inspectionFindings.filePath,
	inspectionFindings.symbolName,
	inspectionFindings.mechanism,
	inspectionFindings.fix,
	inspectionFindings.fixSketch,
	inspectionFindings.title,
	inspectionFindings.note,

	// the notes that readers and Carl write about the findings, and why a finding changed
	inspectionFindingRatings.note,
	inspectionFieldNotes.text,
	inspectionFieldNoteFeedback.note,
	inspectionFindingEvents.reason,

	// a podcast episode's script, visuals, and image prompt, its chapters' titles and links, and its film's image prompt
	podcastEpisodes.inspectionVisuals,
	podcastEpisodes.privateInspectionTitle,
	podcastEpisodes.privateInspectionDescription,
	podcastEpisodes.imagePrompt,
	podcastEpisodes.script,
	podcastEpisodeChapters.title,
	podcastEpisodeChapters.sourceUrl,
	topicVideos.imagePrompt,
]

/**
 * Every column that holds ciphertext: the encrypted types' columns, and the chat and Personal sources text columns that
 * their code encrypts before each write. A chat column holds plaintext where no key ring is set.
 */
export const ENCRYPTED_COLUMNS: PgColumn[] = [
	...ENCRYPTED_TYPE_COLUMNS,

	// a chat turn's question, answer, and tool calls, a Topic edit preview, a team chat room's
	// messages, and a link preview's title and description
	chatTurns.question,
	chatTurns.answer,
	chatTurns.toolCalls,
	chatProposals.topicEdit,
	chatRoomMessages.content,
	chatRoomMessages.chatMentionExcerpt,
	linkPreviews.title,
	linkPreviews.description,

	// the Personal sources entries, contexts, annotations, legacy outputs, and email choices and replies
	topicPersonalSourceContexts.encryptedContext,
	personalSourceEntries.encryptedPayload,
	findingPersonalAnnotations.encryptedText,
	personalSourcesLegacyOutputs.encryptedText,
	personalSourcesEmailChoices.encryptedTopics,
	personalSourcesEmailReplies.encryptedPayload,
]

/**
 * Encrypts every plaintext value of the encrypted columns, in batches, and returns how many it encrypted. A value that
 * is already encrypted is left as it is, and a column whose table does not exist yet holds nothing to encrypt. Runs
 * before the migrations that add the columns' ciphertext checks. A length check that an encrypted value outgrows is
 * dropped while the step runs, and added back without validating the rows it holds, so the migration that drops it
 * still finds it.
 */
export async function encryptPlaintextColumns(): Promise<number> {
	// A failure must roll back both the rewritten values and the constraints that apply to them.
	return db.transaction(async (handle) => {
		const outgrownChecks = await dropOutgrownLengthChecks(handle)
		let encryptedCount = 0
		for (const column of ENCRYPTED_TYPE_COLUMNS) {
			encryptedCount += await encryptPlaintextColumn(column, handle)
		}

		// The pending schema migration removes these checks by name.
		for (const { tableName, checkName, checkSql } of outgrownChecks) {
			await handle.execute(
				sql`alter table ${sql.identifier(tableName)} add constraint ${sql.identifier(checkName)} ${sql.raw(checkSql)} not valid`,
			)
		}
		return encryptedCount
	})
}

// the outgrown length checks that the database still holds, each read and then dropped
async function dropOutgrownLengthChecks(handle: DbHandle): Promise<CheckDefinition[]> {
	// read each check's table and definition, without the not valid that an earlier run added
	const checkNamesSql = sql.join(
		OUTGROWN_LENGTH_CHECK_NAMES.map((checkName) => sql`${checkName}`),
		sql`, `,
	)
	const { rows: checkRows } = await handle.execute<CheckDefinition>(
		sql`select conrelid::regclass::text as "tableName", conname as "checkName", pg_get_constraintdef(oid) as "checkSql"
			from pg_constraint where contype = 'c' and connamespace = current_schema()::regnamespace
			and conname in (${checkNamesSql})`,
	)
	const outgrownChecks = checkRows.map((checkRow) => ({
		...checkRow,
		checkSql: checkRow.checkSql.replace(/ NOT VALID$/, ""),
	}))

	// drop each check
	for (const { tableName, checkName } of outgrownChecks) {
		await handle.execute(sql`alter table ${sql.identifier(tableName)} drop constraint ${sql.identifier(checkName)}`)
	}
	return outgrownChecks
}

// one column's plaintext values encrypted, a batch at a time, until no plaintext value is left. a json column holds its
// ciphertext as a json string, which its own check reads, and its plaintext value is parsed first so the column
// encrypts the value and not its json text
function encryptPlaintextColumn(column: PgColumn, handle: DbHandle): Promise<number> {
	const isJsonColumn = column.getSQLType() === "jsonb"
	const ciphertextSql = isJsonColumn ? toJsonCiphertextCheckSql(column) : toCiphertextCheckSql(column)
	return rewriteColumnValues({
		handle,
		column,
		filterSql: sql`not (${ciphertextSql})`,
		toStoredValue: (storedText) => column.mapToDriverValue(isJsonColumn ? JSON.parse(storedText) : storedText),
	})
}

/**
 * Encrypts again under the ring's first key every value of the encrypted columns that another key or the enc1 format
 * encrypted, in batches, and returns how many it rewrote. Includes late plaintext writes on the converting columns. Throws an error on a
 * value that the ring cannot decrypt, so no key that a row still needs leaves the ring.
 */
export async function rotateEncryptedColumns(): Promise<number> {
	let rotatedCount = 0
	for (const column of ENCRYPTED_COLUMNS) {
		// a late plaintext write has no key id to rotate
		if (TRANSITIONAL_ENCRYPTED_TEXT_COLUMNS.includes(column)) {
			rotatedCount += await db.transaction((handle) => encryptPlaintextColumn(column, handle))
		}
		rotatedCount += await rotateEncryptedColumn(column)
	}
	return rotatedCount
}

// one column's values under another key encrypted again, a batch at a time. a json column holds its ciphertext as a
// json string, and writes the new ciphertext as one too
function rotateEncryptedColumn(column: PgColumn): Promise<number> {
	// the value's marker text, which names its key, and the marker of the ring's first key
	const isJsonColumn = column.getSQLType() === "jsonb"
	const markerTextSql = isJsonColumn ? sql`(${column} #>> '{}')` : sql`${column}`
	const currentMarker = toPrivateMarker(requireCurrentEncryptionKey().id)

	// an enc1 value, or an enc2 value under any key but the first
	const filterSql = sql`(left(${markerTextSql}, ${LEGACY_PRIVATE_TEXT_PREFIX.length}) = ${LEGACY_PRIVATE_TEXT_PREFIX}
		or (left(${markerTextSql}, ${PRIVATE_TEXT_PREFIX.length}) = ${PRIVATE_TEXT_PREFIX}
		and left(${markerTextSql}, ${currentMarker.length}) <> ${currentMarker}))`
	return rewriteColumnValues({
		column,
		filterSql,
		toStoredValue: (storedText) => {
			// decrypt under the old key, or stop the rotation if the ring no longer holds it
			const plainText = decryptPrivateText(isJsonColumn ? JSON.parse(storedText) : storedText)
			if (plainText === null) {
				throw new Error(`a value of ${getTableName(column.table)}.${column.name} cannot be decrypted with this ring`)
			}
			const rotatedText = encryptPrivateText(plainText)
			return isJsonColumn ? JSON.stringify(rotatedText) : rotatedText
		},
	})
}

// a column, the filter of the values to rewrite, and the stored value that each one's stored text is rewritten to
type RewriteColumnOptions = {
	handle?: DbHandle
	column: PgColumn
	filterSql: SQL
	toStoredValue: (storedText: string) => unknown
}

// one column's values that the filter finds, rewritten a batch at a time until it finds none, and how many were
// rewritten. a column whose table does not exist yet holds nothing to rewrite
async function rewriteColumnValues({
	handle = db,
	column,
	filterSql,
	toStoredValue,
}: RewriteColumnOptions): Promise<number> {
	// a database that has not created the column yet holds none of its values
	const tableName = getTableName(column.table)
	const { rows: columnRows } = await handle.execute(
		sql`select 1 from information_schema.columns where table_schema = current_schema() and table_name = ${tableName} and column_name = ${column.name}`,
	)
	if (columnRows.length === 0) {
		return 0
	}

	// verify prefixed values before the migration skips them, including values under the current key
	if (TRANSITIONAL_ENCRYPTED_TEXT_COLUMNS.includes(column) && handle !== db) {
		await verifyMarkedValues(handle, column)
	}

	let rewrittenCount = 0
	for (;;) {
		// read a batch of values as their stored text, with each row's physical id, until none is left
		const readRows = await handle
			.select({ rowId: sql<string>`ctid::text`, storedText: sql<string>`${column}::text` })
			.from(column.table)
			.where(sql`${column} is not null and ${filterSql}`)
			.limit(REWRITE_BATCH_SIZE)
		if (readRows.length === 0) {
			return rewrittenCount
		}

		// write the batch back in one statement, to each row that still holds the value that was read
		const batchValuesSql = sql.join(
			readRows.map(({ rowId, storedText }) => sql`(${rowId}::tid, ${storedText}, ${toStoredValue(storedText)})`),
			sql`, `,
		)
		const { rows: updatedRows } = await handle
			.execute(sql`update ${sql.identifier(tableName)}
			set ${sql.identifier(column.name)} = batch.stored_value::${sql.raw(column.getSQLType())}
			from (values ${batchValuesSql}) as batch(row_id, read_text, stored_value)
			where ${sql.identifier(tableName)}.ctid = batch.row_id and ${column}::text = batch.read_text returning 1`)
			.catch(() => {
				// driver errors can include the plaintext comparison parameters
				throw new Error(`failed to rewrite ${tableName}.${column.name}`)
			})

		// stop on a batch that wrote nothing, so the step never reads the same values forever
		if (updatedRows.length === 0) {
			throw new Error(`no value of ${tableName}.${column.name} could be rewritten`)
		}
		rewrittenCount += updatedRows.length
	}
}

// a prefix alone cannot tell pasted text from a broken frame. stop before overwriting either
async function verifyMarkedValues(handle: DbHandle, column: PgColumn): Promise<void> {
	// stream through this transaction's snapshot in bounded batches
	await handle.execute(
		sql`declare encrypted_values no scroll cursor for select ${column} as value from ${column.table} where ${toCiphertextCheckSql(column)}`,
	)
	for (;;) {
		const { rows: ciphertextRows } = await handle.execute<{ value: string }>(
			sql`fetch forward ${sql.raw(String(REWRITE_BATCH_SIZE))} from encrypted_values`,
		)
		if (ciphertextRows.some(({ value: markedText }) => decryptPrivateText(markedText) === null)) {
			throw new Error(`cannot verify marked values in ${getTableName(column.table)}.${column.name}`)
		}
		// a short fetch completes this cursor
		if (ciphertextRows.length < REWRITE_BATCH_SIZE) {
			break
		}
	}
	await handle.execute(sql`close encrypted_values`)
}
