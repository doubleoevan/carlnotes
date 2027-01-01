import { performanceControlSubjects } from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { toInspectionCheckpointKey } from "@carlnotes/db/inspectionObjectKeys"
import { inspections } from "@carlnotes/db/schema/inspections"
import { attachmentExists, getAttachmentBytes, uploadAttachment } from "@carlnotes/db/store"
import { decryptPrivateBytes, encryptPrivateBytes } from "@carlnotes/server/privateBytes"
import { eq } from "drizzle-orm"
import type {
	InspectionCheckpoint,
	InspectionCheckpointStore,
	InspectionFindingPassCheckpoint,
	StoredCheckpointOptions,
} from "./inspectionCheckpoint"
import { chargeInspection } from "./inspectionCost"
import { toModulePathsHash } from "./inspectionSnapshot"
import { emptyInspectionTurnUsage } from "./inspectionSubjectUsage"

export function createLegacyCheckpointStore({
	inspectionKind,
	topicId,
	commitSha,
	modulePaths,
	charge,
	heartbeat,
}: StoredCheckpointOptions): InspectionCheckpointStore {
	const checkpointKey = toInspectionCheckpointKey({
		topicId,
		commitSha,
		modulePathsHash: toModulePathsHash(modulePaths, inspectionKind),
	})
	// A retry can reuse only paid turns from this exact Inspection.
	const readCheckpoint = async (checkpointKey: string): Promise<InspectionCheckpoint | null> => {
		if (!(await attachmentExists(checkpointKey))) {
			return null
		}
		// Decode the encrypted checkpoint.
		const checkpointBytes = decryptPrivateBytes(await getAttachmentBytes(checkpointKey))
		const savedCheckpoint = JSON.parse(new TextDecoder().decode(checkpointBytes)) as InspectionCheckpoint
		return savedCheckpoint.inspectionId === charge.inspectionId ? savedCheckpoint : null
	}
	return {
		// Prefer a checkpoint bound to the current selection.
		read: async () => {
			const checkpoint = await readCheckpoint(checkpointKey)
			if (checkpoint || inspectionKind !== "performance") {
				return checkpoint
			}

			// Leave both new control subjects unread on a five-subject checkpoint.
			const previousCheckpoint = await readCheckpoint(
				toInspectionCheckpointKey({
					topicId,
					commitSha,
					modulePathsHash: toModulePathsHash(modulePaths, 1),
				}),
			)
			if (!previousCheckpoint?.pass.ending || !previousCheckpoint.architecture) {
				return null
			}
			previousCheckpoint.pass.unfinishedSubjects = [
				...new Set([...(previousCheckpoint.pass.unfinishedSubjects ?? []), ...performanceControlSubjects]),
			]
			if (previousCheckpoint.pass.ending.status === "finished") {
				previousCheckpoint.pass.ending.status = "partial"
			}
			return previousCheckpoint
		},
		write: async (checkpoint, chargedDollars) => {
			// Use the original logical cursor across legacy upload and activity retries.
			if (chargedDollars > 0) {
				const { pass: findingPass, architecture, rechecks, guidanceDollars } = checkpoint
				const stepKey = [
					"legacy",
					findingPass.step,
					findingPass.subjectIndex ?? 0,
					findingPass.partition ?? 0,
					architecture ? 1 : 0,
					Object.keys(rechecks?.results ?? {}).length,
					guidanceDollars ?? 0,
					// Distinguish paid rechecks without a judgment. Preserve keys before the first recheck.
					...(rechecks?.spentDollars ? [rechecks.spentDollars] : []),
				].join(":")
				await chargeInspection({ ...charge, dollars: chargedDollars, stepKey })
			}
			const checkpointBytes = encryptPrivateBytes(
				new TextEncoder().encode(JSON.stringify({ ...checkpoint, inspectionId: charge.inspectionId })),
			)
			await uploadAttachment(checkpointKey, checkpointBytes, "application/octet-stream")

			// Record usage and the Budget outcome once the pass ends.
			const { ending, usage: findingUsage } = checkpoint.pass
			if (ending) {
				const passFields = { isPassStoppedAtBudget: ending.status === "stoppedAtBudget", findingUsage: findingUsage }
				await db.update(inspections).set(passFields).where(eq(inspections.id, charge.inspectionId))
			}
			heartbeat?.(checkpoint.pass.step)
		},
	}
}

// Consume a paused interval once, before returning the same pass to the finder.
export function resumeFindingDeadline(findingPass: InspectionFindingPassCheckpoint): void {
	if (findingPass.outagePausedAt != null) {
		if (findingPass.passDeadlineAt != null) {
			findingPass.passDeadlineAt += Math.max(0, Date.now() - findingPass.outagePausedAt)
		}
		findingPass.outagePausedAt = undefined
	}
}

/**
 * Prepares the position of an earlier Inspection for a new one that continues it. The new one counts its spend from zero
 * under its own limits.
 */
export function prepareResume(
	previousCheckpoint: InspectionCheckpoint,
	{ inheritedCents, findingBudgetCents }: { inheritedCents: number; findingBudgetCents?: number | null },
): void {
	const findingPass = previousCheckpoint.pass
	// Count the usage from zero, but keep the policy version. Without it, the report of a finished read grades the areas
	// that have no files.
	if (findingPass.usage.bySubject) {
		findingPass.usage = { ...emptyInspectionTurnUsage(), policyVersion: findingPass.usage.policyVersion }
		findingPass.subjectReads = {}
	}
	// Record what the earlier Inspections spent. It counts against none of the new limits.
	findingPass.usage.inheritedDollars = inheritedCents / 100
	findingPass.budgetDollars = (findingBudgetCents ?? Number.MAX_SAFE_INTEGER) / 100
	findingPass.spentDollars = 0
	findingPass.subjectStartSpentDollars = 0
	// Reset the time limit and the outages.
	findingPass.passDeadlineAt = undefined
	findingPass.outageFailures = 0
	findingPass.outageSubject = undefined
	findingPass.outagePausedAt = undefined
	// Give every lead that a session left open one more session in the next Inspection.
	for (const leadDecision of Object.values(findingPass.leadDecisions ?? {})) {
		leadDecision.isLeadSessionEnded = undefined
	}
	// Resume unfinished subjects only.
	if (findingPass.ending?.status === "partial" || findingPass.ending?.status === "refused") {
		// Reopen only the subjects that were left unfinished.
		if (findingPass.unfinishedSubjects?.length && findingPass.subjectIndex !== undefined) {
			findingPass.resumedSubjects = findingPass.unfinishedSubjects
			findingPass.unfinishedSubjects = []
			findingPass.subjectIndex = 0
			// Reset the conversation for the first unfinished subject.
			findingPass.coveredPaths = []
			findingPass.indexLookups = []
			findingPass.messages = []
		}
		// Reset continuation limits for the next run.
		findingPass.ending = null
		findingPass.stalledContinuationCount = undefined
		findingPass.lastContinuationUnreadFileCount = undefined
		findingPass.isStaticAnalysisIncomplete = false
		findingPass.isIncrementalReadInterrupted = undefined
	}
	// Import the finished architecture read and checks without their charges.
	const { architecture, rechecks } = previousCheckpoint
	previousCheckpoint.architecture =
		architecture && !architecture.isArchitectureIncomplete
			? { ...architecture, dollars: 0, sharedLimitDollars: 0 }
			: null
	previousCheckpoint.rechecks = rechecks && { ...rechecks, spentDollars: 0 }
	previousCheckpoint.guidanceDollars = 0
	// Forget which second checks gave no guidance. The new Inspection finds out which ones still give none.
	previousCheckpoint.isGuidanceIncomplete = undefined
	previousCheckpoint.unverifiedFingerprints = undefined
}

/**
 * Returns the cents that an Inspection and the ones it continued spent on their finding passes.
 */
export function inheritedFinderCents(
	checkpoint: InspectionCheckpoint | null,
	priorInspection: {
		inheritedCents: number | null
		cost: unknown
		customerModelCents: number
		finderCommittedCents: string | null
	},
): number {
	const inheritedCents = priorInspection.inheritedCents ?? 0
	// Carry settled work even if the provider replied ahead of the checkpoint.
	const cursorCents = Math.ceil((checkpoint?.pass.spentDollars ?? 0) * 100)
	if (priorInspection.finderCommittedCents != null) {
		return inheritedCents + Math.max(cursorCents, Math.ceil(Number(priorInspection.finderCommittedCents)))
	}
	// Fall back to the legacy cursor before including any report costs.
	if (checkpoint) {
		return inheritedCents + cursorCents
	}
	// Count recorded spend when a legacy read has no cursor.
	return inheritedCents + Math.ceil(Number(priorInspection.cost) * 100) + priorInspection.customerModelCents
}
