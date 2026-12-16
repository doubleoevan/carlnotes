import type { InspectionKind } from "@carlnotes/contracts/enums"
// an Inspection Repository's pause: the pause reason a read of its repository finds, the pause a read sets with the one notice
// to the owner, the clear, an editor's Check again, and the owner's notices. at an `unavailable` pause the code is no
// longer public, so the Topic turns private and the repository's snapshots are deleted
import {
	INSPECTION_SIZE_LIMIT_BYTES,
	INSPECTION_TREE_LIMIT_BYTES,
	type InspectionPauseReason,
} from "@carlnotes/contracts/inspections"
import { toTopicPath } from "@carlnotes/contracts/seo"
import { type DbTransaction, db } from "@carlnotes/db"
import { authorizedRepositoryColumns } from "@carlnotes/db/inspectionMetadata"
import { toInspectionSnapshotKeyPrefix } from "@carlnotes/db/inspectionObjectKeys"
import { githubRepositoryGrants, inspectionRepositories } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { deleteStoredObjects, listStoredObjectKeys, recordPendingObjectDeletions } from "@carlnotes/db/store"
import { releaseTopicFeaturedOrders } from "@carlnotes/db/topicFeaturedOrders"
import type { InspectionNotice } from "@carlnotes/emails/inspection-notice-email"
import { sendInspectionNoticeEmail } from "@carlnotes/emails/inspectionNoticeEmail"
import { appUrl } from "@carlnotes/server/appUrl"
import { reportError } from "@carlnotes/server/monitoring"
import { and, eq, isNotNull, isNull, ne, or } from "drizzle-orm"
import { refreshChangedTopic } from "../topicIndexing"
import { measureRepository, type RepositoryMeasure } from "./measureRepository"
import { type RepositoryMetadata, RepositoryReadError, type RepositoryReader } from "./repositoryReader"

// the pause reasons a read of the repository's metadata finds, before any measure
type RepositoryReadPauseReason = Exclude<InspectionPauseReason, "oversized">

// an Inspection Repository's repository as a read names it: GitHub's repository id and the module paths it picks
type InspectionRepositoryReadOptions = {
	reader: RepositoryReader
	inspectionKind?: InspectionKind
	githubRepositoryId: number
	modulePaths: string[] | null
}

// what a read as the pin's finds: a pause reason with the measured size if the measure found it, or the repository at
// its default branch's commit with the measure of its module paths
export type InspectionRepositoryPauseRead =
	| { pauseReason: InspectionPauseReason; inspectableBytes?: number }
	| { pauseReason: null; repository: RepositoryMetadata; commitSha: string; measure: RepositoryMeasure }

// an editor's Check again: the Topic and the reader that reads its repository
type CheckInspectionRepositoryPauseOptions = { topicId: string; reader: RepositoryReader }

// a pause to set: the Topic, its reason, and, if a measure found it, the measured size
export type PauseInspectionRepositoryOptions = {
	revokedGrant?: { id: string; generation: number }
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
	if (repository.visibility !== "public" && reader.installedRepositoryId !== repository.githubRepositoryId) {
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
 * Reads an Inspection Repository's repository as an Inspection's pin does: its metadata, its default branch's commit, and
 * the measure of its module paths at that commit. Returns the pause reason the read finds, or what it read.
 */
export async function readInspectionRepositoryPauseReason({
	reader,
	githubRepositoryId,
	modulePaths,
	inspectionKind,
}: InspectionRepositoryReadOptions): Promise<InspectionRepositoryPauseRead> {
	// the metadata, where a pause reason ends the read
	const repository = await readRepositoryOrPauseReason(reader, githubRepositoryId)
	if ("pauseReason" in repository) {
		return repository
	}

	// the measure at the default branch's commit
	const commitSha = await reader.readDefaultBranchCommit(repository)
	const measure = await measureRepository({ reader, inspectionKind, repository, commitSha, modulePaths })
	const pauseReason = toMeasurePauseReason(measure)
	return pauseReason
		? { pauseReason, inspectableBytes: measure.inspectableBytes }
		: { pauseReason: null, repository, commitSha, measure }
}

/**
 * Pauses an Inspection Repository unless it is already paused for the same reason, and sends the owner the one notice for
 * that pause. At an `unavailable` pause it also makes the Topic private and deletes the repository's snapshots.
 * Returns whether the pause was set.
 */
export async function pauseInspectionRepository({
	topicId,
	pauseReason,
	inspectableBytes,
	checkedPause,
	revokedGrant,
}: PauseInspectionRepositoryOptions): Promise<boolean> {
	// Lock in the same order as an edit. A pause and the loss of public access commit together.
	const pausedAt = new Date()
	const pendingPush = pauseReason === "unavailable" ? { firstPushAt: null, latestPushAt: null } : {}
	const { pausedInspectionRepository, previousTopic, releasedOrders, repositoryId } = await db.transaction(
		async (transaction) => {
			// lock the current topic before pausing
			const [previousTopic] = await transaction
				.select({ name: topics.name, visibility: topics.visibility, ownerId: topics.ownerId, teamId: topics.teamId })
				.from(topics)
				.where(eq(topics.id, topicId))
				.for("no key update")
			// verify the repository still matches
			if (!(await matchesRepositoryPause(transaction, { topicId, pauseReason, checkedPause, revokedGrant }))) {
				return { pausedInspectionRepository: undefined }
			}
			// save the pause
			const [pausedInspectionRepository] = await transaction
				.update(inspectionRepositories)
				.set({
					pausedAt,
					pauseReason,
					...(inspectableBytes === undefined ? {} : { inspectableBytes }),
					...pendingPush,
				})
				.where(
					and(
						eq(inspectionRepositories.topicId, topicId),
						or(isNull(inspectionRepositories.pauseReason), ne(inspectionRepositories.pauseReason, pauseReason)),
					),
				)
				.returning({
					githubRepositoryId: inspectionRepositories.githubRepositoryId,
					githubOwner: inspectionRepositories.githubOwner,
					githubName: inspectionRepositories.githubName,
					modulePaths: inspectionRepositories.modulePaths,
					inspectableBytes: inspectionRepositories.inspectableBytes,
				})

			if (pauseReason !== "unavailable" || !previousTopic) {
				return { pausedInspectionRepository }
			}

			// A retry must finish cache and snapshot cleanup even if the pause already committed.
			const repositoryId =
				pausedInspectionRepository?.githubRepositoryId ??
				(
					await transaction
						.select({ githubRepositoryId: inspectionRepositories.githubRepositoryId })
						.from(inspectionRepositories)
						.where(
							and(eq(inspectionRepositories.topicId, topicId), eq(inspectionRepositories.pauseReason, "unavailable")),
						)
				)[0]?.githubRepositoryId
			if (repositoryId === undefined) {
				return { pausedInspectionRepository }
			}
			await transaction.update(topics).set({ visibility: "private" }).where(eq(topics.id, topicId))
			const releasedOrders = await releaseTopicFeaturedOrders(topicId, transaction)
			return { pausedInspectionRepository, previousTopic, releasedOrders, repositoryId }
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
	if (!pausedInspectionRepository) {
		await cleanup
		return false
	}

	// the owner's one notice for this pause
	const notice: InspectionNotice =
		pauseReason === "oversized"
			? {
					noticeKind: "oversized",
					hasModulePaths: pausedInspectionRepository.modulePaths !== null,
					inspectableBytes: pausedInspectionRepository.inspectableBytes,
				}
			: { noticeKind: pauseReason }
	const deliveryId = `${topicId}/${crypto.randomUUID()}`
	const results = await Promise.allSettled([
		cleanup,
		sendInspectionRepositoryNotice({ ...pausedInspectionRepository, topicId, deliveryId, notice }),
	])
	for (const result of results) {
		if (result.status === "rejected") {
			throw result.reason
		}
	}
	return true
}

/**
 * An editor's Check again. Reads a paused Inspection Repository's repository as the pin does, clears the pause if no reason
 * holds, and pauses it again if another reason now holds. Returns the pause reason that remains, or null. A Topic
 * Repository that is not paused is not read.
 */
export async function checkInspectionRepositoryPause({
	topicId,
	reader,
}: CheckInspectionRepositoryPauseOptions): Promise<InspectionPauseReason | null> {
	// the Inspection Repository and its pause
	const [inspectionRepository] = await db
		.select({
			githubRepositoryId: inspectionRepositories.githubRepositoryId,
			modulePaths: authorizedRepositoryColumns.modulePaths,
			pauseReason: inspectionRepositories.pauseReason,
			pausedAt: inspectionRepositories.pausedAt,
		})
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.topicId, topicId))
	if (!inspectionRepository?.pauseReason) {
		return null
	}

	// the read, then the clear, or the pause for the reason that holds now
	const pauseRead = await readInspectionRepositoryPauseReason({ reader, ...inspectionRepository })
	if (pauseRead.pauseReason === null) {
		// Clear only the pause we checked. GitHub may have changed again while the read was in flight.
		const [cleared] = await db
			.update(inspectionRepositories)
			.set({ pausedAt: null, pauseReason: null })
			.where(
				and(
					eq(inspectionRepositories.topicId, topicId),
					eq(inspectionRepositories.pauseReason, inspectionRepository.pauseReason),
					inspectionRepository.pausedAt
						? eq(inspectionRepositories.pausedAt, inspectionRepository.pausedAt)
						: isNull(inspectionRepositories.pausedAt),
				),
			)
			.returning({ topicId: inspectionRepositories.topicId })
		// finish when the pause clears
		if (cleared) {
			return null
		}
	} else {
		// apply the checked reason
		const checkedPause = { pauseReason: inspectionRepository.pauseReason, pausedAt: inspectionRepository.pausedAt }
		if (await pauseInspectionRepository({ topicId, ...pauseRead, checkedPause })) {
			return pauseRead.pauseReason
		}
	}

	// Tell the editor which pause still applies after a concurrent change.
	const [current] = await db
		.select({ pauseReason: inspectionRepositories.pauseReason })
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.topicId, topicId))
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
type InspectionRepositoryNoticeOptions = {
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
export async function sendInspectionRepositoryNotice({
	topicId,
	githubOwner,
	githubName,
	deliveryId,
	notice,
}: InspectionRepositoryNoticeOptions): Promise<void> {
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

async function matchesRepositoryPause(
	transaction: DbTransaction,
	{ topicId, revokedGrant, checkedPause }: PauseInspectionRepositoryOptions,
): Promise<boolean> {
	// A delayed GitHub result must not replace a newer pause or undo a successful recovery.
	// A queued delivery can outlive reconnect. Lock the exact revoked generation before changing visibility.
	if (revokedGrant) {
		const [current] = await transaction
			.select({ id: githubRepositoryGrants.id })
			.from(githubRepositoryGrants)
			.innerJoin(inspectionRepositories, eq(inspectionRepositories.githubGrantId, githubRepositoryGrants.id))
			.where(
				and(
					eq(inspectionRepositories.topicId, topicId),
					eq(githubRepositoryGrants.id, revokedGrant.id),
					eq(githubRepositoryGrants.generation, revokedGrant.generation),
					isNotNull(githubRepositoryGrants.revokedAt),
				),
			)
			.for("update")
		// require the current record
		if (!current) {
			return false
		}
	}
	if (checkedPause) {
		// lock the pause before comparing it
		const [current] = await transaction
			.select({ pauseReason: inspectionRepositories.pauseReason, pausedAt: inspectionRepositories.pausedAt })
			.from(inspectionRepositories)
			.where(eq(inspectionRepositories.topicId, topicId))
			.for("no key update")
		// verify the reason and timestamp
		if (
			current?.pauseReason !== checkedPause.pauseReason ||
			current.pausedAt?.getTime() !== checkedPause.pausedAt?.getTime()
		) {
			// reject a pause that changed during the check
			return false
		}
	}
	return true
}
