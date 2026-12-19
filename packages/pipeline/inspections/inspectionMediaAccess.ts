import { type DbHandle, db } from "@carlnotes/db"
import { loadInspectionPayer } from "@carlnotes/db/inspectionExecution"
import { inspectionRepositories, inspections } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { toInspectionRepositoryGrantFilter } from "@carlnotes/db/topicViewAccess"
import { and, eq } from "drizzle-orm"

/**
 * Returns the owner ID after checking current repository access and payer.
 */
export async function loadInspectionMediaOwnerId(
	inspectionId: string,
	handle: DbHandle = db,
): Promise<string | undefined> {
	const [inspection] = await handle
		.select({ ownerId: inspections.ownerId, payer: inspections.inspectionPayer })
		.from(inspections)
		.innerJoin(topics, and(eq(topics.id, inspections.topicId), eq(topics.ownerId, inspections.ownerId)))
		.innerJoin(
			inspectionRepositories,
			and(eq(inspectionRepositories.topicId, topics.id), eq(inspectionRepositories.ownerId, inspections.ownerId)),
		)
		.where(and(eq(inspections.id, inspectionId), toInspectionRepositoryGrantFilter()))
	// A change of payer invalidates the original admission.
	if (!inspection?.ownerId || (await loadInspectionPayer(inspection.ownerId, handle)) !== inspection.payer) {
		return
	}
	return inspection.ownerId
}
