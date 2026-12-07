// the objects that hold ciphertext, an Inspection's snapshots and checkpoints, and the rotation that encrypts again each
// one that another key encrypted or that was stored before they were encrypted
import { requireCurrentEncryptionKey } from "@carlnotes/server/encryptionKeys"
import { decryptPrivateBytes, encryptPrivateBytes, readPrivateBytesKeyId } from "@carlnotes/server/privateBytes"
import { eq } from "drizzle-orm"
import { db } from "./index"
import {
	INSPECTION_CHECKPOINTS_KEY_PREFIX,
	INSPECTION_SNAPSHOTS_KEY_PREFIX,
	toInspectionCheckpointKeyPrefix,
} from "./inspectionObjectKeys"
import { inspections } from "./schema/inspections"
import { listStoredObjectKeys, openStoredObject, replaceStoredObject } from "./store"

// how many objects the rotation wrote again, and how many checkpoints it left because their Inspection is running
export type ObjectRotation = { rotatedCount: number; skippedCount: number }

/**
 * Encrypts again under the ring's first key every inspection snapshot and checkpoint that another key encrypted or that
 * was stored before they were encrypted. A checkpoint of a Topic whose Inspection is running is skipped, because each
 * step writes it again and a rewrite could put back an older one. A later run rotates it.
 */
export async function rotateInspectionObjects(): Promise<ObjectRotation> {
	// every snapshot and checkpoint
	const objectKeys = [
		...(await listStoredObjectKeys(INSPECTION_SNAPSHOTS_KEY_PREFIX)),
		...(await listStoredObjectKeys(INSPECTION_CHECKPOINTS_KEY_PREFIX)),
	]

	// the checkpoint prefixes of the Topics whose Inspection is running
	const runningInspectionRows = await db
		.selectDistinct({ topicId: inspections.topicId })
		.from(inspections)
		.where(eq(inspections.status, "running"))
	const runningKeyPrefixes = runningInspectionRows.flatMap(({ topicId }) =>
		topicId ? [toInspectionCheckpointKeyPrefix(topicId)] : [],
	)

	// every object is checked against the ring's first key
	const currentKeyId = requireCurrentEncryptionKey().id
	const objectRotation = { rotatedCount: 0, skippedCount: 0 }
	for (const objectKey of objectKeys) {
		// leave a running Inspection's checkpoint for a later run
		if (runningKeyPrefixes.some((keyPrefix) => objectKey.startsWith(keyPrefix))) {
			objectRotation.skippedCount += 1
			continue
		}

		// read the object, and leave it if the ring's first key encrypted it
		const response = await openStoredObject(objectKey)
		const etag = response?.headers.get("etag")
		if (!response || !etag) {
			await response?.body?.cancel()
			objectRotation.skippedCount += 1
			continue
		}
		const storedBytes = new Uint8Array(await response.arrayBuffer())
		if (readPrivateBytesKeyId(storedBytes) === currentKeyId) {
			continue
		}

		// Another Inspection can start after the running check and write a newer checkpoint.
		const replaced = await replaceStoredObject(objectKey, encryptPrivateBytes(decryptPrivateBytes(storedBytes)), etag)
		if (replaced) {
			objectRotation.rotatedCount += 1
		} else {
			objectRotation.skippedCount += 1
		}
	}
	return objectRotation
}
