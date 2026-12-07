// a Topic Repository's pause: the pause reason a read of its repository finds, the pause a read sets with the one notice
// to the owner, the clear, an editor's Check again, and the owner's notices. at an `unavailable` pause the code is no
// longer public, so the Topic turns private and the repository's snapshots are deleted
import {
	INSPECTION_SIZE_LIMIT_BYTES,
	INSPECTION_TREE_LIMIT_BYTES,
	type InspectionPauseReason,
} from "@carlnotes/contracts/inspections"
import { toTopicPath } from "@carlnotes/contracts/seo"
import { db } from "@carlnotes/db"
import { toInspectionSnapshotKeyPrefix } from "@carlnotes/db/inspectionObjectKeys"
import { topicRepositories } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { deleteStoredObjects, listStoredObjectKeys, recordPendingObjectDeletions } from "@carlnotes/db/store"
import { releaseTopicFeaturedOrders } from "@carlnotes/db/topicFeaturedOrders"
import type { InspectionNotice } from "@carlnotes/emails/inspection-notice-email"
import { sendInspectionNoticeEmail } from "@carlnotes/emails/inspectionNoticeEmail"
import { appUrl } from "@carlnotes/server/appUrl"
import { reportError } from "@carlnotes/server/monitoring"
import { and, eq, isNull, ne, or } from "drizzle-orm"
import { refreshChangedTopic } from "../topicIndexing"
import { measureRepository, type RepositoryMeasure } from "./measureRepository"
import { type RepositoryMetadata, RepositoryReadError, type RepositoryReader } from "./repositoryReader"

// the pause reasons a read of the repository's metadata finds, before any measure
type RepositoryReadPauseReason = Exclude<InspectionPauseReason, "oversized">

// a Topic Repository's repository as a read names it: GitHub's repository id and the module paths it picks
type TopicRepositoryReadOptions = { reader: RepositoryReader; githubRepositoryId: number; modulePaths: string[] | null }

// what a read as the pin's finds: a pause reason with the measured size if the measure found it, or the repository at
// its default branch's commit with the measure of its module paths
export type TopicRepositoryPauseRead =
	| { pauseReason: InspectionPauseReason; inspectableBytes?: number }
	| { pauseReason: null; repository: RepositoryMetadata; commitSha: string; measure: RepositoryMeasure }

// an editor's Check again: the Topic and the reader that reads its repository
type CheckTopicRepositoryPauseOptions = { topicId: string; reader: RepositoryReader }

// a pause to set: the Topic, its reason, and, if a measure found it, the measured size
export type PauseTopicRepositoryOptions = {
	checkedPause?: { pauseReason: InspectionPauseReason; pausedAt: Date | null }
	topicId: string
	pauseReason: InspectionPauseReason
	inspectableBytes?: number
}

/**
 * Reads a repository by GitHub's repository id and returns its metadata, or the pause reason the read finds:
 * `unavailable` for a repository that is not found, which a private one and a deleted one both read as, or that is not
 * public, and `archived` for an archived one. Any other failed read throws an error.
 */
export async function readRepositoryOrPauseReason(
	reader: RepositoryReader,
	githubRepositoryId: number,
): Promise<RepositoryMetadata | { pauseReason: RepositoryReadPauseReason }> {
	// the read, where not found is unavailable
	let repository: RepositoryMetadata
	try {
		repository = await reader.readRepositoryById(githubRepositoryId)
	} catch (error) {
		// a private repository and a deleted one both read as not found
		if (error instanceof RepositoryReadError && error.failure === "notFound") {
			return { pauseReason: "unavailable" }
		}
		throw error
	}

	// a repository that is no longer public, then an archived one
	if (repository.visibility !== "public") {
		return { pauseReason: "unavailable" }
	}
	return repository.isArchived ? { pauseReason: "archived" } : repository
}

/**
 * Returns `oversized` for a measure whose tree is over 1 GB or whose measured size is over the inspection size limit,
 * or null.
 */
export function toMeasurePauseReason({
	inspectableBytes,
	treeBytes,
}: Pick<RepositoryMeasure, "inspectableBytes" | "treeBytes">): "oversized" | null {
	const isOversized = treeBytes > INSPECTION_TREE_LIMIT_BYTES || inspectableBytes > INSPECTION_SIZE_LIMIT_BYTES
	return isOversized ? "oversized" : null
}

/**
 * Reads a Topic Repository's repository as an Inspection's pin does: its metadata, its default branch's commit, and
 * the measure of its module paths at that commit. Returns the pause reason the read finds, or what it read.
 */
export async function readTopicRepositoryPauseReason({
	reader,
	githubRepositoryId,
	modulePaths,
}: TopicRepositoryReadOptions): Promise<TopicRepositoryPauseRead> {
	// the metadata, where a pause reason ends the read
	const repository = await readRepositoryOrPauseReason(reader, githubRepositoryId)
	if ("pauseReason" in repository) {
		return repository
	}

	// the measure at the default branch's commit
	const commitSha = await reader.readDefaultBranchCommit(repository)
	const measure = await measureRepository({ reader, repository, commitSha, modulePaths })
	const pauseReason = toMeasurePauseReason(measure)
	return pauseReason
		? { pauseReason, inspectableBytes: measure.inspectableBytes }
		: { pauseReason: null, repository, commitSha, measure }
}

/**
 * Pauses a Topic Repository unless it is already paused for the same reason, and sends the owner the one notice for
 * that pause. At an `unavailable` pause it also makes the Topic private and deletes the repository's snapshots.
 * Returns whether the pause was set.
 */
export async function pauseTopicRepository({
	topicId,
	pauseReason,
	inspectableBytes,
	checkedPause,
}: PauseTopicRepositoryOptions): Promise<boolean> {
	// Lock in the same order as an edit. A pause and the loss of public access commit together.
	const pausedAt = new Date()
	const { pausedTopicRepository, previousTopic, releasedOrders, repositoryId } = await db.transaction(
		async (transaction) => {
			const [previousTopic] = await transaction
				.select({ name: topics.name, visibility: topics.visibility, ownerId: topics.ownerId, teamId: topics.teamId })
				.from(topics)
				.where(eq(topics.id, topicId))
				.for("no key update")
			// A delayed GitHub result must not replace a newer pause or undo a successful recovery.
			if (checkedPause) {
				const [current] = await transaction
					.select({ pauseReason: topicRepositories.pauseReason, pausedAt: topicRepositories.pausedAt })
					.from(topicRepositories)
					.where(eq(topicRepositories.topicId, topicId))
					.for("no key update")
				if (
					current?.pauseReason !== checkedPause.pauseReason ||
					current.pausedAt?.getTime() !== checkedPause.pausedAt?.getTime()
				) {
					return { pausedTopicRepository: undefined }
				}
			}
			const [pausedTopicRepository] = await transaction
				.update(topicRepositories)
				.set({ pausedAt, pauseReason, ...(inspectableBytes === undefined ? {} : { inspectableBytes }) })
				.where(
					and(
						eq(topicRepositories.topicId, topicId),
						or(isNull(topicRepositories.pauseReason), ne(topicRepositories.pauseReason, pauseReason)),
					),
				)
				.returning({
					githubRepositoryId: topicRepositories.githubRepositoryId,
					githubOwner: topicRepositories.githubOwner,
					githubName: topicRepositories.githubName,
					modulePaths: topicRepositories.modulePaths,
					inspectableBytes: topicRepositories.inspectableBytes,
				})

			if (pauseReason !== "unavailable" || !previousTopic) {
				return { pausedTopicRepository }
			}

			// A retry must finish cache and snapshot cleanup even if the pause already committed.
			const repositoryId =
				pausedTopicRepository?.githubRepositoryId ??
				(
					await transaction
						.select({ githubRepositoryId: topicRepositories.githubRepositoryId })
						.from(topicRepositories)
						.where(and(eq(topicRepositories.topicId, topicId), eq(topicRepositories.pauseReason, "unavailable")))
				)[0]?.githubRepositoryId
			if (repositoryId === undefined) {
				return { pausedTopicRepository }
			}
			await transaction.update(topics).set({ visibility: "private" }).where(eq(topics.id, topicId))
			const releasedOrders = await releaseTopicFeaturedOrders(topicId, transaction)
			return { pausedTopicRepository, previousTopic, releasedOrders, repositoryId }
		},
	)
	// Start the owner's notice independently of cache and snapshot cleanup. A purge failure cannot suppress it.
	const cleanup =
		previousTopic && repositoryId !== undefined
			? Promise.all([
					refreshChangedTopic({
						savedTopic: { id: topicId, name: previousTopic.name, visibility: "private" },
						previousTopic,
						// A previous attempt may have committed the privacy change before its purge failed.
						shouldPurgePublicCopies: true,
						...releasedOrders,
					}),
					deleteRepositorySnapshots(repositoryId),
				])
			: Promise.resolve()
	if (!pausedTopicRepository) {
		await cleanup
		return false
	}

	// the owner's one notice for this pause
	const notice: InspectionNotice =
		pauseReason === "oversized"
			? {
					noticeKind: "oversized",
					hasModulePaths: pausedTopicRepository.modulePaths !== null,
					inspectableBytes: pausedTopicRepository.inspectableBytes,
				}
			: { noticeKind: pauseReason }
	const deliveryId = `${topicId}/${crypto.randomUUID()}`
	const results = await Promise.allSettled([
		cleanup,
		sendTopicRepositoryNotice({ ...pausedTopicRepository, topicId, deliveryId, notice }),
	])
	for (const result of results) {
		if (result.status === "rejected") {
			throw result.reason
		}
	}
	return true
}

/**
 * An editor's Check again. Reads a paused Topic Repository's repository as the pin does, clears the pause if no reason
 * holds, and pauses it again if another reason now holds. Returns the pause reason that remains, or null. A Topic
 * Repository that is not paused is not read.
 */
export async function checkTopicRepositoryPause({
	topicId,
	reader,
}: CheckTopicRepositoryPauseOptions): Promise<InspectionPauseReason | null> {
	// the Topic Repository and its pause
	const [topicRepository] = await db
		.select({
			githubRepositoryId: topicRepositories.githubRepositoryId,
			modulePaths: topicRepositories.modulePaths,
			pauseReason: topicRepositories.pauseReason,
			pausedAt: topicRepositories.pausedAt,
		})
		.from(topicRepositories)
		.where(eq(topicRepositories.topicId, topicId))
	if (!topicRepository?.pauseReason) {
		return null
	}

	// the read, then the clear, or the pause for the reason that holds now
	const pauseRead = await readTopicRepositoryPauseReason({ reader, ...topicRepository })
	if (pauseRead.pauseReason === null) {
		// Clear only the pause we checked. GitHub may have changed again while the read was in flight.
		const [cleared] = await db
			.update(topicRepositories)
			.set({ pausedAt: null, pauseReason: null })
			.where(
				and(
					eq(topicRepositories.topicId, topicId),
					eq(topicRepositories.pauseReason, topicRepository.pauseReason),
					topicRepository.pausedAt
						? eq(topicRepositories.pausedAt, topicRepository.pausedAt)
						: isNull(topicRepositories.pausedAt),
				),
			)
			.returning({ topicId: topicRepositories.topicId })
		if (cleared) {
			return null
		}
	} else {
		const checkedPause = { pauseReason: topicRepository.pauseReason, pausedAt: topicRepository.pausedAt }
		if (await pauseTopicRepository({ topicId, ...pauseRead, checkedPause })) {
			return pauseRead.pauseReason
		}
	}

	// Tell the editor which pause still applies after a concurrent change.
	const [current] = await db
		.select({ pauseReason: topicRepositories.pauseReason })
		.from(topicRepositories)
		.where(eq(topicRepositories.topicId, topicId))
	return current?.pauseReason ?? null
}

/**
 * Deletes every snapshot of a repository. Each key is recorded as pending first, so a failed delete is tried again.
 */
async function deleteRepositorySnapshots(githubRepositoryId: number): Promise<void> {
	const snapshotKeys = await listStoredObjectKeys(toInspectionSnapshotKeyPrefix(githubRepositoryId))
	await recordPendingObjectDeletions({ handle: db, objectKeys: snapshotKeys })
	await deleteStoredObjects(snapshotKeys)
}

// a notice: the Topic, the repository, the id that names this one notice, and what the notice says
type TopicRepositoryNoticeOptions = {
	topicId: string
	githubOwner: string
	githubName: string
	deliveryId: string
	notice: InspectionNotice
}

/**
 * Sends the owner an inspection notice under a delivery id that names what it reports, a pause or a month's skipped
 * scheduled Inspection, so a retry sends no second copy and the next one sends its own.
 */
export async function sendTopicRepositoryNotice({
	topicId,
	githubOwner,
	githubName,
	deliveryId,
	notice,
}: TopicRepositoryNoticeOptions): Promise<void> {
	// the Topic's name and its owner's address
	const [topicOwner] = await db
		.select({ topicName: topics.name, email: users.email })
		.from(topics)
		.innerJoin(users, eq(users.id, topics.ownerId))
		.where(eq(topics.id, topicId))
	if (!topicOwner) {
		return
	}

	// the notice, to the owner alone
	const sendResult = await sendInspectionNoticeEmail({
		deliveryId,
		to: topicOwner.email,
		githubOwner,
		githubName,
		topicUrl: `${appUrl()}${toTopicPath({ id: topicId, name: topicOwner.topicName })}`,
		notice,
	})

	// A failed notice is reported once. The transaction already recorded this month's notification.
	if (sendResult.outcome !== "accepted") {
		reportError(new Error(`the inspection notice was not sent: ${sendResult.outcome}`), "inspection", { topicId })
	}
}
