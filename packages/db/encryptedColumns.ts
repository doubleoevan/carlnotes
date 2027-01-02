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
	inspectionFieldNoteFeedback,
	inspectionFieldNotes,
	repositoryTakeawayFeedback,
	repositoryTakeaways,
} from "./schema/inspectionFieldNotes"
import { inspectionFileNotes } from "./schema/inspectionFileNotes"
import {
	githubRepositoryGrants,
	inspectionConnectionEvents,
	inspectionConnections,
	inspectionRepositories,
} from "./schema/inspectionRepositories"
import {
	inspectionFindingEvents,
	inspectionFindingRatings,
	inspectionFindings,
	inspectionReportedFindings,
	inspectionServerNames,
	inspectionSteps,
	inspections,
} from "./schema/inspections"
import {
	findingPersonalAnnotations,
	personalSourceEntries,
	personalSourceScores,
	personalSourcesEmailChoices,
	personalSourcesEmailReplies,
	personalSourcesLegacyOutputs,
	topicPersonalSourceContexts,
} from "./schema/personalSources"
import { podcastEpisodeChapters, podcastEpisodes, podcastSegmentDrafts, topicVideos } from "./schema/podcast"
import { topicMemoryReviews } from "./schema/topicMemories"
import { attachments } from "./schema/topics"

// authenticate every non-null value in these columns before migration or rotation
const CHAT_ROOM_SUMMARY_AND_ATTACHMENT_TEXT_COLUMNS: PgColumn[] = [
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
 * Lists every column that uses an encrypted Drizzle type.
 */
export const ENCRYPTED_TYPE_COLUMNS: PgColumn[] = [
	...CHAT_ROOM_SUMMARY_AND_ATTACHMENT_TEXT_COLUMNS,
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
	inspections.skillsUsed,
	inspections.readEvidence,
	inspections.reportGaps,
	inspectionSteps.payload,
	inspectionReportedFindings.payload,
	inspections.inspectionPackageChanges,
	inspectionFileNotes.payload,
	inspectionRepositories.readBaseline,
	inspectionRepositories.privateRepository,
	inspectionRepositories.privateModulePaths,
	inspections.privateModulePaths,
	inspectionFindings.qualityEvidence,
	inspectionFindings.privateServerPlaceholders,
	inspectionServerNames.realName,
	inspectionFindings.skillEntries,
	inspectionFindings.securityProof,
	inspectionFindings.fixGuidance,
	inspectionFindings.evidenceDigest,
	inspectionFindings.filePath,
	inspectionFindings.symbolName,
	inspectionFindings.mechanism,
	inspectionFindings.fix,
	inspectionFindings.fixSketch,
	inspectionFindings.title,
	inspectionFindings.note,

	// Encrypt reader feedback, generated field notes and reasons for finding changes.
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
	podcastSegmentDrafts.draft,
	topicMemoryReviews.progress,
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
	personalSourceScores.encryptedScore,
	personalSourcesLegacyOutputs.encryptedText,
	personalSourcesEmailChoices.encryptedTopics,
	personalSourcesEmailReplies.encryptedPayload,
]

/**
 * Authenticates the converted columns and encrypts plaintext from earlier schema migrations in batches. A value that
 * is already encrypted is left as it is, and a column whose table does not exist yet holds nothing to encrypt. Runs
 * before the migrations that add the columns' ciphertext checks. A length check that an encrypted value outgrows is
 * dropped while the step runs, and added back without validating the rows it holds, so the migration that drops it
 * still finds it.
 */
export async function encryptPlaintextColumns(): Promise<number> {
	// A failure must roll back both the rewritten values and the constraints that apply to them.
	return db.transaction(async (migrationTransaction) => {
		await verifyChatRoomSummariesAndAttachmentText(migrationTransaction)
		const outgrownLengthChecks = await dropOutgrownLengthChecks(migrationTransaction)
		// only older Inspection and podcast columns may still need plaintext conversion
		let encryptedValueCount = 0
		for (const encryptedColumn of ENCRYPTED_TYPE_COLUMNS) {
			if (CHAT_ROOM_SUMMARY_AND_ATTACHMENT_TEXT_COLUMNS.includes(encryptedColumn)) {
				continue
			}
			encryptedValueCount += await encryptPlaintextColumn(encryptedColumn, migrationTransaction)
		}

		// The pending schema migration removes these checks by name.
		for (const { tableName, checkName, checkSql } of outgrownLengthChecks) {
			await migrationTransaction.execute(
				sql`alter table ${sql.identifier(tableName)} add constraint ${sql.identifier(checkName)} ${sql.raw(checkSql)} not valid`,
			)
		}
		return encryptedValueCount
	})
}

// the outgrown length checks that the database still holds, each read and then dropped
async function dropOutgrownLengthChecks(migrationTransaction: DbHandle): Promise<CheckDefinition[]> {
	// read each check's table and definition, without the not valid that an earlier run added
	const checkNamesSql = sql.join(
		OUTGROWN_LENGTH_CHECK_NAMES.map((checkName) => sql`${checkName}`),
		sql`, `,
	)
	const { rows: lengthCheckRows } = await migrationTransaction.execute<CheckDefinition>(
		sql`select conrelid::regclass::text as "tableName", conname as "checkName", pg_get_constraintdef(oid) as "checkSql"
			from pg_constraint where contype = 'c' and connamespace = current_schema()::regnamespace
			and conname in (${checkNamesSql})`,
	)
	const outgrownLengthChecks = lengthCheckRows.map((lengthCheckRow) => ({
		...lengthCheckRow,
		checkSql: lengthCheckRow.checkSql.replace(/ NOT VALID$/, ""),
	}))

	// drop each check
	for (const { tableName, checkName } of outgrownLengthChecks) {
		await migrationTransaction.execute(
			sql`alter table ${sql.identifier(tableName)} drop constraint ${sql.identifier(checkName)}`,
		)
	}
	return outgrownLengthChecks
}

// one column's plaintext values encrypted, a batch at a time, until no plaintext value is left. a json column holds its
// ciphertext as a json string, which its own check reads, and its plaintext value is parsed first so the column
// encrypts the value and not its json text
function encryptPlaintextColumn(encryptedColumn: PgColumn, migrationTransaction: DbHandle): Promise<number> {
	const isJsonColumn = encryptedColumn.getSQLType() === "jsonb"
	const ciphertextCheckSql = isJsonColumn
		? toJsonCiphertextCheckSql(encryptedColumn)
		: toCiphertextCheckSql(encryptedColumn)
	return rewriteColumnValues({
		databaseHandle: migrationTransaction,
		encryptedColumn,
		rewriteConditionSql: sql`not (${ciphertextCheckSql})`,
		toStoredValue: (storedText) => encryptedColumn.mapToDriverValue(isJsonColumn ? JSON.parse(storedText) : storedText),
	})
}

/**
 * Encrypts again under the ring's first key every value of the encrypted columns that another key or the enc1 format
 * encrypted. Stops if a chat room summary or attachment value fails authentication, even under the current key.
 */
export async function rotateEncryptedColumns(): Promise<number> {
	// check every protected value before the old-key filter can skip it
	await db.transaction(verifyChatRoomSummariesAndAttachmentText)
	let rotatedValueCount = 0
	for (const encryptedColumn of ENCRYPTED_COLUMNS) {
		rotatedValueCount += await rotateEncryptedColumn(encryptedColumn)
	}
	return rotatedValueCount
}

// one column's values under another key encrypted again, a batch at a time. a json column holds its ciphertext as a
// json string, and writes the new ciphertext as one too
function rotateEncryptedColumn(encryptedColumn: PgColumn): Promise<number> {
	// the value's marker text, which names its key, and the marker of the ring's first key
	const isJsonColumn = encryptedColumn.getSQLType() === "jsonb"
	const storedCiphertextSql = isJsonColumn ? sql`(${encryptedColumn} #>> '{}')` : sql`${encryptedColumn}`
	const currentKeyMarker = toPrivateMarker(requireCurrentEncryptionKey().id)

	// an enc1 value, or an enc2 value under any key but the first
	const rewriteConditionSql = sql`(left(${storedCiphertextSql}, ${LEGACY_PRIVATE_TEXT_PREFIX.length}) = ${LEGACY_PRIVATE_TEXT_PREFIX}
		or (left(${storedCiphertextSql}, ${PRIVATE_TEXT_PREFIX.length}) = ${PRIVATE_TEXT_PREFIX}
		and left(${storedCiphertextSql}, ${currentKeyMarker.length}) <> ${currentKeyMarker}))`
	return rewriteColumnValues({
		encryptedColumn,
		rewriteConditionSql,
		toStoredValue: (storedText) => {
			// decrypt under the old key, or stop the rotation if the ring no longer holds it
			const decryptedColumnText = decryptPrivateText(isJsonColumn ? JSON.parse(storedText) : storedText)
			if (decryptedColumnText === null) {
				throw new Error(
					`a value of ${getTableName(encryptedColumn.table)}.${encryptedColumn.name} cannot be decrypted with this ring`,
				)
			}
			const rotatedCiphertext = encryptPrivateText(decryptedColumnText)
			return isJsonColumn ? JSON.stringify(rotatedCiphertext) : rotatedCiphertext
		},
	})
}

// a column, the filter of the values to rewrite, and the stored value that each one's stored text is rewritten to
type RewriteColumnOptions = {
	databaseHandle?: DbHandle
	encryptedColumn: PgColumn
	rewriteConditionSql: SQL
	toStoredValue: (storedText: string) => unknown
}

// one column's values that the filter finds, rewritten a batch at a time until it finds none, and how many were
// rewritten. a column whose table does not exist yet holds nothing to rewrite
async function rewriteColumnValues({
	databaseHandle = db,
	encryptedColumn,
	rewriteConditionSql,
	toStoredValue,
}: RewriteColumnOptions): Promise<number> {
	// a database that has not created the column yet holds none of its values
	const tableName = getTableName(encryptedColumn.table)
	if (!(await hasStoredColumn(databaseHandle, encryptedColumn))) {
		return 0
	}

	let rewrittenValueCount = 0
	for (;;) {
		// read a batch of values as their stored text, with each row's physical id, until none is left
		const rowsToRewrite = await databaseHandle
			.select({ rowId: sql<string>`ctid::text`, storedText: sql<string>`${encryptedColumn}::text` })
			.from(encryptedColumn.table)
			.where(sql`${encryptedColumn} is not null and ${rewriteConditionSql}`)
			.limit(REWRITE_BATCH_SIZE)
		if (rowsToRewrite.length === 0) {
			return rewrittenValueCount
		}

		// write the batch back in one statement, to each row that still holds the value that was read
		const batchValuesSql = sql.join(
			rowsToRewrite.map(({ rowId, storedText }) => sql`(${rowId}::tid, ${storedText}, ${toStoredValue(storedText)})`),
			sql`, `,
		)
		const { rows: rewrittenRows } = await databaseHandle
			.execute(sql`update ${sql.identifier(tableName)}
			set ${sql.identifier(encryptedColumn.name)} = batch.stored_value::${sql.raw(encryptedColumn.getSQLType())}
			from (values ${batchValuesSql}) as batch(row_id, read_text, stored_value)
			where ${sql.identifier(tableName)}.ctid = batch.row_id and ${encryptedColumn}::text = batch.read_text returning 1`)
			.catch(() => {
				// driver errors can include the plaintext comparison parameters
				throw new Error(`failed to rewrite ${tableName}.${encryptedColumn.name}`)
			})

		// stop on a batch that wrote nothing, so the step never reads the same values forever
		if (rewrittenRows.length === 0) {
			throw new Error(`no value of ${tableName}.${encryptedColumn.name} could be rewritten`)
		}
		rewrittenValueCount += rewrittenRows.length
	}
}

// allow a fresh database to replay the migrations that create these tables
async function hasStoredColumn(databaseHandle: DbHandle, encryptedColumn: PgColumn): Promise<boolean> {
	const tableName = getTableName(encryptedColumn.table)
	const { rows: matchingCatalogColumns } = await databaseHandle.execute(
		sql`select 1 from information_schema.columns where table_schema = current_schema() and table_name = ${tableName} and column_name = ${encryptedColumn.name}`,
	)
	return matchingCatalogColumns.length > 0
}

// reject plaintext and damaged frames before rewriting any column
async function verifyChatRoomSummariesAndAttachmentText(verificationTransaction: DbHandle): Promise<void> {
	for (const encryptedColumn of CHAT_ROOM_SUMMARY_AND_ATTACHMENT_TEXT_COLUMNS) {
		if (await hasStoredColumn(verificationTransaction, encryptedColumn)) {
			await verifyEncryptedTextColumn(verificationTransaction, encryptedColumn)
		}
	}
}

async function verifyEncryptedTextColumn(verificationTransaction: DbHandle, encryptedColumn: PgColumn): Promise<void> {
	// stream through this transaction's snapshot in bounded batches
	await verificationTransaction.execute(
		sql`declare encrypted_values no scroll cursor for select ${encryptedColumn} as value from ${encryptedColumn.table} where ${encryptedColumn} is not null`,
	)
	for (;;) {
		const { rows: ciphertextRows } = await verificationTransaction.execute<{ value: string }>(
			sql`fetch forward ${sql.raw(String(REWRITE_BATCH_SIZE))} from encrypted_values`,
		)
		if (ciphertextRows.some(({ value: storedText }) => decryptPrivateText(storedText) === null)) {
			throw new Error(
				`cannot authenticate stored text in ${getTableName(encryptedColumn.table)}.${encryptedColumn.name}`,
			)
		}
		// a short fetch completes this cursor
		if (ciphertextRows.length < REWRITE_BATCH_SIZE) {
			break
		}
	}
	await verificationTransaction.execute(sql`close encrypted_values`)
}
