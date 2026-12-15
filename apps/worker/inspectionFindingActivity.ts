import { WORKER_SHUTDOWN_FAILURE_TYPE } from "@carlnotes/contracts/scanFailure"
import { withInspectionCalls } from "@carlnotes/models/inspectionModelCalls"
import { findInspectionFindings } from "@carlnotes/pipeline/inspections/findInspectionFindings"
import type { InspectionFindingPassEnding } from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import { toArchitectureAndRecheckLimitCents } from "@carlnotes/pipeline/inspections/inspectionCost"
import { loadInspectionFieldNoteTexts } from "@carlnotes/pipeline/inspections/inspectionFieldNotes"
import { beginInspectionRead, saveInspectionReadMetrics } from "@carlnotes/pipeline/inspections/inspectionMeasurements"
import {
	inspectionUpdate,
	planInspectionRead,
	priorInspectionNotes,
	saveInspectionUpdate,
	stageInspectionEvidence,
} from "@carlnotes/pipeline/inspections/inspectionReadEvidence"
import {
	loadPinnedInspection,
	readInspectionCommit,
	toPinnedCheckpointStore,
} from "@carlnotes/pipeline/inspections/inspectionStages"
import { inspectionRepositoryReader } from "@carlnotes/pipeline/inspections/installedRepositoryReader"
import { pinnedPackageChangeRead } from "@carlnotes/pipeline/inspections/pinnedPackageChangeRead"
import type { InspectionContext } from "@carlnotes/pipeline/inspections/readInspectionContext"
import { repositoryReadContext } from "@carlnotes/pipeline/inspections/repositoryJournalReads"
import { staticCheckCounts } from "@carlnotes/pipeline/inspections/staticCheckCounts"
import { ApplicationFailure, Context } from "@temporalio/activity"
import { runWithHeartbeat } from "./activityHeartbeat"
import type { InspectionActivityInput } from "./workflows/runInspectionActivities"

/**
 * Runs the finding pass from its checkpoint, then the architecture read, heartbeating the pass's step. An attempt that
 * the worker's shutdown cut short fails with the worker shutdown type and its attempt number, so the workflow schedules
 * it again.
 */
export async function findInspectionFindingsActivity({
	inspectionId,
	reservedCents,
	context: inspectionContext,
}: InspectionActivityInput & { context: InspectionContext }): Promise<InspectionFindingPassEnding> {
	// send only the checkpoint step with each heartbeat
	let checkpointStep = 0
	const pinnedInspection = await loadPinnedInspection(inspectionId)
	const checkpointStore = toPinnedCheckpointStore(pinnedInspection, reservedCents, (savedCheckpointStep) => {
		checkpointStep = savedCheckpointStep
	})

	// restore the pass fields on this row and limit later work without reading the repository again
	const storedCheckpoint = await checkpointStore.read()
	if (
		storedCheckpoint?.pass.ending &&
		storedCheckpoint.architecture &&
		(pinnedInspection.hasReadEvidence !== false || storedCheckpoint.pass.ending.status !== "finished")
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
		return storedCheckpoint.pass.ending.status
	}

	// track cancellation while reading the pinned commit
	const activityContext = Context.current()
	try {
		// keep the heartbeat active while loading the snapshot and field notes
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
					const [{ snapshotFiles, treeEntries }, fieldNotes] = await Promise.all([
						readInspectionCommit(pinnedInspection).then((inspectionSnapshot) => {
							inspectionReadMetrics.snapshotMs = Math.round(performance.now() - snapshotStartedAtMs)
							return inspectionSnapshot
						}),
						loadInspectionFieldNoteTexts(pinnedInspection.topicId),
					])

					// capture the plan before starting the finding pass
					const inspectionReadPlan = await planInspectionRead({
						metrics: inspectionReadMetrics,
						signal: activityAbortSignal,
						...pinnedInspection,
						reader: await inspectionRepositoryReader(pinnedInspection.topicId),
						snapshotFiles,
						ownerFull: pinnedInspection.readReasons?.includes("owner") ?? false,
					})
					await saveInspectionReadMetrics(inspectionId, readAttemptNumber, inspectionReadMetrics).catch(() => {})
					// verify the read still matches the pinned estimate
					if (
						pinnedInspection.readAlias &&
						(inspectionReadPlan.aiModelAlias !== pinnedInspection.readAlias ||
							inspectionReadPlan.decision.mode !== pinnedInspection.readMode)
					) {
						throw new Error("Inspection estimate changed")
					}
					// load the repository context for this read
					const repositoryReadContextResult = await repositoryReadContext(
						pinnedInspection.topicId,
						pinnedInspection.ownerId,
						inspectionReadPlan.map,
						"read",
					)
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
								packageChangeRead,
								chargedDollars: Number(pinnedInspection.cost),
								readMode: inspectionReadPlan.decision.mode,
								selectedPaths:
									inspectionReadPlan.decision.mode === "incremental" ? inspectionReadPlan.decision.paths : undefined,
								inspectionKind: pinnedInspection.inspectionKind,
								snapshotFiles,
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

					// stage the evidence only after a completed pass
					if (findInspectionFindingsResult.passEnding === "finished") {
						await saveInspectionUpdate(checkpointStore, inspectionUpdate(inspectionReadPlan))
						await stageInspectionEvidence(
							pinnedInspection,
							inspectionReadPlan,
							findInspectionFindingsResult.architecture,
						)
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
		if (activityContext.cancellationDetails?.workerShutdown) {
			throw ApplicationFailure.create({
				message: "the worker shut down during the finding pass",
				type: WORKER_SHUTDOWN_FAILURE_TYPE,
				nonRetryable: true,
				details: [activityContext.info.attempt],
			})
		}
		throw findingActivityError
	}
}
