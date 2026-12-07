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
import { inspections, topicRepositories } from "@carlnotes/db/schema/inspections"
import { podcastEpisodes, topicVideos } from "@carlnotes/db/schema/podcast"
import { clearStatusReads } from "@carlnotes/db/statusReadCaches"
import {
	INSPECTION_RECORDING_RESERVATION_MS,
	loadUnreservedBudgetCents,
	releaseUserSpendReservation,
	replaceUserSpendReservation,
	reserveWholeUserSpend,
} from "@carlnotes/models/spendReservations"
import { and, eq } from "drizzle-orm"
import { failPodcastEpisode } from "../podcast/publishPodcastEpisode"
import { createGitHubRepositoryReader } from "./githubRepositoryReader"
import { createStoredCheckpointStore, type InspectionCheckpointStore } from "./inspectionCheckpoint"
import { readInspectionSnapshot } from "./inspectionSnapshot"
import type { RepositoryName, RepositoryReader, RepositoryTreeEntry } from "./repositoryReader"
import { failInspection, startInspectionWorkflow } from "./startInspection"

// the stages that hold the recording's reservation instead of what the reserved amount has left
const RECORDING_STAGES = new Set<InspectionStage>(["recording", "rendering"])

// a pinned Inspection as its activities read it
export type PinnedInspectionRow = {
	cost: string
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
 * Returns a pinned Inspection with its Topic Repository. Throws an error for a deleted Topic or a row with no pin.
 */
export async function loadPinnedInspection(inspectionId: string): Promise<PinnedInspectionRow> {
	// the row and its Topic Repository
	const [row] = await db
		.select({
			topicId: inspections.topicId,
			ownerId: inspections.ownerId,
			inspectionKind: inspections.inspectionKind,
			commitSha: inspections.commitSha,
			modulePaths: inspections.modulePaths,
			startedAt: inspections.startedAt,
			githubRepositoryId: topicRepositories.githubRepositoryId,
			githubOwner: topicRepositories.githubOwner,
			githubName: topicRepositories.githubName,
			visibility: inspections.repositoryVisibility,
			cost: inspections.cost,
		})
		.from(inspections)
		.innerJoin(topicRepositories, eq(topicRepositories.topicId, inspections.topicId))
		.where(eq(inspections.id, inspectionId))

	// a deleted Topic has no Topic Repository, and a row the pin never reached has no commit
	if (!row?.topicId || !row.commitSha) {
		throw new Error(`inspection ${inspectionId} has no Topic Repository or no pinned commit`)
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
	}: Pick<PinnedInspectionRow, "topicId" | "repository" | "commitSha" | "modulePaths">,
	reader: RepositoryReader = createGitHubRepositoryReader(),
): Promise<InspectionCommit> {
	const [snapshotFiles, treeEntries] = await Promise.all([
		readInspectionSnapshot({ reader, topicId, repository, commitSha, modulePaths }),
		reader.listTree(repository, commitSha),
	])
	return { snapshotFiles, treeEntries }
}

/**
 * Returns the pinned Inspection's checkpoint store, whose writes charge it against the cents its start reserved.
 */
export function toPinnedCheckpointStore(
	{ inspectionId, ownerId, topicId, commitSha, modulePaths }: PinnedInspectionRow,
	reservedCents: number,
	heartbeat?: (step: number) => void,
): InspectionCheckpointStore {
	const charge = { inspectionId, ownerId, reservedCents }
	return createStoredCheckpointStore({ topicId, commitSha, modulePaths, charge, heartbeat })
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
	// the stage, with the cost and owner the reservation reads
	const [stageRow] = await db
		.update(inspections)
		.set({ stage })
		.where(eq(inspections.id, inspectionId))
		.returning({ topicId: inspections.topicId, ownerId: inspections.ownerId, cost: inspections.cost })
	if (!stageRow) {
		return
	}

	// the reservation the stage holds: none once done
	const reservationId = toInspectionWorkflowId(inspectionId)
	const userId = stageRow.ownerId
	if (stage === "done") {
		await releaseUserSpendReservation({ userId, reservationId })
	} else if (RECORDING_STAGES.has(stage)) {
		// the recording's 1,500 cents from its stage on
		await renewInspectionRecordingReservation({ inspectionId, ownerId: userId })
	} else {
		// what the reserved amount has left before the recording
		const maxDollars = Math.max(0, reservedCents / 100 - Number(stageRow.cost))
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
 * Marks an Inspection succeeded once its podcast episode published, and stores its commit as the Topic Repository's
 * inspected commit. Clears the Topic's status read.
 */
export async function succeedInspection({ inspectionId, topicId, commitSha }: PinnedInspectionRow): Promise<void> {
	// the status and the inspected commit together
	await db.transaction(async (transaction) => {
		await transaction.update(inspections).set({ status: "succeeded" }).where(eq(inspections.id, inspectionId))
		await transaction
			.update(topicRepositories)
			.set({ inspectedCommitSha: commitSha })
			.where(eq(topicRepositories.topicId, topicId))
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
}: RestartedInspection): Promise<"restarted" | "rejected"> {
	// the Budget the workflow reads, which counts what the Inspection already spent
	const reservationId = toInspectionWorkflowId(inspectionId)
	const spentCents = Math.ceil(Number(cost) * 100)
	const reservedCents = RECORDING_STAGES.has(stage)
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
			maxDollars: (reservedCents - spentCents) / 100,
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
