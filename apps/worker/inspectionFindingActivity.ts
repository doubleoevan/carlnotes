import { WORKER_SHUTDOWN_FAILURE_TYPE } from "@carlnotes/contracts/scanFailure"
import { closeInterruptedInspectionAttempts } from "@carlnotes/db/inspectionModelCalls"
import { withInspectionCalls } from "@carlnotes/models/inspectionModelCalls"
import { findInspectionFindings } from "@carlnotes/pipeline/inspections/findInspectionFindings"
import type { InspectionFindingPassEnding } from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import { flushInspectionCheckpoint } from "@carlnotes/pipeline/inspections/inspectionCheckpointWriter"
import {
	readInspectionCommitPages,
	saveInspectionCommitPages,
} from "@carlnotes/pipeline/inspections/inspectionCommitPages"
import { readInspectionStep, toArchitectureAndRecheckLimitCents } from "@carlnotes/pipeline/inspections/inspectionCost"
import { loadInspectionFieldNoteTexts } from "@carlnotes/pipeline/inspections/inspectionFieldNotes"
import { beginInspectionRead, saveInspectionReadMetrics } from "@carlnotes/pipeline/inspections/inspectionMeasurements"
import { InspectionOutage } from "@carlnotes/pipeline/inspections/inspectionPassEnding"
import { recordInspectionGap, toInspectionPassResult } from "@carlnotes/pipeline/inspections/inspectionProgress"
import { retryPausedProvider } from "@carlnotes/pipeline/inspections/inspectionProviderRecovery"
import {
	loadFindingReadInputs,
	pinInspectionRead,
	pinInspectionReadSelection,
} from "@carlnotes/pipeline/inspections/inspectionReadBinding"
import { planInspectionRead, shouldUseFileNotes } from "@carlnotes/pipeline/inspections/inspectionReadEvidence"
import {
	inspectionUpdate,
	priorInspectionNotes,
	saveInspectionUpdate,
	stageInspectionEvidence,
} from "@carlnotes/pipeline/inspections/inspectionReadHistory"
import { skillReviewIdentity } from "@carlnotes/pipeline/inspections/inspectionSkillHistory"
import {
	loadPinnedInspection,
	readInspectionCommit,
	toPinnedCheckpointStore,
} from "@carlnotes/pipeline/inspections/inspectionStages"
import { inspectionRepositoryReader } from "@carlnotes/pipeline/inspections/installedRepositoryReader"
import { pinnedPackageChangeRead } from "@carlnotes/pipeline/inspections/pinnedPackageChangeRead"
import type { InspectionContext } from "@carlnotes/pipeline/inspections/readInspectionContext"
import { repositoryReadContext } from "@carlnotes/pipeline/inspections/repositoryJournalReads"
import { recordSourceReaderGap } from "@carlnotes/pipeline/inspections/sourceReaderGap"
import { staticCheckCounts } from "@carlnotes/pipeline/inspections/staticCheckCounts"
import { isInspectionStopRequested } from "@carlnotes/pipeline/inspections/stopInspection"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { ApplicationFailure, Context } from "@temporalio/activity"
import { runWithHeartbeat } from "./activityHeartbeat"
import { SHUTDOWN_GRACE_MS, workerStopSignal } from "./temporalWorkers"
import type { InspectionActivityInput } from "./workflows/runInspectionActivities"

// how long a stopping worker tries to close the requests that it interrupted
const CLOSE_INTERRUPTED_REQUESTS_TIMEOUT_MS = 10_000

/**
 * Runs the finding pass from its checkpoint, then the architecture read, heartbeating the pass's step. An attempt that
 * the worker's shutdown cut short fails with the worker shutdown type and its attempt number, so the workflow schedules
 * it again.
 */
export async function findInspectionFindingsActivity({
	inspectionId,
	reservedCents,
	context: activityInputContext,
	useFileNotes,
	outageWaitMs,
}: InspectionActivityInput & { context: InspectionContext; useFileNotes?: boolean }): Promise<
	InspectionFindingPassEnding | ReturnType<typeof toInspectionPassResult>
> {
	// send only the checkpoint step with each heartbeat
	let checkpointStep = 0
	const pinnedInspection = await loadPinnedInspection(inspectionId)
	const isDurable = pinnedInspection.progressRevision != null
	const inspectionContext = !isDurable
		? activityInputContext
		: ((await readInspectionStep<InspectionContext>(inspectionId, "context")) ?? activityInputContext)
	// track the last completed step without exposing source text.
	const checkpointStore = toPinnedCheckpointStore(pinnedInspection, reservedCents, (savedCheckpointStep) => {
		checkpointStep = savedCheckpointStep
	})

	// restore the pass fields on this row and limit later work without reading the repository again
	const inspectionAttemptContext = inspectionAttempt.getStore()
	if (inspectionAttemptContext) {
		inspectionAttemptContext.durable = pinnedInspection.progressRevision != null
	}
	// restore the cursor before requesting any paid work.
	let activityContext: Context | undefined
	try {
		await prepareFindingDispatch({ inspectionId, isDurable, outageWaitMs })
		const storedCheckpoint = await checkpointStore.read()
		// skip the source read when all required results survived.
		if (
			storedCheckpoint?.pass.ending &&
			storedCheckpoint.architecture &&
			canReuseInspectionRead(pinnedInspection.hasReadEvidence, storedCheckpoint.pass.ending.status)
		) {
			// compare saved and charged costs before estimating the remaining budget
			const { pass: findingPass, architecture: inspectionArchitecture } = storedCheckpoint
			const savedCostDollars = findingPass.spentDollars + inspectionContext.costDollars
			const chargedCostDollars =
				Number(pinnedInspection.cost) -
				inspectionArchitecture.dollars -
				(storedCheckpoint.rechecks?.spentDollars ?? 0) -
				(storedCheckpoint.guidanceDollars ?? 0)
			// lower the architecture read's shared limit to what the reservation leaves, and return the pass's ending
			const inspectionLimitCents = toArchitectureAndRecheckLimitCents({
				inspectionKind: pinnedInspection.inspectionKind,
				reservedCents,
				spentCents: Math.ceil(Math.max(savedCostDollars, chargedCostDollars) * 100),
			})
			const sharedLimitDollars = Math.min(inspectionArchitecture.sharedLimitDollars, inspectionLimitCents / 100)
			await checkpointStore.write(
				{ ...storedCheckpoint, architecture: { ...inspectionArchitecture, sharedLimitDollars } },
				0,
			)
			return pinnedInspection.progressRevision == null
				? storedCheckpoint.pass.ending.status
				: toInspectionPassResult(inspectionId, await checkpointStore.read(), storedCheckpoint.pass.ending.status)
		}

		// keep the heartbeat active while loading the snapshot and field notes
		activityContext = Context.current()
		return await runWithHeartbeat(
			async (activityAbortSignal) => {
				activityAbortSignal.throwIfAborted()

				// reserve the attempt before either read can fail or finish out of order
				const inspectionReadMetrics: Record<string, number> = {}
				const readAttemptNumber = await beginInspectionRead(inspectionId).catch(() => undefined)
				try {
					activityAbortSignal.throwIfAborted()

					// time snapshot I/O independently of the concurrent field notes read
					const snapshotStartedAtMs = performance.now()
					const [{ snapshotFiles, designerFiles, treeEntries, skillFiles }, fieldNotes] = await Promise.all([
						(async () => {
							const storedCommit =
								pinnedInspection.progressRevision != null ? await readInspectionCommitPages(pinnedInspection) : null
							if (storedCommit) {
								return storedCommit
							}
							// use the pinned source only for the first successful attempt.
							let missingPaths: string[] = []
							const commit = await readInspectionCommit(pinnedInspection, undefined, (paths) => {
								missingPaths = paths
							})
							if (pinnedInspection.progressRevision != null) {
								if (missingPaths.length) {
									await recordInspectionGap(inspectionId, { reason: "reader", items: missingPaths })
								}
								// keep the selected inputs available independently of the snapshot.
								await saveInspectionCommitPages(pinnedInspection, commit)
							}
							return commit
						})().then((inspectionSnapshot) => {
							inspectionReadMetrics.snapshotMs = Math.round(performance.now() - snapshotStartedAtMs)
							return inspectionSnapshot
						}),
						loadInspectionFieldNoteTexts(pinnedInspection.topicId).catch(async (error) => {
							if (pinnedInspection.progressRevision == null) {
								throw error
							}
							await recordInspectionGap(inspectionId, { reason: "context" })
							return []
						}),
					])

					// capture the plan before starting the finding pass. an older Inspection records no gap, so its read stops on
					// a source reader failure
					const unreadPaths: string[] = []
					const inspectionReadPlan = await planInspectionRead({
						onUnread: pinnedInspection.progressRevision != null ? (paths) => unreadPaths.push(...paths) : undefined,
						metrics: inspectionReadMetrics,
						signal: activityAbortSignal,
						...pinnedInspection,
						reader: await inspectionRepositoryReader(pinnedInspection.topicId),
						snapshotFiles,
						designerFiles,
						treeEntries,
						ownerFull: pinnedInspection.readReasons?.includes("owner") ?? false,
					})
					// collect the last read's map once the plan lets go of the map. the map is not in memory while the pass runs
					Bun.gc(true)
					await recordSourceReaderGap(pinnedInspection, unreadPaths, inspectionReadPlan.readerFailure)
					await saveInspectionReadMetrics(inspectionId, readAttemptNumber, inspectionReadMetrics).catch(() => {})
					// Bind unquoted starts before the first dispatch.
					await pinInspectionRead(pinnedInspection, inspectionReadPlan)
					// pin an incremental selection before the first finding step. a read that lost its baseline reads the pinned one
					await pinInspectionReadSelection(pinnedInspection, inspectionReadPlan)
					const findingReadInputs = await loadFindingReadInputs(
						pinnedInspection,
						inspectionReadPlan,
						storedCheckpoint?.pass.step,
					)
					if (findingReadInputs.isBaselineLost) {
						await recordInspectionGap(inspectionId, { reason: "baseline" })
					}
					// load the repository context for this read
					const repositoryReadContextResult = await repositoryReadContext(
						pinnedInspection.topicId,
						pinnedInspection.ownerId,
						inspectionReadPlan.map,
						"read",
					).catch(async (error) => {
						if (pinnedInspection.progressRevision == null || activityAbortSignal.aborted) {
							throw error
						}
						await recordInspectionGap(inspectionId, { reason: "context" })
						return { lines: [], rejectedPaths: new Set<string>(), rankScope: undefined }
					})
					inspectionReadPlan.rejectedPaths = repositoryReadContextResult.rejectedPaths

					// use the selected model for both ranking and its cache key
					const findInspectionFindingsResult = await staticCheckCounts.run(inspectionReadMetrics, () =>
						withInspectionCalls(inspectionId, "finder", async () => {
							const packageChangeRead =
								pinnedInspection.inspectionKind === "upgrades"
									? await pinnedPackageChangeRead({
											pinned: pinnedInspection,
											commit: { snapshotFiles, treeEntries },
											journalScope:
												repositoryReadContextResult.rankScope &&
												JSON.stringify([
													repositoryReadContextResult.rankScope,
													inspectionReadPlan.inspectionPayer,
													inspectionReadPlan.aiModelAlias,
												]),
										})
									: undefined
							activityAbortSignal.throwIfAborted()
							return findInspectionFindings({
								skillSource: {
									identity: skillReviewIdentity(
										pinnedInspection.ownerId,
										pinnedInspection.topicId,
										pinnedInspection.repository.githubRepositoryId,
										inspectionReadPlan,
									),
									metadata: skillFiles ?? new Map(),
								},
								useFileNotes:
									!!useFileNotes &&
									shouldUseFileNotes(inspectionReadPlan, findingReadInputs.readMode) &&
									isDurable &&
									pinnedInspection.findingBudgetCents != null,
								pinned: pinnedInspection,
								prior: inspectionReadPlan.prior,
								packageChangeRead,
								repository: pinnedInspection.repository,
								chargedDollars: Number(pinnedInspection.cost),
								scopedReads: pinnedInspection.findingBudgetCents != null,
								findingBudgetCents: pinnedInspection.findingBudgetCents,
								stopRequested:
									pinnedInspection.findingBudgetCents != null ? () => isFindingStopRequested(inspectionId) : undefined,

								readMode: findingReadInputs.readMode,
								shouldRestartFullRead: findingReadInputs.shouldRestartFullRead,
								excerpts: findingReadInputs.excerpts,
								selectedPaths: findingReadInputs.selectedPaths,
								inspectionKind: pinnedInspection.inspectionKind,
								snapshotFiles,
								sourceRead: inspectionReadPlan,
								treeEntries,
								context: inspectionContext,
								fieldNotes: [
									...fieldNotes,
									...repositoryReadContextResult.lines,
									...priorInspectionNotes(inspectionReadPlan),
								],
								modulePaths: pinnedInspection.modulePaths,
								reservedCents,
								checkpointStore,
								signal: activityAbortSignal,
							})
						}),
					)

					// stage the evidence only after a completed pass that kept its baseline and read a map
					if (
						findInspectionFindingsResult.passEnding === "finished" &&
						!findingReadInputs.isBaselineLost &&
						!inspectionReadPlan.readerFailure
					) {
						await saveInspectionUpdate(checkpointStore, inspectionUpdate(inspectionReadPlan))
						await stageInspectionEvidence(pinnedInspection, inspectionReadPlan, findInspectionFindingsResult)
					}
					// return a durable Inspection's stored progress
					if (pinnedInspection.progressRevision != null) {
						const progress = await checkpointStore.read()
						return toInspectionPassResult(inspectionId, progress, findInspectionFindingsResult.passEnding)
					}
					return findInspectionFindingsResult.passEnding
				} finally {
					// preserve any measurements even when the pass fails
					await saveInspectionReadMetrics(inspectionId, readAttemptNumber, inspectionReadMetrics).catch(() => {})
				}
			},
			{ toHeartbeatDetails: () => ({ step: checkpointStep }) },
		)
	} catch (findingActivityError) {
		// preserve the attempt number for a worker shutdown retry
		if (isWorkerStopping(activityContext)) {
			throw ApplicationFailure.create({
				message: "the worker shut down during the finding pass",
				type: WORKER_SHUTDOWN_FAILURE_TYPE,
				nonRetryable: true,
				details: [activityContext.info.attempt],
			})
		}
		if (isProviderOutage(findingActivityError, isDurable)) {
			// return only the suspended revision to Temporal.
			const progress = await checkpointStore.read()
			return toInspectionPassResult(inspectionId, progress, "outage")
		}
		throw findingActivityError
	} finally {
		// Await the final write even on the shutdown path.
		await flushInspectionCheckpoint(
			checkpointStore.flush,
			activityContext?.cancellationSignal,
			SHUTDOWN_GRACE_MS - 1000,
		)
		await closeInterruptedRequests({ inspectionId, isDurable, activityContext })
	}
}

type PrepareFindingDispatchOptions = Pick<InspectionActivityInput, "inspectionId" | "outageWaitMs"> & {
	isDurable: boolean
}

// wait for a paused provider, then close the requests that a stopped worker left open
async function prepareFindingDispatch({
	inspectionId,
	isDurable,
	outageWaitMs,
}: PrepareFindingDispatchOptions): Promise<void> {
	await retryPausedProvider(inspectionId, outageWaitMs)
	if (isDurable) {
		await closeInterruptedInspectionAttempts(inspectionId)
	}
}

type CloseInterruptedRequestsOptions = {
	inspectionId: string
	isDurable: boolean
	activityContext: Context | undefined
}

// close the requests that a stopping worker interrupted, so that any other worker can send them again. the next worker
// closes what this write misses
async function closeInterruptedRequests({
	inspectionId,
	isDurable,
	activityContext,
}: CloseInterruptedRequestsOptions): Promise<void> {
	if (!isDurable || !isWorkerStopping(activityContext)) {
		return
	}
	// write outside the cancelled attempt, which refuses every query
	const deadline = Date.now() + CLOSE_INTERRUPTED_REQUESTS_TIMEOUT_MS
	const attemptContext = { rates: {}, metrics: {}, ...inspectionAttempt.getStore(), signal: undefined, deadline }
	await inspectionAttempt.run(attemptContext, () => closeInterruptedInspectionAttempts(inspectionId)).catch(() => {})
}

// check the owner's Stop before a request. a worker that is told to stop ends the attempt instead
async function isFindingStopRequested(inspectionId: string): Promise<boolean> {
	workerStopSignal().throwIfAborted()
	return isInspectionStopRequested(inspectionId)
}

function isWorkerStopping(activityContext: Context | undefined): activityContext is Context {
	return !!activityContext && (!!activityContext.cancellationDetails?.workerShutdown || workerStopSignal().aborted)
}

function isProviderOutage(error: unknown, durable: boolean): boolean {
	return (
		error instanceof InspectionOutage ||
		(durable && /provider (paused|unavailable)|payer unavailable|route rejected/.test(String(error)))
	)
}

function canReuseInspectionRead(hasEvidence: boolean | undefined, ending: InspectionFindingPassEnding): boolean {
	return hasEvidence !== false || ending !== "finished"
}
