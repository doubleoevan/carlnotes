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

export function prepareResume(previousCheckpoint: InspectionCheckpoint, inheritedCents: number): void {
	// Retain prior charges while resetting the activity deadline.
	const findingPass = previousCheckpoint.pass
	if (findingPass.usage.bySubject) {
		findingPass.usage = {
			...emptyInspectionTurnUsage(),
			inheritedDollars: inheritedCents / 100,
		}
		findingPass.subjectReads = {}
	}
	findingPass.passDeadlineAt = undefined
	findingPass.outageFailures = 0
	findingPass.outageSubject = undefined
	findingPass.outagePausedAt = undefined
	findingPass.spentDollars = Math.max(findingPass.spentDollars, inheritedCents / 100)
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
			findingPass.subjectStartSpentDollars = findingPass.spentDollars
		}
		// Reset continuation limits for the next run.
		findingPass.ending = null
		findingPass.stalledContinuationCount = undefined
		findingPass.lastContinuationUnreadFileCount = undefined
		findingPass.isStaticAnalysisIncomplete = false
		findingPass.isIncrementalReadInterrupted = undefined
	}
	// Import saved work without repeating its charges.
	if (previousCheckpoint.architecture?.isArchitectureIncomplete) {
		previousCheckpoint.architecture = null
	}
}

export function inheritedFinderCents(
	checkpoint: InspectionCheckpoint | null,
	priorInspection: {
		inheritedCents: number | null
		cost: unknown
		customerModelCents: number
		finderCommittedCents: string | null
	},
): number {
	// Carry settled work even if the provider replied ahead of the checkpoint.
	const cursorCents = Math.ceil((checkpoint?.pass.spentDollars ?? 0) * 100)
	if (priorInspection.finderCommittedCents != null) {
		const committedCents =
			(priorInspection.inheritedCents ?? 0) + Math.ceil(Number(priorInspection.finderCommittedCents))
		return Math.max(cursorCents, committedCents)
	}
	// Fall back to the legacy cursor before including any report costs.
	if (checkpoint) {
		return cursorCents
	}
	// Count recorded spend when a legacy read has no cursor.
	return (
		(priorInspection.inheritedCents ?? 0) +
		Math.ceil(Number(priorInspection.cost) * 100) +
		priorInspection.customerModelCents
	)
}
