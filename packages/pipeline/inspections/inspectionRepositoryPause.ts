import type { InspectionKind } from "@carlnotes/contracts/enums"
// Keep visibility, snapshot cleanup and the owner's notice consistent with the verified cause.
import type { InspectionPauseReason } from "@carlnotes/contracts/inspections"
import { toTopicPath } from "@carlnotes/contracts/seo"
import { type DbTransaction, db } from "@carlnotes/db"
import { retireFileNotes } from "@carlnotes/db/inspectionFileNotes"
import { toInspectionSnapshotKeyPrefix, toInspectionTopicSnapshotKeyPrefix } from "@carlnotes/db/inspectionObjectKeys"
import { githubRepositoryGrants, inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { deleteStoredObjects, listStoredObjectKeys, recordPendingObjectDeletions } from "@carlnotes/db/store"
import { releaseTopicFeaturedOrders } from "@carlnotes/db/topicFeaturedOrders"
import type { InspectionNotice } from "@carlnotes/emails/inspection-notice-email"
import { sendInspectionNoticeEmail } from "@carlnotes/emails/inspectionNoticeEmail"
import { appUrl } from "@carlnotes/server/appUrl"
import { reportError } from "@carlnotes/server/monitoring"
import { and, eq, isNotNull, isNull, ne, or, sql } from "drizzle-orm"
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

// a pause to set: the Topic, its reason, and, if a measure found it, the measured size
export type PauseInspectionRepositoryOptions = {
	accessLoss?: "lost" | "private" | "deleted" | "unavailable"
	revokedGrant?: {
		id: string
		generation: number
		accessChange: typeof inspectionRepositories.$inferSelect.accessChange
	}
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
	return { pauseReason: null, repository, commitSha, measure }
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
	accessLoss,
	revokedGrant,
}: PauseInspectionRepositoryOptions): Promise<boolean> {
	// Lock in the same order as an edit. A pause and the loss of public access commit together.
	const pausedAt = new Date()
	const pauseUpdates = toRepositoryPauseUpdates(pauseReason, revokedGrant, accessLoss)
	const { pausedInspectionRepository, previousTopic, releasedOrders, repositoryId } = await db.transaction(
		async (transaction) => {
			// Lock the grant, Topic and pause in reconnect order.
			const previousTopic = await lockPauseTopic(transaction, { topicId, pauseReason, revokedGrant, checkedPause })
			if (!previousTopic) {
				return { pausedInspectionRepository: undefined }
			}
			// save the pause
			const [pausedInspectionRepository] = await transaction
				.update(inspectionRepositories)
				.set({
					pausedAt,
					pauseReason,
					...(inspectableBytes === undefined ? {} : { inspectableBytes }),
					...pauseUpdates,
					...(pauseReason === "unavailable"
						? {
								visibilityBeforePause: sql`coalesce(${inspectionRepositories.visibilityBeforePause}, ${previousTopic.visibility})`,
							}
						: {}),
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

			// Update the reason or detach an archived grant without sending a second pause notice.
			if (!pausedInspectionRepository && revokedGrant) {
				await transaction
					.update(inspectionRepositories)
					.set(pauseUpdates)
					.where(eq(inspectionRepositories.topicId, topicId))
			}
			// Preserve visibility and snapshots for other pause reasons.
			if (pauseReason !== "unavailable") {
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
					deleteRepositorySnapshots(repositoryId, accessLoss === "lost" ? topicId : undefined),
				])
			: Promise.resolve()
	if (!pausedInspectionRepository) {
		await cleanup
		return false
	}

	// the owner's one notice for this pause
	const notice = toRepositoryPauseNotice(pauseReason, accessLoss, pausedInspectionRepository)
	const deliveryId = `${topicId}/${crypto.randomUUID()}`
	await Promise.all([
		cleanup,
		sendInspectionRepositoryNotice({ ...pausedInspectionRepository, topicId, deliveryId, notice }),
	])
	return true
}

function toRepositoryPauseUpdates(
	pauseReason: InspectionPauseReason,
	revokedGrant: PauseInspectionRepositoryOptions["revokedGrant"],
	accessLoss: PauseInspectionRepositoryOptions["accessLoss"],
): Partial<typeof inspectionRepositories.$inferInsert> {
	if (!revokedGrant && pauseReason !== "unavailable") {
		return {}
	}
	return {
		firstPushAt: null,
		latestPushAt: null,
		...(pauseReason === "unavailable" ? { accessChange: accessLoss ?? "unavailable" } : {}),
		...(revokedGrant && pauseReason === "archived" ? { githubGrantId: null, accessChange: "recovered" } : {}),
	}
}

function toRepositoryPauseNotice(
	pauseReason: InspectionPauseReason,
	accessLoss: PauseInspectionRepositoryOptions["accessLoss"],
	pausedInspectionRepository: { modulePaths: string[] | null; inspectableBytes: number },
): InspectionNotice {
	return pauseReason === "oversized"
		? {
				noticeKind: "oversized",
				hasModulePaths: pausedInspectionRepository.modulePaths !== null,
				inspectableBytes: pausedInspectionRepository.inspectableBytes,
			}
		: { noticeKind: accessLoss ?? pauseReason }
}

/**
 * Limit private grant cleanup to this Topic and retry any failed object deletions.
 */
async function deleteRepositorySnapshots(githubRepositoryId: number, privateTopicId?: string): Promise<void> {
	const snapshotKeyPrefix = privateTopicId
		? toInspectionTopicSnapshotKeyPrefix(githubRepositoryId, privateTopicId)
		: toInspectionSnapshotKeyPrefix(githubRepositoryId)
	// Revoke a private Topic even when its object listing is empty.
	if (privateTopicId) {
		await retireFileNotes(db, { topicId: privateTopicId })
	}
	// Unlink every affected snapshot before deletion.
	const snapshotKeys = await listStoredObjectKeys(snapshotKeyPrefix)
	await retireFileNotes(db, { keys: snapshotKeys })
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
 * Give the owner one notice per change or budget skip using a stable delivery id.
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

	// Keep the delivery queued for a transient failure on a public access change.
	if (sendResult.outcome === "retryable" && (notice.noticeKind === "moved" || notice.noticeKind === "removed")) {
		throw new Error("Retry the GitHub access notice")
	}
	// Report other failures once.
	if (sendResult.outcome !== "accepted") {
		reportError(new Error(`the inspection notice was not sent: ${sendResult.outcome}`), "inspection", { topicId })
	}
}

async function lockPauseTopic(
	transaction: DbTransaction,
	pauseOptions: PauseInspectionRepositoryOptions,
): Promise<Pick<typeof topics.$inferSelect, "name" | "visibility" | "ownerId" | "teamId"> | undefined> {
	if (pauseOptions.revokedGrant) {
		// Serialize with grant replacement before locking the Topic or its repository.
		await transaction
			.select({ id: githubRepositoryGrants.id })
			.from(githubRepositoryGrants)
			.where(eq(githubRepositoryGrants.id, pauseOptions.revokedGrant.id))
			.for("update")
	}
	// Recheck the reason under the Topic lock before changing visibility.
	const [previousTopic] = await transaction
		.select({ name: topics.name, visibility: topics.visibility, ownerId: topics.ownerId, teamId: topics.teamId })
		.from(topics)
		.where(eq(topics.id, pauseOptions.topicId))
		.for("no key update")
	// Reject a stale result from Check again.
	if (!(await matchesRepositoryPause(transaction, pauseOptions))) {
		return undefined
	}
	return previousTopic
}

async function matchesRepositoryPause(
	transaction: DbTransaction,
	{ topicId, revokedGrant, checkedPause }: PauseInspectionRepositoryOptions,
): Promise<boolean> {
	// A delayed GitHub result must not replace a newer pause or undo a successful recovery.
	// A queued delivery can outlive reconnect. Lock the exact revoked generation before changing visibility.
	if (revokedGrant) {
		const [matchingGrant] = await transaction
			.select({ id: githubRepositoryGrants.id })
			.from(githubRepositoryGrants)
			.innerJoin(inspectionRepositories, eq(inspectionRepositories.githubGrantId, githubRepositoryGrants.id))
			.where(
				and(
					eq(inspectionRepositories.topicId, topicId),
					eq(githubRepositoryGrants.id, revokedGrant.id),
					eq(githubRepositoryGrants.generation, revokedGrant.generation),
					revokedGrant.accessChange === null
						? isNull(inspectionRepositories.accessChange)
						: eq(inspectionRepositories.accessChange, revokedGrant.accessChange),
					isNotNull(githubRepositoryGrants.revokedAt),
				),
			)
			.for("update", { of: inspectionRepositories })
		// require the current record
		if (!matchingGrant) {
			return false
		}
	}
	if (checkedPause) {
		// lock the pause before comparing it
		const [currentPause] = await transaction
			.select({ pauseReason: inspectionRepositories.pauseReason, pausedAt: inspectionRepositories.pausedAt })
			.from(inspectionRepositories)
			.where(eq(inspectionRepositories.topicId, topicId))
			.for("no key update")
		// verify the reason and timestamp
		if (
			currentPause?.pauseReason !== checkedPause.pauseReason ||
			currentPause.pausedAt?.getTime() !== checkedPause.pausedAt?.getTime()
		) {
			// reject a pause that changed during the check
			return false
		}
	}
	return true
}
