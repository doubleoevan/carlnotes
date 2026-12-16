// a finding pass's checkpoint: each step's messages with each assistant message exactly as returned, the step number,
// the Budget and what the pass has spent of it, the verified findings, and once made, the architecture read and the
// rechecks' results. the stored object is encrypted and keyed by the Topic, the commit, and the module paths, so one
// owner's Inspection never reads another's, and each write charges the step's cost to the Inspection before the object
// is written

import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionFindingSeverity, InspectionFindingUsage } from "@carlnotes/contracts/inspectionFindings"
import { performanceControlSubjects } from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { toInspectionCheckpointKey } from "@carlnotes/db/inspectionObjectKeys"
import { inspections } from "@carlnotes/db/schema/inspections"
import { attachmentExists, getAttachmentBytes, uploadAttachment } from "@carlnotes/db/store"
import type { Anthropic } from "@carlnotes/models/models"
import { decryptPrivateBytes, encryptPrivateBytes } from "@carlnotes/server/privateBytes"
import { eq } from "drizzle-orm"
import { chargeInspection, type InspectionCharge } from "./inspectionCost"
import { toModulePathsHash } from "./inspectionSnapshot"
import type { PackageFeatureAdoptionRanking } from "./rankPackageFeatureAdoptions"
import type { InspectionArchitecture, RiskPlace } from "./readInspectionArchitecture"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

// A pass that finishes after skipping a subject or a preliminary check stays partial.
export type InspectionFindingPassEnding = "finished" | "stoppedAtBudget" | "refused" | "partial"

// a finding pass's state after its latest step
export type InspectionFindingPassCheckpoint = {
	packageFeatureAdoptionRanking?: PackageFeatureAdoptionRanking
	// Read old checkpoints until their in-flight inspections finish.
	upgradeRanking?: { digest: string; scores: PackageFeatureAdoptionRanking["scores"] }
	// An absent subject index identifies a legacy, single-session checkpoint.
	subjectIndex?: number
	unfinishedSubjects?: string[]
	isStaticAnalysisIncomplete?: boolean
	completedRisks?: RiskPlace[]
	coveredPaths?: string[]
	indexLookups?: string[]
	partition?: number
	// the spend when the session started, which sets its share of the Budget, and the time the pass ends at
	subjectStartSpentDollars?: number
	passDeadlineAt?: number
	// the unread files in the session's scope at its last continuation, and its continuations in a row without a new read
	lastContinuationUnreadFileCount?: number
	stalledContinuationCount?: number
	step: number
	isRetryingTruncatedTurn?: boolean
	budgetDollars: number
	spentDollars: number
	// the nonce that fences every tool result of the pass, kept so a resumed pass reads its cache
	nonce: string
	messages: Anthropic.Beta.BetaMessageParam[]
	findings: VerifiedInspectionFinding[]
	usage: InspectionFindingUsage
	// how the pass ended and the risk places of its final message, or null while it goes on
	ending: { status: InspectionFindingPassEnding; riskPlaces: RiskPlace[] } | null
}

// a recheck's result: whether the mechanism is still there, whether the read of the symbol's lines was cut, and the
// severity and hot path flag the call returned, absent for a result made with no call or stored before them
export type InspectionRecheckResult = {
	mechanismStatus: "present" | "absent"
	fixGuidance?: string | null
	evidenceDigest?: string | null
	isCut: boolean
	severity?: InspectionFindingSeverity
	isOnHotPath?: boolean
}

// the rechecks so far: the dollars they may spend and have spent, and each result by the stored finding's id
export type InspectionRechecks = {
	limitDollars: number
	spentDollars: number
	results: Record<string, InspectionRecheckResult>
}

// the whole object: the pass, the architecture read with its cost and the limit it shares with the rechecks once it is
// made, and the rechecks once they start
export type InspectionCheckpoint = {
	// the Inspection that wrote it, its update summary, and its guidance spend
	inspectionUpdate?: { commitCount: number | null; areas: string[] }
	inspectionId?: string
	guidanceDollars?: number
	isGuidanceIncomplete?: boolean
	pass: InspectionFindingPassCheckpoint
	// the architecture read, then the rechecks
	architecture: {
		read: InspectionArchitecture
		dollars: number
		sharedLimitDollars: number
		isArchitectureIncomplete?: boolean
	} | null
	rechecks: InspectionRechecks | null
}

// where a checkpoint is read and written. a write charges the dollars of the calls made since the last write
export type InspectionCheckpointStore = {
	read: () => Promise<InspectionCheckpoint | null>
	write: (checkpoint: InspectionCheckpoint, chargedDollars: number) => Promise<void>
}

// a stored checkpoint's Topic, commit, and module paths, the Inspection its writes charge, and the activity's heartbeat
export type StoredCheckpointOptions = {
	inspectionKind?: InspectionKind
	topicId: string
	commitSha: string
	modulePaths: string[] | null
	charge: InspectionCharge
	heartbeat?: (step: number) => void
}

/**
 * Returns a checkpoint store in object storage. A write charges the step's cost to the Inspection and replaces its
 * reservation, writes the object, records the pass's ending on the row once it has one, and beats the heartbeat.
 */
export function createStoredCheckpointStore({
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
	const readCheckpoint = async (key: string): Promise<InspectionCheckpoint | null> => {
		if (!(await attachmentExists(key))) {
			return null
		}
		// decrypt and parse the checkpoint
		const bytes = decryptPrivateBytes(await getAttachmentBytes(key))
		const savedCheckpoint = JSON.parse(new TextDecoder().decode(bytes)) as InspectionCheckpoint
		return savedCheckpoint.inspectionId === charge.inspectionId ? savedCheckpoint : null
	}
	return {
		// try the current checkpoint first
		read: async () => {
			const checkpoint = await readCheckpoint(checkpointKey)
			if (checkpoint || inspectionKind !== "performance") {
				return checkpoint
			}

			// mark both unchecked subjects incomplete on a finished five-subject pass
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
			// the charge comes first, so a write that fails after it repeats a call that was paid for
			await chargeInspection({ ...charge, dollars: chargedDollars })
			const checkpointBytes = encryptPrivateBytes(
				new TextEncoder().encode(JSON.stringify({ ...checkpoint, inspectionId: charge.inspectionId })),
			)
			await uploadAttachment(checkpointKey, checkpointBytes, "application/octet-stream")

			// once the pass ends, the row records what it used and whether it ended short of a finished read
			const { ending, usage } = checkpoint.pass
			if (ending) {
				const passFields = { isPassStoppedAtBudget: ending.status !== "finished", findingUsage: usage }
				await db.update(inspections).set(passFields).where(eq(inspections.id, charge.inspectionId))
			}
			heartbeat?.(checkpoint.pass.step)
		},
	}
}

/**
 * Returns a fresh pass with its Budget and a new nonce. The finder writes its first message.
 */
export function toFreshInspectionFindingPass(budgetDollars: number): InspectionFindingPassCheckpoint {
	const usage = {
		turnCount: 0,
		compactionCount: 0,
		inputTokens: 0,
		cacheReadTokens: 0,
		cacheWriteTokens: 0,
		outputTokens: 0,
	}
	return {
		step: 0,
		budgetDollars,
		spentDollars: 0,
		nonce: crypto.randomUUID(),
		messages: [],
		findings: [],
		usage,
		ending: null,
		subjectStartSpentDollars: 0,
	}
}

/**
 * Returns a checkpoint store held in memory, for the evaluation scripts and the smoke test.
 */
export function createMemoryCheckpointStore(): InspectionCheckpointStore {
	let storedCheckpoint: InspectionCheckpoint | null = null
	return {
		read: async () => storedCheckpoint,
		write: async (checkpoint) => {
			storedCheckpoint = checkpoint
		},
	}
}
