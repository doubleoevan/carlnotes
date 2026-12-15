// authenticate chat room summaries and attachment text, then rotate protected stores before retiring a key

import { connectionPool } from "@carlnotes/db"
import { rotateEncryptedColumns } from "@carlnotes/db/encryptedColumns"
import { rotateInspectionObjects, rotateTopicFiles } from "@carlnotes/db/encryptedObjects"
import { clearOrphanedInspectionContent } from "@carlnotes/db/inspectionRetention"

try {
	// clear detached evidence before attempting to decrypt it
	console.log(`${await clearOrphanedInspectionContent()} orphaned Inspections cleared`)
	console.log(`${await rotateEncryptedColumns()} values encrypted again`)
	const inspectionObjectCounts = await rotateInspectionObjects()
	console.log("Inspection objects", inspectionObjectCounts)

	// count conflicts and missing files so an incomplete pass cannot authorize key retirement
	let skippedObjectCount = inspectionObjectCounts.skippedCount
	for (const kind of ["attachments", "captions"] as const) {
		const topicFileCounts = await rotateTopicFiles(kind)
		console.log(kind, topicFileCounts)
		skippedObjectCount += topicFileCounts.skippedCount
	}
	// a skipped file may still require an older key
	if (skippedObjectCount) {
		console.warn(`${skippedObjectCount} objects busy, missing or changed. Repeat rotation.`)
		process.exitCode = 1
	}
} catch {
	// a provider or driver error can include private data
	console.error("Encryption rotation failed. Keep all keys and retry after investigating the failed store.")
	process.exitCode = 1
} finally {
	await connectionPool.end()
}
