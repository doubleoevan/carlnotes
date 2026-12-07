// encrypts again under the ring's first key every encrypted column value and every inspection object that another key
// encrypted, or that was stored before inspection objects were encrypted, so a retired key can leave the ring. a run is
// safe to stop and start again, and a second run rewrites nothing
import { rotateEncryptedColumns } from "@carlnotes/db/encryptedColumns"
import { rotateInspectionObjects } from "@carlnotes/db/encryptedObjects"

// the columns first, then the snapshots and checkpoints
const rotatedValueCount = await rotateEncryptedColumns()
console.log(`${rotatedValueCount} values encrypted again`)
const { rotatedCount, skippedCount } = await rotateInspectionObjects()
console.log(`${rotatedCount} inspection objects encrypted again`)

// a running Inspection's checkpoints wait for a later run
if (skippedCount > 0) {
	console.log(
		`${skippedCount} objects skipped because they were busy, missing, or changed. Run rotation again after inspections finish.`,
	)
}
process.exit(0)
