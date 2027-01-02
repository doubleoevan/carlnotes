import { and, eq } from "drizzle-orm"
import { type DbHandle, db } from "./index"
import { loadInspectionPayer } from "./inspectionBillingPin"
import { hasInspectionPlan } from "./inspectionPlan"
import { inspectionRepositories, inspections } from "./schema/inspections"
import { topics } from "./schema/topics"
import { toInspectionRepositoryGrantFilter } from "./topicViewAccess"

/**
 * Returns the owner ID after checking current repository access and payer.
 */
export async function loadInspectionMediaBilledUserId(
	inspectionId: string,
	handle: DbHandle = db,
	shouldVerifyPlan = false,
): Promise<string | undefined> {
	const [inspection] = await handle
		.select({
			billedUserId: inspections.billedUserId,
			payer: inspections.inspectionPayer,
			repositoryId: inspectionRepositories.githubRepositoryId,
			inspectionKind: inspections.inspectionKind,
			pinnedModelId: inspections.providerModelId,
		})
		.from(inspections)
		.innerJoin(topics, and(eq(topics.id, inspections.topicId), eq(topics.ownerId, inspections.billedUserId)))
		.innerJoin(
			inspectionRepositories,
			and(eq(inspectionRepositories.topicId, topics.id), eq(inspectionRepositories.ownerId, inspections.billedUserId)),
		)
		.where(and(eq(inspections.id, inspectionId), toInspectionRepositoryGrantFilter()))
	// A change of payer invalidates the original admission.
	if (!inspection?.billedUserId || (await loadInspectionPayer(inspection.billedUserId, handle)) !== inspection.payer) {
		return
	}
	// A pending script can outlive the plan and repository selection that funded the original read.
	if (
		shouldVerifyPlan &&
		!(await hasInspectionPlan(inspection.billedUserId, "execution", inspection.repositoryId, {
			inspectionKind: inspection.inspectionKind,
			pinnedModelId: inspection.pinnedModelId,
			handle,
		}))
	) {
		return
	}
	return inspection.billedUserId
}
