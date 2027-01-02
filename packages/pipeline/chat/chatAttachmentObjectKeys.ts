// Queue the objects before a user or Topic deletion cascades to the attachment rows.
import { type DbTransaction, db } from "@carlnotes/db"
import { chatAttachments } from "@carlnotes/db/schema/chat"
import { pendingObjectDeletions } from "@carlnotes/db/schema/storage"
import { deleteStoredObjects, PENDING_OBJECT_DELETION_BATCH_SIZE } from "@carlnotes/db/store"
import { and, eq, gt, sql } from "drizzle-orm"

/** Keep the keys in the durable queue and return only their batch ID to the caller. */
export async function queueChatAttachmentDeletions(
	scope: { userId: string } | { topicId: string },
	transaction: DbTransaction,
): Promise<string | null> {
	// Include uploads already waiting for deletion in this batch too.
	const batchId = crypto.randomUUID()
	const subject =
		"userId" in scope ? eq(chatAttachments.userId, scope.userId) : eq(chatAttachments.topicId, scope.topicId)
	// Transfer ownership of any existing retry to this batch.
	const result = await transaction.execute(sql`insert into ${pendingObjectDeletions} (object_key,deletion_batch_id)
		select distinct ${chatAttachments.objectKey},${batchId}::text from ${chatAttachments}
		where ${subject} and ${chatAttachments.objectKey} is not null
		order by ${chatAttachments.objectKey}
		on conflict (object_key) do update set deletion_batch_id=excluded.deletion_batch_id, next_try_at=now()`)
	return result.rowCount ? batchId : null
}

/** Try each key once after commit. The sweep retries failures and unfinished pages. */
export async function deleteQueuedChatAttachments(batchId: string | null): Promise<void> {
	if (!batchId) {
		return
	}

	// Seek past any failed keys whose next attempt belongs to the sweep.
	const { objectKey, deletionBatchId } = pendingObjectDeletions
	let after: string | undefined
	while (true) {
		// Read just this batch in primary key order.
		const rows: { objectKey: string }[] = await db
			.select({ objectKey })
			.from(pendingObjectDeletions)
			.where(and(eq(deletionBatchId, batchId), after === undefined ? undefined : gt(objectKey, after)))
			.orderBy(objectKey)
			.limit(PENDING_OBJECT_DELETION_BATCH_SIZE)
		// Clear successful deletions with the storage client's existing failure handling.
		if (!rows.length) {
			return
		}
		await deleteStoredObjects(rows.map((row) => row.objectKey))
		// Advance only if another page might be waiting.
		if (rows.length < PENDING_OBJECT_DELETION_BATCH_SIZE) {
			return
		}
		after = rows.at(-1)?.objectKey
	}
}
