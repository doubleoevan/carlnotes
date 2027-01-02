import { and, eq } from "drizzle-orm"
import { type DbHandle, db } from "./index"
import { loadInspectionPayer } from "./inspectionBillingPin"
import { isInspectionCoveredByPlans } from "./inspectionPlan"
import { inspectionRepositories } from "./schema/inspectionRepositories"
import { inspections } from "./schema/inspections"
import { topics } from "./schema/topics"
import { toInspectionStartedAfterTakeoverFilter } from "./topicTransfers"
import { toInspectionRepositoryGrantFilter } from "./topicViewAccess"

/**
 * Returns the user who pays for an Inspection's podcast episode and film. Returns nothing if the Topic changed its
 * owner or its payer after the Inspection's start, or lost its access to the repository.
 */
export async function loadInspectionMediaBilledUserId(
	inspectionId: string,
	handle: DbHandle = db,
	shouldVerifyPlan = false,
): Promise<string | undefined> {
	const [inspection] = await handle
		.select({
			billedUserId: inspections.billedUserId,
			topicOwnerId: topics.ownerId,
			payer: inspections.inspectionPayer,
			githubRepositoryId: inspectionRepositories.githubRepositoryId,
			inspectionKind: inspections.inspectionKind,
			pinnedModelId: inspections.providerModelId,
		})
		.from(inspections)
		.innerJoin(topics, eq(topics.id, inspections.topicId))
		.innerJoin(
			inspectionRepositories,
			and(eq(inspectionRepositories.topicId, topics.id), eq(inspectionRepositories.ownerId, topics.ownerId)),
		)
		.where(
			and(
				eq(inspections.id, inspectionId),
				toInspectionStartedAfterTakeoverFilter(),
				toInspectionRepositoryGrantFilter(),
			),
		)
	// A change of payer invalidates the original admission.
	if (!inspection?.billedUserId || (await loadInspectionPayer(inspection.topicOwnerId, handle)) !== inspection.payer) {
		return
	}
	// A pending script can outlive the plans and repository selection that funded the original read.
	const { billedUserId, topicOwnerId, githubRepositoryId, inspectionKind, pinnedModelId } = inspection
	if (
		shouldVerifyPlan &&
		!(await isInspectionCoveredByPlans({
			billedUserId,
			topicOwnerId,
			githubRepositoryId,
			inspectionKind,
			pinnedModelId,
			handle,
		}))
	) {
		return
	}
	return billedUserId
}
