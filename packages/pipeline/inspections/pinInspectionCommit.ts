// an Inspection's pin, its workflow's first activity: it reads the repository by GitHub's id, measures its module
// paths at the default branch's commit with the whole tree's sum, and stores the commit with its subject, the size, the
// module paths, the visibility, and the GitHub owner on the row. a pin that finds a pause reason pauses the Topic
// Repository and ends the Inspection failed with nothing spent. a pin tried again keeps the commit already on the row
import type { InspectionPauseReason } from "@carlnotes/contracts/inspections"
import { toInspectionWorkflowId } from "@carlnotes/contracts/inspectionWork"
import { db } from "@carlnotes/db"
import { inspections, topicRepositories } from "@carlnotes/db/schema/inspections"
import { releaseUserSpendReservation } from "@carlnotes/models/spendReservations"
import { and, eq, isNull } from "drizzle-orm"
import { createGitHubRepositoryReader } from "./githubRepositoryReader"
import { type RepositoryName, type RepositoryReader, readCommitSubjectOrNull } from "./repositoryReader"
import { failInspection } from "./startInspection"
import { pauseTopicRepository, readTopicRepositoryPauseReason } from "./topicRepositoryPause"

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
 * Pins an Inspection's commit. A pin that finds the repository archived or unavailable, the picked modules or the whole
 * repository over the limit, or the tree over 1 GB pauses the Topic Repository with its one notice, releases the
 * reservation, and ends the Inspection failed with the pause reason. Throws an error for an Inspection whose Topic was
 * deleted, which the reaper fails.
 */
export async function pinInspectionCommit({
	inspectionId,
	reader = createGitHubRepositoryReader(),
}: {
	inspectionId: string
	reader?: RepositoryReader
}): Promise<InspectionPinResult> {
	// the Inspection and its Topic Repository
	const [pinRow] = await db
		.select({
			topicId: topicRepositories.topicId,
			ownerId: inspections.ownerId,
			commitSha: inspections.commitSha,
			inspectionModulePaths: inspections.modulePaths,
			githubRepositoryId: topicRepositories.githubRepositoryId,
			githubOwner: topicRepositories.githubOwner,
			githubName: topicRepositories.githubName,
			modulePaths: topicRepositories.modulePaths,
		})
		.from(inspections)
		.innerJoin(topicRepositories, eq(topicRepositories.topicId, inspections.topicId))
		.where(and(eq(inspections.id, inspectionId), eq(inspections.status, "running")))
	if (!pinRow) {
		throw new Error(`inspection ${inspectionId} has no Topic Repository to pin`)
	}

	// a pin tried again, or started again by the reaper, keeps the commit already stored
	const { topicId, githubRepositoryId, githubOwner, githubName } = pinRow
	if (pinRow.commitSha) {
		const repository = { githubRepositoryId, githubOwner, githubName }
		return { status: "pinned", commitSha: pinRow.commitSha, repository, modulePaths: pinRow.inspectionModulePaths }
	}

	// the read as the pin's, where a pause reason pauses the Topic Repository and ends the Inspection
	const pauseRead = await readTopicRepositoryPauseReason({
		reader,
		githubRepositoryId,
		modulePaths: pinRow.modulePaths,
	})
	if (pauseRead.pauseReason) {
		const { pauseReason, inspectableBytes } = pauseRead
		await pauseTopicRepository({ topicId, pauseReason, inspectableBytes })
		await failInspection({ inspectionId, topicId, failureReason: pauseReason })
		await releaseUserSpendReservation({ userId: pinRow.ownerId, reservationId: toInspectionWorkflowId(inspectionId) })
		return { status: "paused", pauseReason }
	}

	// a renamed repository's new owner and name, its visibility, and the measured size on the Topic Repository, with
	// its workspace count
	const { repository, commitSha, measure } = pauseRead
	const repositoryFields = {
		githubOwner: repository.githubOwner,
		githubName: repository.githubName,
		repositoryVisibility: repository.visibility,
		inspectableBytes: measure.inspectableBytes,
	}
	await db
		.update(topicRepositories)
		.set({ ...repositoryFields, moduleCount: measure.modules.length })
		.where(eq(topicRepositories.topicId, topicId))

	// the commit with its subject and what the Inspection reads on its row, unless a pin under way stored a commit first
	const commitSubject = await readCommitSubjectOrNull({ reader, repository, commitSha })
	const [pinnedRow] = await db
		.update(inspections)
		.set({ ...repositoryFields, commitSha, commitSubject, modulePaths: pinRow.modulePaths })
		.where(and(eq(inspections.id, inspectionId), eq(inspections.status, "running"), isNull(inspections.commitSha)))
		.returning({ commitSha: inspections.commitSha, modulePaths: inspections.modulePaths })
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
		.select({ commitSha: inspections.commitSha, modulePaths: inspections.modulePaths })
		.from(inspections)
		.where(and(eq(inspections.id, inspectionId), eq(inspections.status, "running")))
	return pinnedRow ?? { commitSha: null, modulePaths: null }
}
