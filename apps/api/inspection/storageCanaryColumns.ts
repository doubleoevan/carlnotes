// exercise the database checks directly so the encrypted column types cannot hide a missing constraint
import { db } from "@carlnotes/db"
import { chatAttachments, chatRoomAttachments, chatRoomSummaries } from "@carlnotes/db/schema/chat"
import { attachments } from "@carlnotes/db/schema/topics"
import { getTableName, type SQL, sql } from "drizzle-orm"
import { assertStorageCheck } from "./storageCanary"

/**
 * Verifies the five ciphertext checks and the absence of plaintext defaults on populated tables.
 */
export async function verifyCiphertextColumnChecks(): Promise<void> {
	// send both empty and nonempty text straight to Postgres
	for (const protectedColumn of [
		chatRoomSummaries.summary,
		attachments.context,
		chatAttachments.context,
		chatAttachments.rawText,
		chatRoomAttachments.context,
	]) {
		const protectedColumnName = `${getTableName(protectedColumn.table)}.${protectedColumn.name}`
		const columnUpdateSql = sql`update ${protectedColumn.table} set ${sql.identifier(protectedColumn.name)}`
		for (const rejectedPlaintext of ["", "unconverted"]) {
			await requireRejectedColumnWrite(sql`${columnUpdateSql} = ${rejectedPlaintext}`, "23514", protectedColumnName)
		}
		// a missing required context must violate NOT NULL
		if (protectedColumn.name === "context") {
			await requireRejectedColumnWrite(sql`${columnUpdateSql} = default`, "23502", protectedColumnName)
		}
	}

	// roll back a valid encrypted empty value and nullable raw text to preserve the access fixtures
	const chatAttachmentRollback = new Error("restore chat attachment fixtures")
	let hasPreservedEmptyContextAndNullRawText = false
	try {
		await db.transaction(async (attachmentTransaction) => {
			const [updatedChatAttachment] = await attachmentTransaction
				.update(chatAttachments)
				.set({ context: "", rawText: null })
				.returning({ context: chatAttachments.context, rawText: chatAttachments.rawText })
			// check the mapped result after rollback so a mismatch keeps its own failure location
			hasPreservedEmptyContextAndNullRawText =
				updatedChatAttachment?.context === "" && updatedChatAttachment.rawText === null
			throw chatAttachmentRollback
		})
	} catch (rollbackError) {
		// a database error can contain sensitive parameters
		assertStorageCheck(rollbackError === chatAttachmentRollback, "chat attachment update or rollback")
	}
	assertStorageCheck(hasPreservedEmptyContextAndNullRawText, "empty context and null raw text")
}

// inspect SQLSTATE alone. a driver error may contain private parameters
async function requireRejectedColumnWrite(
	columnUpdateSql: SQL,
	expectedSqlState: string,
	protectedColumnName: string,
): Promise<void> {
	try {
		await db.execute(columnUpdateSql)
	} catch (columnWriteError) {
		// Drizzle can wrap the driver's SQLSTATE in the cause
		const databaseError =
			columnWriteError instanceof Error && columnWriteError.cause ? columnWriteError.cause : columnWriteError
		assertStorageCheck((databaseError as { code?: string } | null)?.code === expectedSqlState, protectedColumnName)
		return
	}
	throw new Error(`Expected the database to reject a write to ${protectedColumnName}`)
}
