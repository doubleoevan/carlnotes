import { DAY_MS } from "@carlnotes/contracts/time"
import { db } from "@carlnotes/db"
import {
	hasReadEvidence,
	type InspectionWithoutReadEvidence,
	inspectionColumnsWithoutReadEvidence,
	pinnedModulePaths,
} from "@carlnotes/db/inspectionMetadata"
import { hasBlockingInspectionAttempt } from "@carlnotes/db/inspectionModelCalls"
import { inspections } from "@carlnotes/db/schema/inspections"
import { toInspectionStartedAfterTakeoverFilter } from "@carlnotes/db/topicTransfers"
import { and, desc, eq, isNotNull, lt, sql } from "drizzle-orm"
import type { StoredCheckpointOptions } from "./inspectionCheckpoint"
import { hasCurrentFileRules, INSPECTION_SCOPE_VERSION } from "./inspectionScopes"

// how long after its start an interrupted Inspection is still continued on its own commit
const INTERRUPTED_INSPECTION_LIFETIME_MS = 7 * DAY_MS

/**
 * Finds the previous Inspection that a retry can resume from, including a failed read that recorded no policy key.
 */
export async function findInspectionResumeSource({
	topicId,
	commitSha,
	inspectionKind,
	modulePaths,
	charge: { inspectionId, billedUserId },
}: StoredCheckpointOptions): Promise<InspectionWithoutReadEvidence | null> {
	const currentInspection = await loadInspection(inspectionId)
	// Reject callers outside the authorized selection.
	if (
		currentInspection?.topicId !== topicId ||
		currentInspection.billedUserId !== billedUserId ||
		currentInspection.commitSha !== commitSha ||
		currentInspection.inspectionKind !== inspectionKind
	) {
		return null
	}
	// Prefer an Inspection with saved steps. Without one, reuse the paid answers of a start that failed before its first step.
	for (const isSavedStepRequired of [true, false]) {
		const previousInspection = await findResumableInspection({
			currentInspection: { ...currentInspection, modulePaths },
			isSavedStepRequired,
		})
		// Limit reuse to the same commit.
		if (previousInspection?.commitSha === commitSha) {
			return previousInspection
		}
	}
	return null
}

type FindInterruptedInspectionOptions = Pick<
	InspectionWithoutReadEvidence,
	"githubOwner" | "repositoryVisibility" | "modulePaths"
> & { inspectionId: string }

/**
 * Finds the interrupted full read that a new Inspection continues on its commit: one of the last seven days that failed,
 * or that kept no read and whose report has the gap of an error or of a provider outage, or misses only checks of its
 * findings.
 */
export async function findInterruptedInspection({
	inspectionId,
	...repositoryFields
}: FindInterruptedInspectionOptions): Promise<InspectionWithoutReadEvidence | null> {
	const currentInspection = await loadInspection(inspectionId)
	if (!currentInspection) {
		return null
	}
	const previousInspection = await findResumableInspection({
		currentInspection: { ...currentInspection, ...repositoryFields },
		isSavedStepRequired: true,
	})
	if (previousInspection?.readMode !== "full") {
		return null
	}
	// Tell an error or an outage from a report that misses only checks of its findings.
	const reportGapReasons = previousInspection.reportGaps?.map((reportGap) => reportGap.reason) ?? []
	const hasInterruptionGap = reportGapReasons.includes("error") || reportGapReasons.includes("outage")
	const hasOnlyRecheckGaps = reportGapReasons.every((reportGapReason) => reportGapReason === "recheck")
	// Leave a report with a stored read, one with other gaps, and an old one to a read of the newest commit.
	const isInterrupted =
		previousInspection.status === "failed" ||
		(!previousInspection.hasReadEvidence && (hasInterruptionGap || hasOnlyRecheckGaps))
	const inspectionAgeMs = Date.now() - previousInspection.startedAt.getTime()
	if (!isInterrupted || inspectionAgeMs > INTERRUPTED_INSPECTION_LIFETIME_MS) {
		return null
	}
	// Leave it too if one of its requests would block every request of the new Inspection.
	return (await hasBlockingInspectionAttempt(previousInspection.id)) ? null : previousInspection
}

async function loadInspection(inspectionId: string): Promise<InspectionWithoutReadEvidence | undefined> {
	const [inspection] = await db
		.select(inspectionColumnsWithoutReadEvidence)
		.from(inspections)
		.where(eq(inspections.id, inspectionId))
	return inspection
}

// Find the previous Inspection whose saved work fits this one, whatever commit it read and whoever paid for it. Requiring
// a saved step looks past each start that failed before its first one, so that it can't hide the saved work before it.
async function findResumableInspection({
	currentInspection,
	isSavedStepRequired,
}: {
	currentInspection: InspectionWithoutReadEvidence
	isSavedStepRequired: boolean
}): Promise<(InspectionWithoutReadEvidence & { hasReadEvidence: boolean }) | null> {
	const { topicId, inspectionKind, trigger, readMode, status, startedAt } = currentInspection
	if (!topicId || trigger !== "manual" || readMode !== "full" || status !== "running") {
		return null
	}

	// Respect an intervening completion, Budget limit or explicit Stop.
	const [priorSelection] = await db
		.select({
			inspection: { ...inspectionColumnsWithoutReadEvidence, hasReadEvidence },
			paths: pinnedModulePaths,
		})
		.from(inspections)
		.where(
			and(
				eq(inspections.topicId, topicId),
				eq(inspections.inspectionKind, inspectionKind),
				lt(inspections.startedAt, startedAt),
				toInspectionStartedAfterTakeoverFilter(),
				isSavedStepRequired ? hasSavedStep : undefined,
			),
		)
		.orderBy(desc(inspections.startedAt))
		.limit(1)
	// Check how the last eligible attempt ended.
	const previousInspection = priorSelection?.inspection
	if (
		!previousInspection ||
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
	const { modulePaths } = currentInspection
	if (JSON.stringify(priorSelection?.paths?.toSorted() ?? []) !== JSON.stringify(modulePaths?.toSorted() ?? [])) {
		return null
	}
	return previousInspection
}

// Match a finished finding pass too, which may need no step. A pinned row of an older version has no revision.
const hasSavedStep = and(
	isNotNull(inspections.commitSha),
	sql`(${inspections.progressRevision} is distinct from 0 or ${inspections.findingEndedAt} is not null)`,
)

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
	const previousPolicyKey = previousInspection.findingUsage?.policyKey
	if (previousPolicyKey && !hasCurrentFileRules(previousPolicyKey, currentInspection.inspectionKind)) {
		return false
	}
	// Keep legacy checkpoints eligible until a policy is recorded.
	return (
		previousInspection.findingUsage?.policyVersion === undefined ||
		previousInspection.findingUsage.policyVersion === INSPECTION_SCOPE_VERSION
	)
}
