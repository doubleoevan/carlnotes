// an Inspection workflow's steps outside its paid calls: the pinned row each activity reads, the commit's snapshot and
// tree, each stage with the reservation it holds, the renewal while the recording waits, the success, the failure with
// its recording, and the reaper's restart. each stage write clears the Topic's status read
import type { InspectionKind, topicVideoStatuses } from "@carlnotes/contracts/enums"
import {
	INSPECTION_RECORDING_RESERVATION_CENTS,
	type InspectionFailureReason,
	type InspectionStage,
	toInspectionReservationCents,
} from "@carlnotes/contracts/inspections"
import { toInspectionWorkflowId } from "@carlnotes/contracts/inspectionWork"
import { db } from "@carlnotes/db"
import { inspectionGrant } from "@carlnotes/db/inspectionExecution"
import { authorizedRepositoryColumns, pinnedModulePaths } from "@carlnotes/db/inspectionMetadata"
import { inspectionRepositories, inspections } from "@carlnotes/db/schema/inspections"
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
import { and, eq, sql } from "drizzle-orm"
import { failPodcastEpisode } from "../podcast/publishPodcastEpisode"
import { failInspection, startInspectionWorkflow } from "./dispatchInspection"
import { createStoredCheckpointStore, type InspectionCheckpointStore } from "./inspectionCheckpoint"
import type { InspectionRepositoryMap } from "./inspectionRepositoryMap"
import { readInspectionSnapshot } from "./inspectionSnapshot"
import { inspectionRepositoryReader } from "./installedRepositoryReader"
import { publishRepositoryTakeaways } from "./repositoryJournal"
import type { RepositoryName, RepositoryReader, RepositoryTreeEntry } from "./repositoryReader"

// the stages that hold the recording's reservation instead of what the reserved amount has left
const RECORDING_STAGES = new Set<InspectionStage>(["recording", "rendering"])

// a pinned Inspection as its activities read it
export type PinnedInspectionRow = {
	inspectionPayer?: "platform" | "customer"
	cost: string
	hasReadEvidence?: boolean
	readMode?: "full" | "incremental"
	readReasons?: string[] | null
	readAlias?: string | null
	// pin the work to the original Inspection and Topic
	inspectionId: string
	topicId: string
	ownerId: string
	inspectionKind: InspectionKind
	// the pinned commit, the module paths it reads, and when it started
	commitSha: string
	modulePaths: string[] | null
	startedAt: Date
	// the repository, with the visibility that the pin read
	repository: RepositoryName & { githubRepositoryId: number; visibility: string }
}

// the commit's snapshot of inspectable files by path, and its whole tree
export type InspectionCommit = { snapshotFiles: Map<string, string>; treeEntries: RepositoryTreeEntry[] }

/**
 * Returns a pinned Inspection with its Inspection Repository. Throws an error for a deleted Topic or a row with no pin.
 */
export async function loadPinnedInspection(inspectionId: string): Promise<PinnedInspectionRow> {
	// the row and its Inspection Repository
	const [row] = await db
		.select({
			topicId: inspections.topicId,
			ownerId: inspections.ownerId,
			inspectionKind: inspections.inspectionKind,
			commitSha: inspections.commitSha,
			modulePaths: pinnedModulePaths,
			startedAt: inspections.startedAt,
			githubRepositoryId: inspectionRepositories.githubRepositoryId,
			githubOwner: authorizedRepositoryColumns.githubOwner,
			githubName: authorizedRepositoryColumns.githubName,
			visibility: inspections.repositoryVisibility,
			cost: inspections.cost,
			hasReadEvidence: sql<boolean>`${inspections.readEvidence} is not null`,
			readMode: inspections.readMode,
			readReasons: inspections.readReasons,
			readAlias: inspections.readAlias,
			inspectionPayer: inspections.inspectionPayer,
		})
		.from(inspections)
		.innerJoin(inspectionRepositories, eq(inspectionRepositories.topicId, inspections.topicId))
		.where(eq(inspections.id, inspectionId))

	// a deleted Topic has no Inspection Repository, and a row the pin never reached has no commit
	if (!row?.topicId || !row.commitSha) {
		throw new Error(`inspection ${inspectionId} has no Inspection Repository or no pinned commit`)
	}
	const { githubRepositoryId, githubOwner, githubName, visibility, topicId, commitSha, ...pinnedFields } = row
	return {
		inspectionId,
		topicId,
		commitSha,
		...pinnedFields,
		repository: { githubRepositoryId, githubOwner, githubName, visibility },
	}
}

/**
 * Returns the pinned commit's stored snapshot and its tree listing, which the finding work, the rechecks, and the
 * comparison read.
 */
export async function readInspectionCommit(
	{
		topicId,
		repository,
		commitSha,
		modulePaths,
		inspectionKind,
	}: Pick<PinnedInspectionRow, "inspectionKind" | "topicId" | "repository" | "commitSha" | "modulePaths">,
	reader?: RepositoryReader,
): Promise<InspectionCommit> {
	reader ??= await inspectionRepositoryReader(topicId)
	const [snapshotFiles, treeEntries] = await Promise.all([
		readInspectionSnapshot({ reader, inspectionKind, topicId, repository, commitSha, modulePaths }),
		reader.listTree(repository, commitSha),
	])
	return { snapshotFiles, treeEntries }
}

/**
 * Returns the pinned Inspection's checkpoint store, whose writes charge it against the cents its start reserved.
 */
export function toPinnedCheckpointStore(
	{ inspectionId, ownerId, topicId, commitSha, modulePaths, inspectionKind }: PinnedInspectionRow,
	reservedCents: number,
	heartbeat?: (step: number) => void,
): InspectionCheckpointStore {
	const charge = { inspectionId, ownerId, reservedCents }
	return createStoredCheckpointStore({ inspectionKind, topicId, commitSha, modulePaths, charge, heartbeat })
}

/**
 * Writes an Inspection's stage and replaces its reservation: what the reserved amount has left before the recording,
 * the recording's 1,500 cents from it on, and none once the stage is done. Clears the Topic's status read.
 */
export async function writeInspectionStage({
	inspectionId,
	stage,
	reservedCents,
}: {
	inspectionId: string
	stage: InspectionStage
	reservedCents: number
}): Promise<void> {
	// A provider rejection during optional work must stop publication too.
	if (stage === "recording") {
		// a paused provider cannot start a recording
		const [paused] = await db
			.select({ reason: inspections.providerPause })
			.from(inspections)
			.where(eq(inspections.id, inspectionId))
		if (paused?.reason) {
			throw new Error("Inspection provider paused")
		}
	}
	// the stage, with the cost and owner the reservation reads
	const [stageRow] = await db.update(inspections).set({ stage }).where(eq(inspections.id, inspectionId)).returning({
		topicId: inspections.topicId,
		ownerId: inspections.ownerId,
		cost: inspections.cost,
		inspectionPayer: inspections.inspectionPayer,
		isPlatformSponsored: inspections.isPlatformSponsored,
	})
	if (!stageRow) {
		return
	}

	// the reservation the stage holds: none once done
	const reservationId = toInspectionWorkflowId(inspectionId)
	const userId = stageRow.ownerId
	if (stage === "done" || stageRow.isPlatformSponsored) {
		await releaseUserSpendReservation({ userId, reservationId })
	} else if (RECORDING_STAGES.has(stage)) {
		// the recording's 1,500 cents from its stage on
		await renewInspectionRecordingReservation({ inspectionId, ownerId: userId })
	} else {
		// what the reserved amount has left before the recording
		const maxDollars =
			stageRow.inspectionPayer === "customer"
				? INSPECTION_RECORDING_RESERVATION_CENTS / 100
				: Math.max(0, reservedCents / 100 - Number(stageRow.cost))
		await replaceUserSpendReservation({ userId, kind: "inspection", reservationId, maxDollars })
	}

	// the status read shows the new stage on the next poll
	if (stageRow.topicId) {
		await clearStatusReads("inspection", stageRow.topicId)
	}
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
	await replaceUserSpendReservation({
		userId: ownerId,
		kind: "inspection",
		reservationId: toInspectionWorkflowId(inspectionId),
		maxDollars: INSPECTION_RECORDING_RESERVATION_CENTS / 100,
		expiryMs: INSPECTION_RECORDING_RESERVATION_MS,
	})
}

/**
 * Marks an Inspection succeeded once its podcast episode published, and stores its commit as the Inspection Repository's
 * inspected commit. Clears the Topic's status read.
 */
export async function succeedInspection({ inspectionId, topicId, commitSha }: PinnedInspectionRow): Promise<void> {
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
		const [completedInspection] = await transaction
			.update(inspections)
			.set({ status: "succeeded" })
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
			})
		if (!completedInspection || completedInspection.readReasons?.includes("incomplete")) {
			return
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
			return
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
	})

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
}: {
	inspectionId: string
	failureReason: InspectionFailureReason
}): Promise<void> {
	// the row's Topic and owner
	const [row] = await db
		.select({ topicId: inspections.topicId, ownerId: inspections.ownerId, status: inspections.status })
		.from(inspections)
		.where(eq(inspections.id, inspectionId))
	if (!row) {
		return
	}

	// a running row is failed, one with no Topic as deleted, and a row that already ended keeps its status
	if (row.status === "running" && row.topicId) {
		await failInspection({ inspectionId, topicId: row.topicId, failureReason })
	} else if (row.status === "running") {
		await db
			.update(inspections)
			.set({ status: "failed", failureReason: "topicDeleted" })
			.where(eq(inspections.id, inspectionId))
	}

	// its recording fails with it, which leaves a podcast episode that ended alone
	const [recordingRow] = await db
		.select({ podcastEpisodeId: podcastEpisodes.id })
		.from(podcastEpisodes)
		.where(and(eq(podcastEpisodes.inspectionId, inspectionId), eq(podcastEpisodes.status, "recording")))
	if (recordingRow) {
		await failPodcastEpisode({ podcastEpisodeId: recordingRow.podcastEpisodeId, reason: failureReason })
	}

	// the reservation goes either way
	await releaseUserSpendReservation({ userId: row.ownerId, reservationId: toInspectionWorkflowId(inspectionId) })
}

// a running Inspection the reaper starts again: its row, its owner, its kind, the stage it reached, and what it spent
// in dollars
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
		(await reserveWholeUserSpend({
			userId: ownerId,
			kind: "inspection",
			reservationId,
			maxDollars: customerHoldCents ? INSPECTION_RECORDING_RESERVATION_CENTS / 100 : (reservedCents - spentCents) / 100,
		})) === "rejected"
	) {
		return "rejected"
	}

	// the workflow under its own id. one that does not start releases the reservation for the next sweep's try
	try {
		await startInspectionWorkflow({ inspectionId, reservedCents })
	} catch (error) {
		await releaseUserSpendReservation({ userId: ownerId, reservationId })
		throw error
	}
	return "restarted"
}
