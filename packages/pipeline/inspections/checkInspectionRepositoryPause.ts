import type { InspectionPauseReason } from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import {
	authorizedRepositoryColumns,
	protectedRepository,
	toRestoredTopicVisibility,
} from "@carlnotes/db/inspectionMetadata"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { topics } from "@carlnotes/db/schema/topics"
import { and, eq, isNull, sql } from "drizzle-orm"
import { refreshChangedTopic } from "../topicIndexing"
import { pauseInspectionRepository, readInspectionRepositoryPauseReason } from "./inspectionRepositoryPause"
import type { RepositoryMetadata, RepositoryReader } from "./repositoryReader"

type CheckInspectionRepositoryPauseOptions = { topicId: string; reader: RepositoryReader }

/**
 * Recheck the same pause and restore eligible sharing only after a successful read.
 */
export async function checkInspectionRepositoryPause({
	topicId,
	reader,
}: CheckInspectionRepositoryPauseOptions): Promise<InspectionPauseReason | null> {
	// Load only the pause and the metadata required to recover.
	const inspectionRepository = await loadPausedInspectionRepository(topicId)
	if (!inspectionRepository?.pauseReason) {
		return null
	}

	// Require a valid grant after deliberate removal or loss of private access.
	if (
		inspectionRepository.accessChange === "removed" ||
		(inspectionRepository.repositoryVisibility &&
			inspectionRepository.repositoryVisibility !== "public" &&
			reader.installedRepositoryId !== inspectionRepository.githubRepositoryId)
	) {
		return inspectionRepository.pauseReason
	}

	// Recheck the pause after reading the default branch.
	const repositoryCheck = await readInspectionRepositoryPauseReason({ reader, ...inspectionRepository })
	if (repositoryCheck.pauseReason === null) {
		const isPauseCleared = await clearRepositoryPause(topicId, reader, inspectionRepository, repositoryCheck.repository)
		if (isPauseCleared) {
			return null
		}
	} else {
		// Apply a different pause only if the original still holds.
		const checkedPause = { pauseReason: inspectionRepository.pauseReason, pausedAt: inspectionRepository.pausedAt }
		if (await pauseInspectionRepository({ topicId, ...repositoryCheck, checkedPause })) {
			return repositoryCheck.pauseReason
		}
	}

	// Tell the editor which pause still applies after a concurrent change.
	const [currentPause] = await db
		.select({ pauseReason: inspectionRepositories.pauseReason })
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.topicId, topicId))
	return currentPause?.pauseReason ?? null
}

// biome-ignore lint/nursery/useExplicitReturnType: infer the checked projection from Drizzle.
async function loadPausedInspectionRepository(topicId: string) {
	// the Inspection Repository and its pause
	const [inspectionRepository] = await db
		.select({
			githubRepositoryId: inspectionRepositories.githubRepositoryId,
			modulePaths: authorizedRepositoryColumns.modulePaths,
			pauseReason: inspectionRepositories.pauseReason,
			pausedAt: inspectionRepositories.pausedAt,
			inspectionKind: inspectionRepositories.inspectionKind,
			repositoryVisibility: inspectionRepositories.repositoryVisibility,
			visibilityBeforePause: inspectionRepositories.visibilityBeforePause,
			accessChange: inspectionRepositories.accessChange,
			githubGrantId: inspectionRepositories.githubGrantId,
		})
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.topicId, topicId))
	return inspectionRepository
}

async function clearRepositoryPause(
	topicId: string,
	reader: RepositoryReader,
	inspectionRepository: NonNullable<Awaited<ReturnType<typeof loadPausedInspectionRepository>>>,
	repository: RepositoryMetadata,
): Promise<boolean> {
	// Clear only the pause we checked. GitHub may have changed again while the read was in flight.
	const { pauseReason } = inspectionRepository
	if (!pauseReason) {
		return false
	}
	// Keep a public repository eligible for a later Connect GitHub after an archive or transfer.
	const { githubOwner, githubName, defaultBranch } = repository
	const hasPriorGrant =
		!!inspectionRepository.githubGrantId ||
		inspectionRepository.accessChange === "recovered" ||
		inspectionRepository.accessChange === "moved"

	// Keep Topics that have read private code private.
	const restoredTopicVisibility =
		repository.visibility === "public" && inspectionRepository.repositoryVisibility === "public"
			? toRestoredTopicVisibility(inspectionRepository)
			: null
	const scheduleResumedAt = new Date()
	const topicBeforeRecovery = await db.transaction(async (transaction) => {
		// Match the pause and its access state after the network read.
		const [previousTopic] = await transaction
			.select({ name: topics.name, visibility: topics.visibility, ownerId: topics.ownerId, teamId: topics.teamId })
			.from(topics)
			.where(eq(topics.id, topicId))
			.for("no key update")
		// Clear stale pushes and restart the calendar strictly after recovery.
		const [updatedRepository] = await transaction
			.update(inspectionRepositories)
			.set({
				pausedAt: null,
				pauseReason: null,
				nextInspectionCheckAt: scheduleResumedAt,
				scheduleResumedAt,
				visibilityBeforePause: null,
				accessChange: !reader.installedRepositoryId && hasPriorGrant ? "recovered" : null,
				firstPushAt: null,
				latestPushAt: null,
				commitCheckedAt: null,
				...protectedRepository(
					{ githubOwner, githubName, defaultBranch },
					inspectionRepository.repositoryVisibility ?? "public",
				),
				...(!reader.installedRepositoryId ? { githubGrantId: null } : {}),
			})
			.where(
				and(
					eq(inspectionRepositories.topicId, topicId),
					eq(inspectionRepositories.pauseReason, pauseReason),
					sql`${inspectionRepositories.accessChange} is not distinct from ${inspectionRepository.accessChange ?? null}`,
					inspectionRepository.pausedAt
						? eq(inspectionRepositories.pausedAt, inspectionRepository.pausedAt)
						: isNull(inspectionRepositories.pausedAt),
				),
			)
			.returning({ topicId: inspectionRepositories.topicId })
		// Restore sharing in the same transaction as the pause clear.
		if (updatedRepository && restoredTopicVisibility) {
			await transaction.update(topics).set({ visibility: restoredTopicVisibility }).where(eq(topics.id, topicId))
		}
		return updatedRepository && previousTopic
	})
	// Refresh public copies only after the transaction commits.
	if (topicBeforeRecovery && restoredTopicVisibility) {
		await refreshChangedTopic({
			previousTopic: topicBeforeRecovery,
			savedTopic: { id: topicId, name: topicBeforeRecovery.name, visibility: restoredTopicVisibility },
		})
	}
	return !!topicBeforeRecovery
}
