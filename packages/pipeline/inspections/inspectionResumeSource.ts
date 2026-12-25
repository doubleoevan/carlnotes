import { db } from "@carlnotes/db"
import {
	type InspectionWithoutReadEvidence,
	inspectionColumnsWithoutReadEvidence,
	pinnedModulePaths,
} from "@carlnotes/db/inspectionMetadata"
import { inspections } from "@carlnotes/db/schema/inspections"
import { and, desc, eq, lt } from "drizzle-orm"
import type { StoredCheckpointOptions } from "./inspectionCheckpoint"
import { INSPECTION_SCOPE_VERSION, inspectionPolicyKey } from "./inspectionScopes"

/**
 * Finds the previous Inspection that a retry can resume from, including a failed read that recorded no policy key.
 */
export async function findInspectionResumeSource(
	checkpointOptions: StoredCheckpointOptions,
): Promise<InspectionWithoutReadEvidence | null> {
	const {
		topicId,
		commitSha,
		inspectionKind,
		modulePaths,
		charge: { inspectionId, ownerId },
	} = checkpointOptions
	if (!inspectionKind) {
		return null
	}
	// Check the current selection before looking for a predecessor.
	const [currentInspection] = await db
		.select(inspectionColumnsWithoutReadEvidence)
		.from(inspections)
		.where(eq(inspections.id, inspectionId))
	// Match every immutable input.
	if (currentInspection?.trigger !== "manual" || currentInspection.readMode !== "full") {
		return null
	}
	// Limit reuse to the same Topic and commit.
	if (
		currentInspection.topicId !== topicId ||
		currentInspection.ownerId !== ownerId ||
		currentInspection.commitSha !== commitSha ||
		currentInspection.inspectionKind !== inspectionKind ||
		currentInspection.status !== "running"
	) {
		// Reject callers outside the authorized selection.
		return null
	}

	// Respect an intervening completion, Budget limit or explicit Stop.
	const [priorSelection] = await db
		.select({ inspection: inspectionColumnsWithoutReadEvidence, paths: pinnedModulePaths })
		.from(inspections)
		.where(
			and(
				eq(inspections.topicId, topicId),
				eq(inspections.ownerId, ownerId),
				eq(inspections.inspectionKind, inspectionKind),
				lt(inspections.startedAt, currentInspection.startedAt),
			),
		)
		.orderBy(desc(inspections.startedAt))
		.limit(1)
	// Check how the last eligible attempt ended.
	const previousInspection = priorSelection?.inspection
	if (
		!previousInspection ||
		previousInspection.commitSha !== commitSha ||
		previousInspection.isPassStoppedAtBudget ||
		previousInspection.stopRequestedAt ||
		// Check model compatibility even on a matching commit.
		!isCompatibleRead(previousInspection, currentInspection) ||
		previousInspection.failureReason === "stopped" ||
		previousInspection.reportGaps?.some((reportGap) => reportGap.reason === "stopped" || reportGap.reason === "budget")
	) {
		// Start fresh after Stop or an exhausted Budget.
		return null
	}
	// Require a failure or a published report with recoverable gaps.
	if (
		previousInspection.status !== "failed" &&
		(previousInspection.status !== "succeeded" ||
			!previousInspection.reportGaps?.some((reportGap) => reportGap.reason !== "size"))
	) {
		return null
	}
	// Require compatible access and pricing.
	if (
		previousInspection.githubOwner !== currentInspection.githubOwner ||
		previousInspection.repositoryVisibility !== currentInspection.repositoryVisibility ||
		previousInspection.inspectionPayer !== currentInspection.inspectionPayer ||
		previousInspection.providerModelId !== currentInspection.providerModelId ||
		previousInspection.provider !== currentInspection.provider ||
		previousInspection.credentialVersion !== currentInspection.credentialVersion
	) {
		// Decline any change of payer or credential.
		return null
	}
	// Compare normalized workspace paths.
	if (JSON.stringify(priorSelection?.paths?.toSorted() ?? []) !== JSON.stringify(modulePaths?.toSorted() ?? [])) {
		return null
	}
	return previousInspection
}

type ReadBinding = Pick<
	typeof inspections.$inferSelect,
	"inspectionKind" | "pinnedInspectionModel" | "inspectionPayer" | "readAlias" | "findingBudgetCents" | "findingUsage"
>
// Keep an unbound legacy checkpoint eligible.
function isCompatibleRead(previousInspection: ReadBinding, currentInspection: ReadBinding): boolean {
	// Resume a platform cursor only with its pinned reader.
	if (
		previousInspection.inspectionPayer === "platform" &&
		previousInspection.pinnedInspectionModel != null &&
		previousInspection.pinnedInspectionModel !== currentInspection.pinnedInspectionModel
	) {
		return false
	}
	// Match the reader deployment on both cursors.
	if (
		previousInspection.readAlias !== currentInspection.readAlias &&
		(previousInspection.findingBudgetCents !== null || previousInspection.readAlias !== null)
	) {
		return false
	}
	// Allow compatible complete coverage while fencing incompatible partial cursors.
	if (
		previousInspection.findingUsage?.policyKey &&
		previousInspection.findingUsage.policyKey !== inspectionPolicyKey(currentInspection.inspectionKind)
	) {
		return false
	}
	// Keep legacy checkpoints eligible until a policy is recorded.
	return (
		previousInspection.findingUsage?.policyVersion === undefined ||
		previousInspection.findingUsage.policyVersion === INSPECTION_SCOPE_VERSION
	)
}
