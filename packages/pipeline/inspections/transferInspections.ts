// gives Inspections another owner in the caller's transaction. the locked rows are checked first, and then the Topics,
// their repositories and their Journal facts change together

import { DAY_MS } from "@carlnotes/contracts/time"
import { isInspectionOpenAfterTransfer } from "@carlnotes/contracts/topicTransfers"
import { type DbTransaction, db } from "@carlnotes/db"
import { type FileNoteCopyOptions, hasEveryNoteCopy } from "@carlnotes/db/copyFileNotes"
import { authorizedRepositoryColumns, protectedModules, protectedRepository } from "@carlnotes/db/inspectionMetadata"
import { repositoryTakeaways as journalFacts } from "@carlnotes/db/schema/inspectionFieldNotes"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspectionSteps, inspections } from "@carlnotes/db/schema/inspections"
import { podcastEpisodes, topicVideos } from "@carlnotes/db/schema/podcast"
import { topics } from "@carlnotes/db/schema/topics"
import { type ReleasedTopicFeaturedOrders, releaseTopicFeaturedOrders } from "@carlnotes/db/topicFeaturedOrders"
import { and, eq, exists, gt, inArray, lte, or, sql } from "drizzle-orm"
import { failPodcastEpisode } from "../podcast/publishPodcastEpisode"
import { markTopicVideoFailed } from "../topicVideo/topicVideoFailures"
import { pendingMediaRequestFilter } from "./inspectionReportMedia"
import { lockJournal } from "./repositoryJournalScope"
import { repositoryPool } from "./repositoryTakeaways"

// how long an unfinished podcast episode, film or email can stop a takeover. a recording ends within 12 hours and one
// attempt of a film within ten, so a podcast episode or a film without a change for a day is stuck
const UNFINISHED_WORK_WAIT_MS = DAY_MS
const STUCK_MEDIA_REASON = "the work was stuck when its Topic got a new owner"

// the Inspections of one repository and their two owners
export type InspectionTransferOptions = FileNoteCopyOptions & {
	// the next owner's GitHub grant, or null if the next owner hasn't connected the public repository
	githubGrantId: string | null
	// the repository's visibility on GitHub now, which can be private while the stored row still says public
	repositoryVisibility: string
}

// a Topic with a new owner, before and after the transfer
export type TransferredTopic = {
	previousTopic: Pick<typeof topics.$inferSelect, "id" | "name" | "visibility" | "ownerId" | "teamId">
	nextVisibility: typeof topics.$inferSelect.visibility
	// whether the Topic's earlier readers can still open the Topic
	isKeptOpen: boolean
	releasedFeaturedOrders: ReleasedTopicFeaturedOrders
}

// the transferred Topics, or the reason why no Topic was transferred
export type InspectionTransferResult =
	| { status: "transferred"; transferredTopics: TransferredTopic[] }
	| InspectionTransferRefused
export type InspectionTransferRefused = {
	status: "refused"
	refusal: "ownerChanged" | "inspectionRunning" | "alreadyInspected" | "notesMissing"
	// the Inspection of the same kind that the next owner already has
	existingTopicId?: string
}

// the locked row of a Topic and the locked row of its repository
type LockedInspection = {
	lockedTopic: TransferredTopic["previousTopic"]
	lockedRepository: Awaited<ReturnType<typeof lockRepositories>>[number]
}

/**
 * Gives all given Topics of one repository to the next owner, or changes nothing. A transferred Topic is paused and has
 * no Team. Its Inspections, reports and podcast episodes stay the same and keep their billed user.
 */
export async function transferInspections(
	transaction: DbTransaction,
	options: InspectionTransferOptions,
): Promise<InspectionTransferResult> {
	// lock the Topics before their repositories, as a pause and a delete do. a start waits for the second lock
	const topicRows = await transaction
		.select({
			id: topics.id,
			name: topics.name,
			visibility: topics.visibility,
			ownerId: topics.ownerId,
			teamId: topics.teamId,
		})
		.from(topics)
		.where(inArray(topics.id, options.topicIds))
		.orderBy(topics.id)
		.for("no key update")
	const repositoryRows = await lockRepositories(transaction, options.topicIds)

	// pair each Topic with its repository, and check what can have changed since the next owner opened the offer
	const lockedInspections = topicRows.flatMap((lockedTopic) => {
		const lockedRepository = repositoryRows.find((repositoryRow) => repositoryRow.topicId === lockedTopic.id)
		return lockedRepository ? [{ lockedTopic, lockedRepository }] : []
	})
	const refusedTransfer = await checkInspectionTransfer(transaction, { ...options, lockedInspections })
	if (refusedTransfer) {
		return refusedTransfer
	}

	// move the facts while the Topics still name their former owner and Team
	await moveJournalFacts(transaction, { ...options, lockedInspections })
	const transferredTopics: TransferredTopic[] = []
	for (const lockedInspection of lockedInspections) {
		transferredTopics.push(await changeInspectionOwner(transaction, { ...options, lockedInspection }))
	}

	// delete the old requests for a podcast episode or a film, because they would wait forever. nothing fills a request
	// of an Inspection that started before the takeover
	await transaction
		.delete(inspectionSteps)
		.where(and(inArray(inspectionSteps.topicId, options.topicIds), pendingMediaRequestFilter))
	return { status: "transferred", transferredTopics }
}

/**
 * Ends the recordings and films that were stuck when these Topics got a new owner. A film that the sweep starts again
 * would bill the new owner. Runs after the takeover's commit.
 */
export async function endStuckMedia(topicIds: string[]): Promise<void> {
	// read the recordings and the films that didn't stop the takeover
	const stuckBefore = new Date(Date.now() - UNFINISHED_WORK_WAIT_MS)
	const isTopicPodcastEpisode = inArray(podcastEpisodes.topicId, topicIds)
	const stuckRecordings = await db
		.select({ podcastEpisodeId: podcastEpisodes.id })
		.from(podcastEpisodes)
		.where(
			and(isTopicPodcastEpisode, eq(podcastEpisodes.status, "recording"), lte(podcastEpisodes.updatedAt, stuckBefore)),
		)
	const stuckTopicVideos = await db
		.select({ podcastEpisodeId: topicVideos.podcastEpisodeId })
		.from(topicVideos)
		.innerJoin(podcastEpisodes, eq(podcastEpisodes.id, topicVideos.podcastEpisodeId))
		.where(and(isTopicPodcastEpisode, eq(topicVideos.status, "rendering"), lte(topicVideos.updatedAt, stuckBefore)))

	// save each one as failed, which also deletes the files that it left behind
	for (const { podcastEpisodeId } of stuckRecordings) {
		await failPodcastEpisode({ podcastEpisodeId, reason: STUCK_MEDIA_REASON })
	}
	for (const { podcastEpisodeId } of stuckTopicVideos) {
		await markTopicVideoFailed({ podcastEpisodeId, reason: STUCK_MEDIA_REASON })
	}
}

// locks the repositories of these Topics and returns the columns that a new owner changes
// biome-ignore lint/nursery/useExplicitReturnType: the row's type is the projection's generated type
async function lockRepositories(transaction: DbTransaction, topicIds: string[]) {
	const { githubOwner, githubName, defaultBranch, modulePaths } = authorizedRepositoryColumns
	return transaction
		.select({
			topicId: inspectionRepositories.topicId,
			ownerId: inspectionRepositories.ownerId,
			inspectionKind: inspectionRepositories.inspectionKind,
			repositoryVisibility: inspectionRepositories.repositoryVisibility,
			githubGrantId: inspectionRepositories.githubGrantId,
			accessChange: inspectionRepositories.accessChange,
			pauseReason: inspectionRepositories.pauseReason,
			githubOwner,
			githubName,
			defaultBranch,
			modulePaths,
		})
		.from(inspectionRepositories)
		.where(inArray(inspectionRepositories.topicId, topicIds))
		.orderBy(inspectionRepositories.topicId)
		.for("no key update")
}

// returns the reason why the locked Topics can't be transferred now, or null
async function checkInspectionTransfer(
	transaction: DbTransaction,
	options: InspectionTransferOptions & { lockedInspections: LockedInspection[] },
): Promise<InspectionTransferRefused | null> {
	// refuse if a Topic was deleted or has another owner now
	const { topicIds, githubRepositoryId, formerOwnerId, nextOwnerId, lockedInspections } = options
	const isOwnerUnchanged =
		lockedInspections.length === topicIds.length &&
		lockedInspections.every(
			({ lockedTopic, lockedRepository }) =>
				lockedTopic.ownerId === formerOwnerId && lockedRepository.ownerId === formerOwnerId,
		)
	if (!isOwnerUnchanged) {
		return { status: "refused", refusal: "ownerChanged" }
	}

	// refuse unfinished work on a report, because that work would bill or reach the wrong person
	if (await hasUnfinishedInspectionWork(transaction, topicIds)) {
		return { status: "refused", refusal: "inspectionRunning" }
	}

	// refuse if the next owner already has an Inspection of the same kind for the repository
	const inspectionKinds = lockedInspections.map(({ lockedRepository }) => lockedRepository.inspectionKind)
	const [nextOwnerInspection] = await transaction
		.select({ topicId: inspectionRepositories.topicId })
		.from(inspectionRepositories)
		.where(
			and(
				eq(inspectionRepositories.ownerId, nextOwnerId),
				eq(inspectionRepositories.githubRepositoryId, githubRepositoryId),
				inArray(inspectionRepositories.inspectionKind, inspectionKinds),
			),
		)
		.orderBy(inspectionRepositories.inspectionKind)
		.limit(1)
	if (nextOwnerInspection) {
		return { status: "refused", refusal: "alreadyInspected", existingTopicId: nextOwnerInspection.topicId }
	}

	// refuse if an Inspection wrote more file notes after the copy
	return (await hasEveryNoteCopy(transaction, options)) ? null : { status: "refused", refusal: "notesMissing" }
}

// checks whether an Inspection of these Topics runs, or a new report waits for its podcast episode, film or email
async function hasUnfinishedInspectionWork(transaction: DbTransaction, topicIds: string[]): Promise<boolean> {
	// wait one day for the missing parts of a report. an older report is stuck
	const stuckBefore = new Date(Date.now() - UNFINISHED_WORK_WAIT_MS)
	const isNewReport = and(
		eq(inspections.status, "succeeded"),
		gt(
			sql`coalesce(${inspections.findingsWrittenAt}, ${inspections.updatedAt})`,
			sql`${stuckBefore.toISOString()}::timestamptz`,
		),
	)
	const pendingMediaRequestQuery = transaction
		.select({ id: inspectionSteps.inspectionId })
		.from(inspectionSteps)
		.where(and(eq(inspectionSteps.inspectionId, inspections.id), pendingMediaRequestFilter))
	const isUnfinishedReport = or(
		inArray(inspections.stage, ["recording", "rendering"]),
		inArray(inspections.emailState, ["waiting", "report", "episode"]),
		exists(pendingMediaRequestQuery),
	)
	const [unfinishedInspection] = await transaction
		.select({ id: inspections.id })
		.from(inspections)
		.where(
			and(
				inArray(inspections.topicId, topicIds),
				or(eq(inspections.status, "running"), and(isNewReport, isUnfinishedReport)),
			),
		)
		.limit(1)
	if (unfinishedInspection) {
		return true
	}

	// check the podcast episodes and films too, because both can be made again long after the report. one that changed
	// within the last day is still at work
	const [unfinishedPodcastEpisode] = await transaction
		.select({ id: podcastEpisodes.id })
		.from(podcastEpisodes)
		.leftJoin(topicVideos, eq(topicVideos.podcastEpisodeId, podcastEpisodes.id))
		.where(
			and(
				inArray(podcastEpisodes.topicId, topicIds),
				or(
					and(eq(podcastEpisodes.status, "recording"), gt(podcastEpisodes.updatedAt, stuckBefore)),
					and(eq(topicVideos.status, "rendering"), gt(topicVideos.updatedAt, stuckBefore)),
				),
			),
		)
		.limit(1)
	return unfinishedPodcastEpisode !== undefined
}

// gives the facts that these Topics show today to the next owner. a Topic shows only the facts of its own owner, Team
// and visibility, so no Topic would show the facts without this change
async function moveJournalFacts(
	transaction: DbTransaction,
	{
		githubRepositoryId,
		formerOwnerId,
		nextOwnerId,
		repositoryVisibility,
		lockedInspections,
	}: InspectionTransferOptions & { lockedInspections: LockedInspection[] },
): Promise<void> {
	// lock every group of facts in one order, so that two writers never wait for each other
	const nextOwnerPool = repositoryPool(nextOwnerId, null, githubRepositoryId)
	const journalFactMoves = lockedInspections.map(({ lockedTopic, lockedRepository: { inspectionKind } }) => ({
		topic: lockedTopic,
		formerOwnerPool: repositoryPool(formerOwnerId, lockedTopic.teamId, githubRepositoryId),
		nextVisibility: toNextVisibility(lockedTopic.visibility, { inspectionKind, repositoryVisibility }),
	}))
	for (const journalPool of [
		...new Set([nextOwnerPool, ...journalFactMoves.map((journalFactMove) => journalFactMove.formerOwnerPool)]),
	].toSorted()) {
		await lockJournal(transaction, journalPool)
	}

	// leave the facts that the Topic wrote in another Team or under another visibility, because nobody sees those today
	for (const { topic, formerOwnerPool, nextVisibility } of journalFactMoves) {
		await transaction
			.update(journalFacts)
			.set({ pool: nextOwnerPool, sourceVisibility: nextVisibility })
			.where(
				and(
					eq(journalFacts.sourceTopicId, topic.id),
					eq(journalFacts.pool, formerOwnerPool),
					eq(journalFacts.sourceVisibility, topic.visibility),
				),
			)
	}
}

// writes the next owner into a Topic and its repository
async function changeInspectionOwner(
	transaction: DbTransaction,
	{
		nextOwnerId,
		githubGrantId,
		repositoryVisibility,
		lockedInspection: { lockedTopic, lockedRepository },
	}: InspectionTransferOptions & { lockedInspection: LockedInspection },
): Promise<TransferredTopic> {
	// release the featured places while the former owner still owns the Topic
	const releasedFeaturedOrders = await releaseTopicFeaturedOrders(lockedTopic.id, transaction)

	// pause the schedule, and raise its version so that a form from before the takeover fails
	const { inspectionKind } = lockedRepository
	const nextVisibility = toNextVisibility(lockedTopic.visibility, { inspectionKind, repositoryVisibility })
	await transaction
		.update(topics)
		.set({
			ownerId: nextOwnerId,
			teamId: null,
			visibility: nextVisibility,
			schedulePausedAt: sql`coalesce(${topics.schedulePausedAt}, now())`,
			scheduleVersion: sql`${topics.scheduleVersion} + 1`,
		})
		.where(eq(topics.id, lockedTopic.id))

	// drop the former owner's GitHub access. a repository that had GitHub access can be connected again later
	const { githubOwner, githubName, defaultBranch, modulePaths } = lockedRepository
	const canConnectRepositoryLater =
		!githubGrantId &&
		(lockedRepository.githubGrantId !== null ||
			lockedRepository.accessChange === "moved" ||
			lockedRepository.accessChange === "recovered")
	// clear a pause for an unreadable repository, because the next owner can read the repository
	const clearedPause =
		lockedRepository.pauseReason === "unavailable"
			? { pausedAt: null, pauseReason: null, visibilityBeforePause: null }
			: {}
	await transaction
		.update(inspectionRepositories)
		.set({
			ownerId: nextOwnerId,
			takenOverAt: sql`now()`,
			githubGrantId,
			repositoryVisibility,
			...protectedRepository({ githubOwner, githubName, defaultBranch }, repositoryVisibility),
			...protectedModules(modulePaths, repositoryVisibility),
			accessChange: canConnectRepositoryLater ? "recovered" : null,
			...clearedPause,
			// reset the repository's order, the free Inspection and the Budget notice, which belong to the former owner
			repositoryPriority: null,
			legacyPublicInspection: false,
			budgetNoticeSentAt: null,
			// forget the pushes that came before, and check nothing while the schedule is paused
			firstPushAt: null,
			latestPushAt: null,
			nextInspectionCheckAt: sql`'infinity'::timestamptz`,
		})
		.where(eq(inspectionRepositories.topicId, lockedTopic.id))
	return {
		previousTopic: lockedTopic,
		nextVisibility,
		isKeptOpen: isInspectionOpenAfterTransfer({ inspectionKind, repositoryVisibility }),
		releasedFeaturedOrders,
	}
}

// returns a Topic's visibility after the takeover. a private Topic that stays open becomes invite-only, so the former
// owner can still read the Topic. a public Topic that doesn't stay open becomes private
function toNextVisibility(
	formerVisibility: TransferredTopic["nextVisibility"],
	transferredInspection: Parameters<typeof isInspectionOpenAfterTransfer>[0],
): TransferredTopic["nextVisibility"] {
	if (isInspectionOpenAfterTransfer(transferredInspection)) {
		return formerVisibility === "private" ? "invite" : formerVisibility
	}
	return formerVisibility === "public" ? "private" : formerVisibility
}
