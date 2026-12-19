import { and, eq } from "drizzle-orm"
import { hasInspectionPlan } from "./authorization"
import { type DbHandle, db } from "./index"
import { loadInspectionPayer } from "./inspectionExecution"
import { inspectionRepositories, inspections } from "./schema/inspections"
import { topics } from "./schema/topics"
import { toInspectionRepositoryGrantFilter } from "./topicViewAccess"

/**
 * Returns the owner ID after checking current repository access and payer.
 */
export async function loadInspectionMediaOwnerId(
	inspectionId: string,
	handle: DbHandle = db,
	shouldVerifyPlan = false,
): Promise<string | undefined> {
	const [inspection] = await handle
		.select({
			ownerId: inspections.ownerId,
			payer: inspections.inspectionPayer,
			repositoryId: inspectionRepositories.githubRepositoryId,
			inspectionKind: inspections.inspectionKind,
		})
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
	// A pending script can outlive the plan and repository selection that funded the original read.
	if (
		shouldVerifyPlan &&
		!(await hasInspectionPlan(
			inspection.ownerId,
			"execution",
			inspection.repositoryId,
			inspection.inspectionKind,
			handle,
		))
	) {
		return
	}
	return inspection.ownerId
}
