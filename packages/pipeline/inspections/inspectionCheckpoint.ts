import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionFindingSeverity, InspectionFindingUsage } from "@carlnotes/contracts/inspectionFindings"
import type { SecurityProof } from "@carlnotes/contracts/securityProof"
import { db } from "@carlnotes/db"
import { closeInterruptedInspectionAttempts } from "@carlnotes/db/inspectionModelCalls"
import { toInspectionCheckpointKey } from "@carlnotes/db/inspectionObjectKeys"
import { inspections } from "@carlnotes/db/schema/inspections"
import { getAttachmentBytes, recordPendingObjectDeletions, uploadAttachment } from "@carlnotes/db/store"
import type { Anthropic } from "@carlnotes/models/models"
import { inspectionAttempt, isTransientDependency } from "@carlnotes/server/inspectionRetry"
import { decryptPrivateBytes, encryptPrivateBytes } from "@carlnotes/server/privateBytes"
import { and, eq } from "drizzle-orm"
import type { ActiveAnalysis } from "./analyzeInspectionLeads"
import type { InspectionApplicableSubjects } from "./inspectionApplicableSubjects"
import { createInspectionCheckpointWriter } from "./inspectionCheckpointWriter"
import type { InspectionCharge } from "./inspectionCost"
import type { InspectionDecision } from "./inspectionDecisions"
import { prepareInspectionProgressCommit, readInspectionProgress } from "./inspectionProgress"
import { findInspectionResumeSource } from "./inspectionResumeSource"
import { toModulePathsHash } from "./inspectionSnapshot"
import type { InspectionSubjectSession } from "./inspectionSubjectPool"
import { emptyInspectionTurnUsage } from "./inspectionSubjectUsage"
import { packLeadDecisions, unpackLeadDecisions } from "./leadDecisionFiles"
import type { PackageFeatureAdoptionRanking } from "./rankPackageFeatureAdoptions"
import type { InspectionArchitecture, RiskPlace } from "./readInspectionArchitecture"
import {
	createLegacyCheckpointStore,
	inheritedFinderCents,
	prepareResume,
	resumeFindingDeadline,
} from "./restoreInspectionCheckpoint"
import type { InspectionSkillReview } from "./reviewInspectionSkills"
import type { ServerNames } from "./serverPlaceholders"
import type { FailedRule } from "./verificationRules"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

// A pass that finishes after skipping a subject or a preliminary check stays partial.
export type InspectionFindingPassEnding = "finished" | "stoppedAtBudget" | "refused" | "partial"

export type InspectionReadRange = { path: string; start: number; end: number }

// one file's judgment or tool session that waits for its next request
export type OpenFileJudgment = Pick<InspectionFindingPassCheckpoint, "messages" | "activeAnalysis" | "leadSession">

// one mechanism's tool session. a checkpoint from an earlier version has no counts, which start at zero
export type LeadSession = {
	identity: string
	evidence: import("./inspectionLeads").AnalysisEvidence
	turnCount?: number
	// the refused answers in a row without new evidence, and every rule that an answer failed, the last one at the end
	refusedAnswerCount?: number
	failedRules?: FailedRule[]
	// whether the lead already started again in a fresh conversation
	isSecondConversation?: boolean
	// the search, folder and map results seen so far, as digests
	seenResultDigests?: string[]
}

// a finding pass's state after its latest step
export type InspectionFindingPassCheckpoint = {
	// the open judgments of the files that are judged side by side, by path. the pass's own conversation stays empty
	openFileJudgments?: Record<string, OpenFileJudgment>
	// the file whose judgment reported each finding, by the finding's fingerprint
	reportingFilePaths?: Record<string, string>
	skillReview?: InspectionSkillReview
	activeAnalysis?: ActiveAnalysis
	fileFinder?: InspectionFindingPassCheckpoint
	fileFailures?: Record<string, Record<number, number>>
	leadSession?: LeadSession
	leadDecisions?: import("./inspectionLeads").LeadDecisions
	writtenDigests?: string[]
	fileParts?: Record<string, Record<number, import("./inspectionFileNotes").InspectionFileNote>>
	fileNoteWrites?: import("@carlnotes/db/inspectionFileNotes").FileNoteWrite[]
	decisions?: InspectionDecision[]
	packageFeatureAdoptionRanking?: PackageFeatureAdoptionRanking
	// Read old checkpoints until their in-flight inspections finish.
	upgradeRanking?: { digest: string; scores: PackageFeatureAdoptionRanking["scores"] }
	// An absent subject index identifies a legacy, single-session checkpoint.
	subjectIndex?: number
	sessions?: Record<string, InspectionSubjectSession>
	unfinishedSubjects?: string[]
	// the subjects that a report card can grade over the whole selection. publishing then needs no source read
	applicableSubjects?: InspectionApplicableSubjects
	resumedSubjects?: string[]
	// Keep private coverage with the encrypted step. Publish counters alone.
	readRanges?: InspectionReadRange[]
	// Whole lines already delivered in the current conversation, separate from coverage.
	visibleRanges?: InspectionReadRange[]
	subjectReads?: Record<string, string[]>
	activeSubjects?: string[]
	scopePathsBySubject?: Record<string, string[]>
	outageFailures?: number
	outageSubject?: number
	outagePausedAt?: number
	isStaticAnalysisIncomplete?: boolean
	// whether a deploy changed the map version under this incremental pass. the pass then closes with its findings so far
	isIncrementalReadInterrupted?: boolean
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
	securityProof?: SecurityProof | null
	evidenceDigest?: string | null
	// the real name of each server placeholder in the new guidance. absent if it holds none
	privateServerPlaceholders?: ServerNames | null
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
	securityProofUpdates?: Record<string, SecurityProof>
	// Keep rejected and superseded private rows out of the next recovery.
	excludedFindingFingerprints?: string[]
	isGuidanceIncomplete?: boolean
	unverifiedFingerprints?: string[]
	// the findings that report a query again, each by its fingerprint with the fingerprint of the finding at the query
	repeatedQueries?: Record<string, string>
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

// Identify a receipt the store will commit under its original dispatch token before accepting the next write.
const deferredPasses = new WeakSet<InspectionFindingPassCheckpoint>()
/**
 * Checks whether the checkpoint store must settle this pass before its next write.
 */
export function hasDeferredInspectionWrite(pass: InspectionFindingPassCheckpoint): boolean {
	return deferredPasses.has(pass)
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

/**
 * Returns a fresh pass with its Budget and a new nonce. The finder writes its first message.
 */
export function toFreshInspectionFindingPass(budgetDollars: number): InspectionFindingPassCheckpoint {
	const usage = emptyInspectionTurnUsage()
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
			const storedCheckpoint = { ...entry.checkpoint, pass: packLeadDecisions(entry.checkpoint.pass) }
			const bytes = encryptPrivateBytes(new TextEncoder().encode(JSON.stringify(storedCheckpoint)))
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
				? { ...checkpoint, pass: unpackLeadDecisions(checkpoint.pass) }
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
			// Confirm the previous revision under its original token before accepting this sibling's receipt.
			await interruptedWrite()
			interruptedWrite = undefined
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
			deferredPasses.delete(checkpoint.pass)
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
				deferredPasses.add(checkpoint.pass)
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

			// record what the earlier Inspections spent, and read this one's own limit
			const inheritedCents = inheritedFinderCents(previousCheckpoint, previousInspection)
			const [currentInspection] = await db
				.update(inspections)
				.set({ resumedFrom: previousInspection.id, inheritedCents })
				.where(
					and(eq(inspections.id, inspectionId), eq(inspections.status, "running"), eq(inspections.progressRevision, 0)),
				)
				.returning({ findingBudgetCents: inspections.findingBudgetCents })
			// close the requests that it left open, because one of them blocks every request of this Inspection
			await closeInterruptedInspectionAttempts(inspectionId)
			if (!previousCheckpoint) {
				return null
			}
			prepareResume(previousCheckpoint, {
				inheritedCents,
				findingBudgetCents: currentInspection?.findingBudgetCents,
			})
			await write(previousCheckpoint, 0)
			return latestCheckpoint
		},
	}
}
