import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionFindingSeverity, InspectionFindingUsage } from "@carlnotes/contracts/inspectionFindings"
import { performanceControlSubjects } from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { toInspectionCheckpointKey } from "@carlnotes/db/inspectionObjectKeys"
import { inspections } from "@carlnotes/db/schema/inspections"
import {
	attachmentExists,
	getAttachmentBytes,
	recordPendingObjectDeletions,
	uploadAttachment,
} from "@carlnotes/db/store"
import type { Anthropic } from "@carlnotes/models/models"
import { inspectionAttempt, isTransientDependency } from "@carlnotes/server/inspectionRetry"
import { decryptPrivateBytes, encryptPrivateBytes } from "@carlnotes/server/privateBytes"
import { and, eq } from "drizzle-orm"
import { createInspectionCheckpointWriter } from "./inspectionCheckpointWriter"
import { chargeInspection, type InspectionCharge } from "./inspectionCost"
import {
	findInspectionResumeSource,
	prepareInspectionProgressCommit,
	readInspectionProgress,
} from "./inspectionProgress"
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
	resumedSubjects?: string[]
	outageFailures?: number
	outageSubject?: number
	outagePausedAt?: number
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
	revision?: number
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
	flush?: () => Promise<void>
	read: () => Promise<InspectionCheckpoint | null>
	write: (checkpoint: InspectionCheckpoint, chargedDollars: number) => Promise<void>
}

// a stored checkpoint's Topic, commit, and module paths, the Inspection its writes charge, and the activity's heartbeat
export type StoredCheckpointOptions = {
	progressRevision?: number | null
	inspectionKind?: InspectionKind
	topicId: string
	commitSha: string
	modulePaths: string[] | null
	charge: InspectionCharge
	heartbeat?: (step: number) => void
}

/**
 * Stores each step, charge and finding in Postgres. Caches the latest conversation separately in object
 * storage. An Inspection without a progress revision keeps its original checkpoint store.
 */
export function createStoredCheckpointStore(options: StoredCheckpointOptions): InspectionCheckpointStore {
	if (options.progressRevision != null) {
		return createDurableCheckpointStore(options)
	}
	return createLegacyCheckpointStore(options)
}

function createLegacyCheckpointStore({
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
			// Use the original logical cursor across legacy upload and activity retries.
			if (chargedDollars > 0) {
				const { pass, architecture, rechecks, guidanceDollars } = checkpoint
				const stepKey = [
					"legacy",
					pass.step,
					pass.subjectIndex ?? 0,
					pass.partition ?? 0,
					architecture ? 1 : 0,
					Object.keys(rechecks?.results ?? {}).length,
					guidanceDollars ?? 0,
				].join(":")
				await chargeInspection({ ...charge, dollars: chargedDollars, stepKey })
			}
			const checkpointBytes = encryptPrivateBytes(
				new TextEncoder().encode(JSON.stringify({ ...checkpoint, inspectionId: charge.inspectionId })),
			)
			await uploadAttachment(checkpointKey, checkpointBytes, "application/octet-stream")

			// once the pass ends, the row records what it used and whether its Budget stopped the pass
			const { ending, usage } = checkpoint.pass
			if (ending) {
				const passFields = { isPassStoppedAtBudget: ending.status === "stoppedAtBudget", findingUsage: usage }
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

// restore private progress before consulting the optional conversation cache
function createDurableCheckpointStore(options: StoredCheckpointOptions): InspectionCheckpointStore {
	const { charge, topicId, commitSha, inspectionKind, modulePaths } = options
	const inspectionId = charge.inspectionId
	let revision = options.progressRevision ?? 0
	let latestCheckpoint: InspectionCheckpoint | null = null
	// keep an immutable comparison even when the pass mutates a finding in place.
	const serializedFindings = new Map<string, string>()
	let hasLoadedCheckpoint = false
	const key = toInspectionCheckpointKey({
		topicId,
		commitSha,
		modulePathsHash: toModulePathsHash(modulePaths, inspectionKind),
	})

	// give every committed revision a distinct object to fence timed-out writers
	const objectKey = (sourceInspectionId: string, checkpointRevision: number): string =>
		`${key}.${sourceInspectionId}.${checkpointRevision}.json`
	let uploadedRevision = revision
	const checkpointWriter = createInspectionCheckpointWriter({
		save: async (entry) => {
			// use an independent drain so activity cancellation cannot discard queued work
			const bytes = encryptPrivateBytes(new TextEncoder().encode(JSON.stringify(entry.checkpoint)))
			const uploadCheckpoint = () =>
				uploadAttachment(objectKey(inspectionId, entry.revision), bytes, "application/octet-stream")
			// keep the upload within its own retry window.
			const scope = inspectionAttempt.getStore()
			if (scope) {
				await inspectionAttempt.run({ ...scope, signal: undefined, deadline: Date.now() + 60_000 }, uploadCheckpoint)
			} else {
				await uploadCheckpoint()
			}
			// retire only the previous upload after its replacement is durable
			const previousUpload = uploadedRevision
			uploadedRevision = entry.revision
			if (previousUpload && previousUpload < uploadedRevision) {
				await recordPendingObjectDeletions({ handle: db, objectKeys: [objectKey(inspectionId, previousUpload)] })
			}
			return bytes.length
		},
	})

	// treat a missing or corrupt upload as an empty cache
	async function readCachedCheckpoint(
		sourceInspectionId: string,
		checkpointRevision: number,
	): Promise<InspectionCheckpoint | null> {
		try {
			if (!checkpointRevision) {
				return await createLegacyCheckpointStore({
					...options,
					charge: { ...charge, inspectionId: sourceInspectionId },
				}).read()
			}
			// read only the immutable object for this revision.
			const bytes = await getAttachmentBytes(objectKey(sourceInspectionId, checkpointRevision))
			const checkpoint = JSON.parse(new TextDecoder().decode(decryptPrivateBytes(bytes))) as InspectionCheckpoint
			// reject cached messages from another Inspection or revision
			return checkpoint.inspectionId === sourceInspectionId && checkpoint.revision === checkpointRevision
				? checkpoint
				: null
		} catch {
			return null
		}
	}

	// Track only committed rows that belong to this Inspection.
	function rememberInspectionFindings(inspectionFindings: VerifiedInspectionFinding[]): void {
		for (const inspectionFinding of inspectionFindings) {
			serializedFindings.set(inspectionFinding.fingerprint, JSON.stringify(inspectionFinding))
		}
	}

	// use Postgres as the authority and R2 only for compatible conversation history
	async function restoreCheckpoint(
		sourceInspectionId: string,
		checkpointRevision: number,
	): Promise<InspectionCheckpoint | null> {
		const progress = await readInspectionProgress(sourceInspectionId, topicId)
		if (progress && sourceInspectionId === inspectionId) {
			rememberInspectionFindings(progress.pass.findings)
		}
		if (!options.heartbeat || (!progress && sourceInspectionId === inspectionId && !checkpointRevision)) {
			return progress
		}
		// use the cache only to restore compatible conversation history.
		const cached = await readCachedCheckpoint(sourceInspectionId, progress?.revision ?? checkpointRevision)
		if (sourceInspectionId === inspectionId) {
			uploadedRevision = cached?.revision ?? uploadedRevision
		}
		// Discard messages that refer to a different step.
		if (progress && !progress.pass.messages?.length && cached && cached.pass.step === progress.pass.step) {
			progress.pass.messages = cached.pass.messages
		}
		return progress ?? cached
	}

	// Hold at most one interrupted write and its original dispatch identity for the activity's final drain.
	let interruptedWrite: (() => Promise<void>) | undefined
	// persist and acknowledge the reports before notifying the pass.
	async function write(checkpoint: InspectionCheckpoint, dollars: number): Promise<void> {
		const changedInspectionFindings = checkpoint.pass.findings.filter(
			(inspectionFinding) =>
				serializedFindings.get(inspectionFinding.fingerprint) !== JSON.stringify(inspectionFinding),
		)
		if (interruptedWrite) {
			throw new Error("Unconfirmed Inspection progress")
		}
		// retain the token and deferred receipt through a failed connection.
		const commit = prepareInspectionProgressCommit({
			options,
			previous: revision,
			checkpoint,
			dollars,
			changedInspectionFindings,
		})
		const persist = async (): Promise<void> => {
			revision = await commit()
			rememberInspectionFindings(changedInspectionFindings)

			// Advance the cache only after Postgres confirms this revision.
			latestCheckpoint = { ...checkpoint, inspectionId, revision }
			hasLoadedCheckpoint = true
			// Schedule uploads only during the finding pass.
			options.heartbeat?.(checkpoint.pass.step)
			if (options.heartbeat) {
				checkpointWriter.enqueue({ checkpoint: latestCheckpoint, revision })
			}
		}
		// stop dispatch immediately and let the bounded final drain retry only persistence.
		try {
			await persist()
		} catch (error) {
			// retry only transient uncertainty during the drain.
			if (isTransientDependency(error, "postgres")) {
				interruptedWrite = persist
			}
			throw error
		}
	}

	return {
		write,
		async flush(): Promise<void> {
			try {
				// resolve the last transaction before draining uploads.
				if (interruptedWrite) {
					await interruptedWrite()
					interruptedWrite = undefined
				}
			} finally {
				await checkpointWriter.flush()
			}
		},
		async read(): Promise<InspectionCheckpoint | null> {
			if (hasLoadedCheckpoint) {
				return latestCheckpoint
			}
			// try this Inspection before importing its predecessor.
			latestCheckpoint = await restoreCheckpoint(inspectionId, revision)
			hasLoadedCheckpoint = true
			// Base the next commit on the cursor we read, even when the initial pin was older.
			revision = latestCheckpoint?.revision ?? revision
			if (latestCheckpoint && options.heartbeat) {
				resumeFindingDeadline(latestCheckpoint.pass)
			}
			// import a predecessor only before this finding pass has made progress
			if (latestCheckpoint || !options.heartbeat || revision) {
				return latestCheckpoint
			}

			// authorize a predecessor before ever reading its cache
			const previousInspection = await findInspectionResumeSource(options)
			if (!previousInspection) {
				return null
			}
			const previousCheckpoint = await restoreCheckpoint(
				previousInspection.id,
				previousInspection.progressRevision ?? 0,
			)

			// carry the prior ledger forward without duplicating the debit
			const inheritedCents =
				(previousInspection.inheritedCents ?? 0) +
				Math.ceil(Number(previousInspection.cost) * 100) +
				previousInspection.customerModelCents
			await db
				.update(inspections)
				.set({ resumedFrom: previousInspection.id, inheritedCents })
				.where(
					and(eq(inspections.id, inspectionId), eq(inspections.status, "running"), eq(inspections.progressRevision, 0)),
				)
			if (!previousCheckpoint) {
				return null
			}
			prepareResume(previousCheckpoint, inheritedCents)
			await write(previousCheckpoint, 0)
			return latestCheckpoint
		},
	}
}

// Consume a paused interval once, before returning the same pass to the finder.
function resumeFindingDeadline(findingPass: InspectionFindingPassCheckpoint): void {
	if (findingPass.outagePausedAt != null) {
		if (findingPass.passDeadlineAt != null) {
			findingPass.passDeadlineAt += Math.max(0, Date.now() - findingPass.outagePausedAt)
		}
		findingPass.outagePausedAt = undefined
	}
}

function prepareResume(previousCheckpoint: InspectionCheckpoint, inheritedCents: number): void {
	// carry the predecessor’s spend into a fresh activity deadline.
	const findingPass = previousCheckpoint.pass
	findingPass.passDeadlineAt = undefined
	findingPass.outageFailures = 0
	findingPass.outageSubject = undefined
	findingPass.outagePausedAt = undefined
	findingPass.spentDollars = Math.max(findingPass.spentDollars, inheritedCents / 100)
	// resume only unfinished work.
	if (findingPass.ending?.status === "partial" || findingPass.ending?.status === "refused") {
		// Reopen only the subjects that were left unfinished.
		if (findingPass.unfinishedSubjects?.length && findingPass.subjectIndex !== undefined) {
			findingPass.resumedSubjects = findingPass.unfinishedSubjects
			findingPass.unfinishedSubjects = []
			findingPass.subjectIndex = 0
			// start a fresh context for this unfinished subject.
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
	}
	// import the recovered progress without billing it again.
	if (previousCheckpoint.architecture?.isArchitectureIncomplete) {
		previousCheckpoint.architecture = null
	}
}
