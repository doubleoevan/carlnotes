import type { InspectionKind, topicVideoStatuses } from "@carlnotes/contracts/enums"
import {
	INSPECTION_RECORDING_RESERVATION_CENTS,
	type InspectionFailureReason,
	type InspectionStage,
	toInspectionReservationCents,
} from "@carlnotes/contracts/inspections"
import { toInspectionWorkflowId } from "@carlnotes/contracts/inspectionWork"
import { type DbTransaction, db } from "@carlnotes/db"
import { inspectionGrant } from "@carlnotes/db/inspectionExecution"
import { inspectionRepositories, inspectionSteps, inspections } from "@carlnotes/db/schema/inspections"
import { podcastEpisodes, topicVideos } from "@carlnotes/db/schema/podcast"
import { topics } from "@carlnotes/db/schema/topics"
import { clearStatusReads } from "@carlnotes/db/statusReadCaches"
import {
	INSPECTION_RECORDING_RESERVATION_MS,
	loadUnreservedBudgetCents,
	releaseUserSpendReservation,
	replaceUserSpendReservation,
	reserveWholeUserSpend,
} from "@carlnotes/models/spendReservations"
import { trackBotEvent } from "@carlnotes/server/analytics"
import { retryOperation } from "@carlnotes/server/inspectionRetry"
import { recordInspectionMeasurements } from "@carlnotes/server/monitoringTracing"
import { and, eq, lt, or, sql } from "drizzle-orm"
import { failPodcastEpisode } from "../podcast/publishPodcastEpisode"
import { failInspection, startInspectionWorkflow } from "./dispatchInspection"
import { closeInspectionStage } from "./inspectionMeasurements"
import type { InspectionRepositoryMap } from "./inspectionRepositoryMap"
import type { PinnedInspectionRow } from "./pinnedInspection"
import { publishRepositoryTakeaways } from "./repositoryJournal"

export {
	type InspectionCommit,
	loadPinnedInspection,
	type PinnedInspectionRow,
	readInspectionCommit,
	toPinnedCheckpointStore,
} from "./pinnedInspection"

// the stages that hold the recording's reservation instead of what the reserved amount has left
const RECORDING_STAGES = new Set<InspectionStage>(["recording", "rendering"])

/**
 * Writes an Inspection's stage and replaces its reservation: what the reserved amount has left before the recording,
 * the recording's 1,500 cents from it on, and none once the stage is done. Clears the Topic's status read.
 */
export async function writeInspectionStage(options: InspectionStageOptions): Promise<void> {
	await updateInspectionStage(options)
}

type InspectionStageOptions = {
	inspectionId: string
	stage: InspectionStage
	isDurable?: boolean
	reservedCents: number
}

const MEDIA_CLEANUP_STEP = "media:cleanup"

// Retain the right to retry an abandoned recording only for the close that won the conditional update.
export const pendingMediaCleanup = sql<boolean>`${inspections.stage}='done' and exists (
	select 1 from ${inspectionSteps} where ${inspectionSteps.inspectionId}=${inspections.id} and ${inspectionSteps.stepKey}=${MEDIA_CLEANUP_STEP}
)`

async function updateInspectionStage(
	{ inspectionId, stage: inspectionStage, isDurable, reservedCents }: InspectionStageOptions,
	staleBefore?: Date,
): Promise<boolean> {
	// keep the original workflow compatible while separating recording from report success.
	await checkRecordingStage(inspectionId, inspectionStage, isDurable)

	// the stage, with the cost and owner the reservation reads
	const saveStage = async (
		handle: typeof db | DbTransaction,
	): Promise<
		Pick<
			typeof inspections.$inferSelect,
			"stageDurationsMs" | "topicId" | "ownerId" | "cost" | "inspectionPayer" | "isPlatformSponsored"
		>[]
	> =>
		handle
			.update(inspections)
			.set({
				...(isDurable && inspectionStage === "pinning"
					? { progressRevision: sql`coalesce(${inspections.progressRevision},0)` }
					: {}),
				stage: inspectionStage,
				stageDurationsMs:
					inspectionStage === "done"
						? sql`case when ${inspections.stage}='done' then ${inspections.stageDurationsMs} else ${closeInspectionStage(inspectionStage)} end`
						: closeInspectionStage(inspectionStage),
			})

			// prevent delayed attempts from reopening closed work and allow rendering after publication
			.where(
				and(
					eq(inspections.id, inspectionId),
					writableInspectionStage(inspectionStage, isDurable),
					staleBefore
						? or(
								and(sql`${inspections.stage} in ('recording','rendering')`, lt(inspections.updatedAt, staleBefore)),
								pendingMediaCleanup,
							)
						: undefined,
				),
			)
			.returning({
				stageDurationsMs: inspections.stageDurationsMs,
				topicId: inspections.topicId,
				ownerId: inspections.ownerId,
				cost: inspections.cost,
				inspectionPayer: inspections.inspectionPayer,
				isPlatformSponsored: inspections.isPlatformSponsored,
			})
	// Commit ownership of outstanding cleanup before attempting any external effects.
	const [inspectionStageRow] = staleBefore
		? await db.transaction(async (transaction) => {
				const updatedStages = await saveStage(transaction)
				const topicId = updatedStages[0]?.topicId
				// keep one cleanup marker across lost acknowledgements
				if (topicId) {
					await transaction
						.insert(inspectionSteps)
						.values({ inspectionId, topicId, stepKey: MEDIA_CLEANUP_STEP, revision: 0 })
						.onConflictDoNothing()
				}
				// return the rows that won the stage update
				return updatedStages
			})
		: await saveStage(db)
	if (!inspectionStageRow) {
		return false
	}

	recordInspectionMeasurements(inspectionStageRow.stageDurationsMs ?? {})

	// the reservation the stage holds: none once done
	const reservationId = toInspectionWorkflowId(inspectionId)
	const userId = inspectionStageRow.ownerId
	if (inspectionStage === "done" || inspectionStageRow.isPlatformSponsored) {
		await retryOperation({
			boundary: "reservation",
			operation: "releaseUserSpendReservation",
			run: () => releaseUserSpendReservation({ userId, reservationId }),
		})
	} else if (RECORDING_STAGES.has(inspectionStage)) {
		// the recording's 1,500 cents from its stage on
		await renewInspectionRecordingReservation({ inspectionId, ownerId: userId })
	} else {
		// what the reserved amount has left before the recording
		const maxDollars =
			inspectionStageRow.inspectionPayer === "customer"
				? INSPECTION_RECORDING_RESERVATION_CENTS / 100
				: Math.max(0, reservedCents / 100 - Number(inspectionStageRow.cost))
		await retryOperation({
			boundary: "reservation",
			operation: "replaceUserSpendReservation",
			run: () => replaceUserSpendReservation({ userId, kind: "inspection", reservationId, maxDollars }),
		})
	}

	// report a successful start after reservation renewal, including retries
	if (inspectionStage === "pinning") {
		trackBotEvent("inspection_started", "worker", { entryPoint: "worker", inspectionId })
	}

	// the status read shows the new stage on the next poll
	if (inspectionStageRow.topicId) {
		await clearStatusReads("inspection", inspectionStageRow.topicId)
	}
	return true
}

/**
 * Holds the recording's 1,500 cents for another 12 hours, which each ask of the recording's wait renews.
 */
export async function renewInspectionRecordingReservation({
	inspectionId,
	ownerId,
}: {
	inspectionId: string
	ownerId: string
}): Promise<void> {
	await retryOperation({
		boundary: "reservation",
		operation: "replaceUserSpendReservation",
		run: () =>
			replaceUserSpendReservation({
				userId: ownerId,
				kind: "inspection",
				reservationId: toInspectionWorkflowId(inspectionId),
				maxDollars: INSPECTION_RECORDING_RESERVATION_CENTS / 100,
				expiryMs: INSPECTION_RECORDING_RESERVATION_MS,
			}),
	})
}

/**
 * Marks an Inspection succeeded once its podcast episode published, and stores its commit as the Inspection Repository's
 * inspected commit. Clears the Topic's status read.
 */
export async function succeedInspection({ inspectionId, topicId, commitSha }: PinnedInspectionRow): Promise<void> {
	let hasPublishedInspection = false
	let stageDurationsMs: Record<string, number> | null | undefined
	// the status and the inspected commit together
	await db.transaction(async (transaction) => {
		// publishing takeaways references this Topic. use the same lock order as Topic deletion
		const [lockedTopic] = await transaction
			.select({ id: topics.id })
			.from(topics)
			.where(eq(topics.id, topicId))
			.for("key share")
		if (!lockedTopic) {
			return
		}

		// a stale completion cannot publish evidence for a detached Inspection
		const completedInspection = await publishInspectionStatus(transaction, { inspectionId, topicId, commitSha })
		stageDurationsMs = completedInspection?.durations
		hasPublishedInspection = Boolean(completedInspection)
	})

	if (hasPublishedInspection) {
		recordInspectionMeasurements(stageDurationsMs ?? {})
		trackBotEvent("inspection_succeeded", "worker", { entryPoint: "worker", inspectionId })
	}
	// the status read shows the success on the next poll
	await clearStatusReads("inspection", topicId)
}

/**
 * Returns the status of the topic video of an Inspection's podcast episode, or null while it has none.
 */
export async function readInspectionTopicVideoStatus(
	inspectionId: string,
): Promise<(typeof topicVideoStatuses)[number] | null> {
	const [videoRow] = await db
		.select({ status: topicVideos.status })
		.from(podcastEpisodes)
		.innerJoin(topicVideos, eq(topicVideos.podcastEpisodeId, podcastEpisodes.id))
		.where(eq(podcastEpisodes.inspectionId, inspectionId))
	return videoRow?.status ?? null
}

/**
 * Marks a running Inspection failed with its reason, keeping the stage it reached, fails its podcast episode if it is
 * still recording, and releases its reservation. An Inspection whose Topic was deleted is failed with that reason.
 */
export async function endFailedInspection({
	inspectionId,
	failureReason,
	staleBefore,
}: {
	staleBefore?: Date
	inspectionId: string
	failureReason: InspectionFailureReason
}): Promise<void> {
	// the row's Topic and owner
	const [inspectionRow] = await db
		.select({ topicId: inspections.topicId, ownerId: inspections.ownerId, status: inspections.status })
		.from(inspections)
		.where(eq(inspections.id, inspectionId))
	if (!inspectionRow || (staleBefore && inspectionRow.status !== "succeeded")) {
		return
	}

	// Leave the reservation and recording to the winner if another writer protected this read.
	if (inspectionRow.status === "running") {
		const isFailureRecorded = inspectionRow.topicId
			? await failInspection({ inspectionId, topicId: inspectionRow.topicId, failureReason })
			: await failDetachedInspection(inspectionId)
		if (!isFailureRecorded) {
			return
		}
	}

	// close email or rendering after cancellation without changing a published result
	if (inspectionRow.status === "succeeded") {
		const isMediaStageClosed = await updateInspectionStage(
			{ inspectionId, stage: "done", reservedCents: 0 },
			staleBefore,
		)
		if (!isMediaStageClosed) {
			return
		}
	}

	// its recording fails with it, which leaves a podcast episode that ended alone
	const [recordingRow] = await db
		.select({ podcastEpisodeId: podcastEpisodes.id })
		.from(podcastEpisodes)
		.where(and(eq(podcastEpisodes.inspectionId, inspectionId), eq(podcastEpisodes.status, "recording")))
	if (recordingRow) {
		await failPodcastEpisode({ podcastEpisodeId: recordingRow.podcastEpisodeId, reason: failureReason })
	}

	// Acknowledge stale cleanup only after both the reservation and episode have closed.
	if (staleBefore) {
		await db
			.delete(inspectionSteps)
			.where(and(eq(inspectionSteps.inspectionId, inspectionId), eq(inspectionSteps.stepKey, MEDIA_CLEANUP_STEP)))
	}
	// A successful report already released its reservation in the conditional stage update.
	if (inspectionRow.status === "succeeded") {
		return
	}
	// release the failed Inspection’s reservation
	await retryOperation({
		boundary: "reservation",
		operation: "releaseUserSpendReservation",
		run: () =>
			releaseUserSpendReservation({
				userId: inspectionRow.ownerId,
				reservationId: toInspectionWorkflowId(inspectionId),
			}),
	})
}

// a running Inspection the reaper starts again: its row, its owner, its kind, the stage it reached, and what it spent
// in dollars
async function failDetachedInspection(inspectionId: string): Promise<boolean> {
	// close the last stage of an inspection whose topic was deleted
	const [detachedInspectionRow] = await db
		.update(inspections)
		.set({ status: "failed", failureReason: "topicDeleted", stageDurationsMs: closeInspectionStage() })
		.where(and(eq(inspections.id, inspectionId), eq(inspections.status, "running")))
		.returning({ durations: inspections.stageDurationsMs })

	if (!detachedInspectionRow) {
		return false
	}
	// Track the detached row only after this writer closed it.
	recordInspectionMeasurements(detachedInspectionRow.durations ?? {})
	trackBotEvent("inspection_failed", "worker", { entryPoint: "worker", inspectionId, reason: "topicDeleted" })
	return true
}

type RestartedInspection = {
	customerHoldCents?: number
	inspectionId: string
	ownerId: string
	inspectionKind: InspectionKind
	stage: InspectionStage
	cost: string
}

/**
 * Starts a running Inspection's workflow again under its own id, so it resumes what its row, snapshot, and checkpoint
 * stored, and returns "rejected" without a start if its Budget has nothing left. Its reservation expired with its
 * workflow, so the restart holds the recording's reservation from that stage on, and before it what the Budget has
 * left: the lower of the kind's reservation and what it spent plus what the owner has left unreserved. A workflow that
 * does not start releases the reservation and throws.
 */
export async function restartInspection({
	inspectionId,
	ownerId,
	inspectionKind,
	stage,
	cost,
	customerHoldCents,
}: RestartedInspection): Promise<"restarted" | "rejected"> {
	// the Budget the workflow reads, which counts what the Inspection already spent
	const reservationId = toInspectionWorkflowId(inspectionId)
	const spentCents = Math.ceil(Number(cost) * 100)
	// An own-key restart must still own the same grant and can reserve only media on the platform.
	if (customerHoldCents) {
		const grant = await inspectionGrant(inspectionId)
		if (!grant || grant.ownerId !== ownerId || grant.monthlyLimitCents < customerHoldCents) {
			return "rejected"
		}
	}
	// customer coverage and platform reservations use different ceilings
	const reservedCents = customerHoldCents
		? customerHoldCents + INSPECTION_RECORDING_RESERVATION_CENTS
		: RECORDING_STAGES.has(stage)
			? spentCents
			: Math.min(toInspectionReservationCents(inspectionKind), spentCents + (await loadUnreservedBudgetCents(ownerId)))

	// the reservation: the recording's from its stage on, and what the Budget has left before it
	if (RECORDING_STAGES.has(stage)) {
		await renewInspectionRecordingReservation({ inspectionId, ownerId })
	} else if (
		reservedCents <= spentCents ||
		(await retryOperation({
			boundary: "reservation",
			operation: "hold",
			run: () =>
				reserveWholeUserSpend({
					userId: ownerId,
					kind: "inspection",
					reservationId,
					maxDollars: customerHoldCents
						? INSPECTION_RECORDING_RESERVATION_CENTS / 100
						: (reservedCents - spentCents) / 100,
				}),
		})) === "rejected"
	) {
		return "rejected"
	}

	// the workflow under its own id. one that does not start releases the reservation for the next sweep's try
	try {
		await startInspectionWorkflow({ inspectionId, reservedCents })
	} catch (error) {
		await retryOperation({
			boundary: "reservation",
			operation: "releaseUserSpendReservation",
			run: () => releaseUserSpendReservation({ userId: ownerId, reservationId }),
		})
		throw error
	}
	return "restarted"
}

/** Closes a report inside the transaction that publishes its findings. */
export async function publishInspectionStatus(
	transaction: DbTransaction,
	{
		inspectionId,
		topicId,
		commitSha,
		isDurable,
		interrupted,
	}: { inspectionId: string; topicId: string; commitSha: string; isDurable?: boolean; interrupted?: boolean },
): Promise<{ durations: Record<string, number> | null } | undefined> {
	const [completedInspection] = await transaction
		.update(inspections)
		.set({
			status: "succeeded",
			...(isDurable
				? { stage: "recording" as const, emailState: interrupted ? ("report" as const) : ("waiting" as const) }
				: {}),
			stageDurationsMs: closeInspectionStage(),
		})
		.where(
			and(
				eq(inspections.id, inspectionId),
				eq(inspections.status, "running"),
				eq(inspections.topicId, topicId),
				eq(inspections.commitSha, commitSha),
			),
		)
		.returning({
			inspectionPackageChanges: inspections.inspectionPackageChanges,
			readReasons: inspections.readReasons,
			readEvidence: inspections.readEvidence,
			durations: inspections.stageDurationsMs,
		})
	if (!completedInspection || completedInspection.readReasons?.includes("incomplete")) {
		return completedInspection
	}
	// A partial package read can publish findings but cannot advance the baseline or retire prior evidence.
	if (completedInspection.inspectionPackageChanges?.incomplete) {
		await transaction
			.update(inspections)
			.set({
				readEvidence: null,
				readReasons: [...(completedInspection.readReasons ?? []), "incomplete"],
			})
			.where(and(eq(inspections.id, inspectionId), eq(inspections.topicId, topicId)))
		return completedInspection
	}
	const evidence = completedInspection.readEvidence as { map?: InspectionRepositoryMap } | null
	if (evidence?.map) {
		await publishRepositoryTakeaways(
			transaction,
			topicId,
			commitSha,
			evidence.map,
			completedInspection.inspectionPackageChanges?.rows ?? null,
		)
	}
	await transaction
		.update(inspectionRepositories)
		.set({
			inspectedCommitSha: commitSha,
			...(completedInspection.readEvidence ? { readBaseline: completedInspection.readEvidence } : {}),
		})
		.where(eq(inspectionRepositories.topicId, topicId))
	return completedInspection
}

// allow a replay of the final release without reopening media work
function writableInspectionStage(stage: InspectionStage, isDurable?: boolean): ReturnType<typeof and> {
	if (stage === "done") {
		return and(eq(inspections.status, "succeeded"), sql`${inspections.stage} in ('recording','rendering','done')`)
	}
	if (stage === "rendering") {
		return and(eq(inspections.status, "succeeded"), sql`${inspections.stage} in ('recording','rendering')`)
	}
	// keep an older recording attempt from overwriting a later rendering stage
	if (isDurable && stage === "recording") {
		return and(eq(inspections.status, "succeeded"), eq(inspections.stage, "recording"))
	}
	return eq(inspections.status, "running")
}

async function checkRecordingStage(
	inspectionId: string,
	inspectionStage: InspectionStage,
	isDurable?: boolean,
): Promise<void> {
	if (!isDurable && inspectionStage === "recording") {
		// a paused provider cannot start a recording
		const [paused] = await db
			.select({ reason: inspections.providerPause })
			.from(inspections)
			.where(eq(inspections.id, inspectionId))
		// leave a paused legacy recording on its original failure path.
		if (paused?.reason) {
			throw new Error("Inspection provider paused")
		}
	}
}
