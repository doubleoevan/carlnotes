// an Inspection's pin, its workflow's first activity: it reads the repository by GitHub's id, measures its module
// paths at the default branch's commit with the whole tree's sum, and stores the commit with its subject, the size, the
// module paths, the visibility, and the GitHub owner on the row. a pin that finds a pause reason pauses the Topic
// Repository and ends the Inspection failed with nothing spent. a pin tried again keeps the commit already on the row, and
// a pin after an interrupted full read stores that read's commit
import type { InspectionPauseReason } from "@carlnotes/contracts/inspections"
import { toInspectionWorkflowId } from "@carlnotes/contracts/inspectionWork"
import { db } from "@carlnotes/db"
import {
	authorizedRepositoryColumns,
	pinnedModulePaths,
	protectedModules,
	protectedRepository,
} from "@carlnotes/db/inspectionMetadata"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspections } from "@carlnotes/db/schema/inspections"
import { releaseUserSpendReservation } from "@carlnotes/models/spendReservations"
import { retryOperation } from "@carlnotes/server/inspectionRetry"
import { and, eq, isNull, sql } from "drizzle-orm"
import { failInspection } from "./dispatchInspection"
import { pauseInspectionRepository, readInspectionRepositoryPauseReason } from "./inspectionRepositoryPause"
import { findInterruptedInspection } from "./inspectionResumeSource"
import { inspectionRepositoryReader } from "./installedRepositoryReader"
import { measureRepository } from "./measureRepository"
import { type RepositoryName, type RepositoryReader, readCommitSubjectOrNull } from "./repositoryReader"

// a pinned Inspection: its commit, its repository as pinned, and the module paths it reads, null for the whole one
type PinnedInspection = {
	status: "pinned"
	commitSha: string
	repository: RepositoryName & { githubRepositoryId: number }
	modulePaths: string[] | null
}

// a pin's result: the pinned Inspection, or the pause that ended it
export type InspectionPinResult = PinnedInspection | { status: "paused"; pauseReason: InspectionPauseReason }

/**
 * Pin a usable repository and record omitted files alongside the selected size.
 * Pause archived or unavailable repositories and release their reservation.
 */
export async function pinInspectionCommit({
	inspectionId,
	reader,
}: {
	inspectionId: string
	reader?: RepositoryReader
}): Promise<InspectionPinResult> {
	// the Inspection and its Inspection Repository
	const [pinRow] = await db
		.select({
			topicId: inspectionRepositories.topicId,
			billedUserId: inspections.billedUserId,
			inspectionKind: inspections.inspectionKind,
			commitSha: inspections.commitSha,
			inspectionModulePaths: pinnedModulePaths,
			confirmedCommitSha: inspections.confirmedCommitSha,
			githubRepositoryId: inspectionRepositories.githubRepositoryId,
			githubOwner: authorizedRepositoryColumns.githubOwner,
			githubName: authorizedRepositoryColumns.githubName,
			modulePaths: authorizedRepositoryColumns.modulePaths,
		})
		.from(inspections)
		.innerJoin(inspectionRepositories, eq(inspectionRepositories.topicId, inspections.topicId))
		.where(and(eq(inspections.id, inspectionId), eq(inspections.status, "running")))
	if (!pinRow) {
		throw new Error(`inspection ${inspectionId} has no Inspection Repository to pin`)
	}

	// a pin tried again, or started again by the reaper, keeps the commit already stored
	const { topicId, githubRepositoryId, githubOwner, githubName } = pinRow
	reader ??= await inspectionRepositoryReader(topicId)
	if (pinRow.commitSha) {
		const repository = { githubRepositoryId, githubOwner, githubName }
		return { status: "pinned", commitSha: pinRow.commitSha, repository, modulePaths: pinRow.inspectionModulePaths }
	}

	// the read as the pin's, where a pause reason pauses the Inspection Repository and ends the Inspection
	const pauseRead = await readInspectionRepositoryPauseReason({
		reader,
		githubRepositoryId,
		modulePaths: pinRow.modulePaths,
		inspectionKind: pinRow.inspectionKind,
	})
	if (pauseRead.pauseReason) {
		const { pauseReason, inspectableBytes } = pauseRead
		await pauseInspectionRepository({ topicId, pauseReason, inspectableBytes })
		await failInspection({ inspectionId, topicId, failureReason: pauseReason })
		await retryOperation({
			boundary: "reservation",
			operation: "release",
			run: () =>
				releaseUserSpendReservation({
					userId: pinRow.billedUserId,
					reservationId: toInspectionWorkflowId(inspectionId),
				}),
		})
		return { status: "paused", pauseReason }
	}

	// continue an interrupted full read on its own commit, where its saved verdicts still hold
	const { repository } = pauseRead
	const repositoryFields = {
		githubOwner: repository.visibility === "public" ? repository.githubOwner : "selected",
		repositoryVisibility: repository.visibility,
	}
	const { inspectionKind, modulePaths } = pinRow
	const interruptedInspection = await findInterruptedInspection({ inspectionId, modulePaths, ...repositoryFields })
	const commitSha = interruptedInspection?.commitSha ?? pauseRead.commitSha

	// refuse any other commit than the one of the confirmed estimate, unless an interrupted read goes on
	if (!interruptedInspection && pinRow.confirmedCommitSha && pinRow.confirmedCommitSha !== commitSha) {
		throw new Error("The branch changed after the inspection estimate")
	}
	const measure = interruptedInspection
		? await measureRepository({ reader, inspectionKind, repository, commitSha, modulePaths })
		: pauseRead.measure

	// a renamed repository's new owner and name, its visibility, and the measured size on the Inspection Repository, with
	// its workspace count
	await db
		.update(inspectionRepositories)
		.set({
			...repositoryFields,
			inspectableBytes: measure.inspectableBytes,
			...protectedRepository(
				{
					githubOwner: repository.githubOwner,
					githubName: repository.githubName,
					defaultBranch: repository.defaultBranch,
				},
				repository.visibility,
			),
			...protectedModules(pinRow.modulePaths, repository.visibility),
			moduleCount: measure.modules.length,
		})
		.where(eq(inspectionRepositories.topicId, topicId))

	// the commit with its subject and what the Inspection reads on its row, unless a pin under way stored a commit first
	const commitSubject = await readCommitSubjectOrNull({ reader, repository, commitSha })
	const [pinnedRow] = await db
		.update(inspections)
		.set({
			...repositoryFields,
			inspectableBytes: measure.inspectableBytes,
			...skippedFiles(measure.skipCounts),
			commitSha,
			commitSubject,
			...(measure.omittedPaths?.length
				? { reportGaps: [{ reason: "size" as const, items: measure.omittedPaths }] }
				: {}),
			// plan the same full read as the interrupted Inspection did
			readReasons: interruptedInspection?.readReasons?.filter((readReason) => readReason !== "incomplete"),
			...protectedModules(pinRow.modulePaths, repository.visibility),
		})
		.where(
			and(
				eq(inspections.id, inspectionId),
				eq(inspections.status, "running"),
				eq(inspections.topicId, topicId),
				isNull(inspections.commitSha),
			),
		)
		.returning({ commitSha: inspections.commitSha, modulePaths: pinnedModulePaths })
	const pinned = pinnedRow ?? (await loadPinnedCommit(inspectionId))

	// the pinned commit, read from the pin that stored it
	const pinnedRepository = {
		githubRepositoryId,
		githubOwner: repository.githubOwner,
		githubName: repository.githubName,
	}
	if (!pinned.commitSha) {
		throw new Error(`inspection ${inspectionId} is no longer running`)
	}
	const pinnedCommitSha = pinned.commitSha
	return { status: "pinned", commitSha: pinnedCommitSha, repository: pinnedRepository, modulePaths: pinned.modulePaths }
}

// the commit and module paths that another pin stored first
async function loadPinnedCommit(
	inspectionId: string,
): Promise<{ commitSha: string | null; modulePaths: string[] | null }> {
	const [pinnedRow] = await db
		.select({ commitSha: inspections.commitSha, modulePaths: pinnedModulePaths })
		.from(inspections)
		.where(and(eq(inspections.id, inspectionId), eq(inspections.status, "running")))
	return pinnedRow ?? { commitSha: null, modulePaths: null }
}

// Persist only counts for intentional exclusions.
function skippedFiles(counts?: Record<string, number>): { recoveryMetrics?: ReturnType<typeof sql> } {
	if (!counts) {
		return {}
	}
	const metrics = Object.fromEntries(Object.entries(counts).map(([group, count]) => [`skipped_${group}`, count]))
	return {
		recoveryMetrics: sql`coalesce(${inspections.recoveryMetrics},'{}'::jsonb) || ${JSON.stringify(metrics)}::jsonb`,
	}
}
