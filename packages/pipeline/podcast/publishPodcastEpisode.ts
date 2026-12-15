// how a Podcast Episode's recording ends. published with its season, its episode number, and its chapters,
// replacing the Topic's earlier short Podcast Episodes if it is short, or failed with its reason

import type { PodcastEpisodeScript } from "@carlnotes/contracts/podcast"
import { toPodcastEpisodePath } from "@carlnotes/contracts/seo"
import { type DbTransaction, db, isUniqueViolation } from "@carlnotes/db"
import { assertPersonalSourcesConverted, lockPersonalSourcesTopic } from "@carlnotes/db/personalSourcesLocks"
import { deletePodcastFeedCache } from "@carlnotes/db/podcastFeedCache"
import { podcastEpisodeChapters, podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { topics } from "@carlnotes/db/schema/topics"
import { releasePodcastEpisodeSharedComments } from "@carlnotes/db/sharedComments"
import { clearStatusReads } from "@carlnotes/db/statusReadCaches"
import { deleteStoredObjects, recordPendingObjectDeletions, toPodcastEpisodeChapterKey } from "@carlnotes/db/store"
import { clearUnseenCommentMentions } from "@carlnotes/db/unseenCommentMentions"
import { clearVisitorPagesOfTopic } from "@carlnotes/db/visitorPageCaches"
import { tracePodcastEpisodeRecording } from "@carlnotes/models/telemetry"
import { appBaseUrl } from "@carlnotes/server/appUrl"
import { reportError } from "@carlnotes/server/monitoring"
import { runWithRetries } from "@carlnotes/server/retry"
import { and, eq, max, ne } from "drizzle-orm"
import { rebuildPlatformDashboard } from "../dashboardRebuild"
import { notifyIndexNow } from "../indexNow"
import { savePodcastEpisodeVector } from "../meanVectors"
import type { InspectionVisuals } from "../topicVideo/inspectionVisuals"
import type { EncodedPodcastEpisode } from "./podcastEpisodeAudio"
import { type InspectionChapterSources, toPodcastEpisodeChapterRows } from "./podcastEpisodeChapterRows"
import type { SelectedPodcastEpisodeFinding } from "./podcastEpisodeFindings"
import { toChapterTurns, toRecordedPodcastEpisodeScript, toTimedPartsScript } from "./podcastEpisodeScript"
import {
	markPodcastEpisodesRemoved,
	toPodcastEpisodeAudioKeys,
	toPodcastEpisodeChapterKeys,
} from "./removePodcastEpisode"

// how many times a publish tries to take the next episode number, if another publish of the Topic takes that episode number first
const PUBLISH_ATTEMPTS = 3

// a publish. the Podcast Episode, its selected Findings, its stored audio, its speech tier,
// each recorded chapter's attempt count, and the script positions of the chapters that were recorded
export type PublishPodcastEpisodeOptions = {
	podcastEpisodeId: string
	plannedFindings: SelectedPodcastEpisodeFinding[]
	encodedPodcastEpisode: EncodedPodcastEpisode
	speechTier: string
	chapterAttemptCounts: number[]
	recordedChapterPositions: number[]
	// an inspection podcast episode's chapter urls, and the visuals its topic video draws
	inspectionChapterSources?: InspectionChapterSources
	inspectionVisuals?: InspectionVisuals
}

// a Podcast Episode whose recording failed for good, and the reason
type FailPodcastEpisodeOptions = { podcastEpisodeId: string; reason: string }

// what one publish attempt writes. the Topic, the Podcast Episode, the script of its recorded chapters,
// its selected Findings or an inspection's chapter urls and visuals, its stored audio, and the publish time
type SavePodcastEpisodeAsPublishedOptions = Pick<
	PublishPodcastEpisodeOptions,
	"inspectionChapterSources" | "inspectionVisuals"
> & {
	topicId: string
	podcastEpisodeId: string
	podcastEpisodeScript: PodcastEpisodeScript
	plannedFindings: SelectedPodcastEpisodeFinding[]
	encodedPodcastEpisode: EncodedPodcastEpisode
	publishedAt: Date
	// whether the Podcast Episode is short, which replaces the Topic's earlier short ones
	isShort: boolean
	// the stored audio of the recorded chapters, which the publish deletes
	recordedChapterKeys: string[]
}

// what a saved publish took. its episode number, the audio keys the publish deletes: the recorded chapters'
// audio and the replaced short Podcast Episodes' audio, and the users that the replaced ones' comments mentioned
type SavedPodcastEpisode = {
	hasReplacedEpisodes: boolean
	podcastEpisodeNumber: number
	audioKeysToDelete: string[]
	mentionedUserIds: string[]
}

// the Topic whose short Podcast Episodes a publish replaces, and the published Podcast Episode that stays
type ReplaceShortPodcastEpisodesOptions = { transaction: DbTransaction; topicId: string; podcastEpisodeId: string }

// the stored keys of the replaced Podcast Episodes' audio and films, and the users that their comments mentioned
type ReplacedShortPodcastEpisodes = { objectKeys: string[]; mentionedUserIds: string[] }

// a published Podcast Episode's page. its Topic, its season, and its episode number
type NotifyPodcastEpisodePageOptions = { topicId: string; season: number; podcastEpisodeNumber: number }

/**
 * Publishes a recorded Podcast Episode with its season, its episode number, its chapters, and its stored audio's key and size.
 * A short Podcast Episode replaces the Topic's earlier short ones. Then deletes the Topic's cached feeds and tells
 * IndexNow about a public Topic's new podcast episode page.
 */
export async function publishPodcastEpisode({
	podcastEpisodeId,
	plannedFindings,
	encodedPodcastEpisode,
	speechTier,
	chapterAttemptCounts,
	recordedChapterPositions,
	inspectionChapterSources,
	inspectionVisuals,
}: PublishPodcastEpisodeOptions): Promise<"published" | "failed" | "removed"> {
	// publish only a recording Podcast Episode. a retry after a saved publish writes nothing, and a row that failed or
	// was removed while its workflow went on publishes nothing and keeps no audio
	const recordedAudioKeys = [
		encodedPodcastEpisode.audioKey,
		...recordedChapterPositions.map((position) => toPodcastEpisodeChapterKey(podcastEpisodeId, position)),
	]
	const [podcastEpisode] = await db.select().from(podcastEpisodes).where(eq(podcastEpisodes.id, podcastEpisodeId))
	if (podcastEpisode?.status !== "recording") {
		return stoppedRecordingOutcome(podcastEpisode?.status, recordedAudioKeys)
	}

	// throw an error if the Podcast Episode has no Topic or no script
	const savedScript = podcastEpisode.script
	if (!podcastEpisode.topicId || !savedScript) {
		throw new Error(`episode ${podcastEpisodeId} has no topic or no script to publish`)
	}

	// leave out each chapter whose speech failed for good, with the turns recorded with that chapter, and give an
	// inspection chapter's parts their times. report how many chapters were left out
	const recordedScript = toTimedPartsScript(
		toRecordedPodcastEpisodeScript(savedScript, recordedChapterPositions),
		encodedPodcastEpisode.partTimes,
	)
	const leftOutChapterCount = toChapterTurns(savedScript).length - recordedChapterPositions.length
	if (leftOutChapterCount > 0) {
		reportError(new Error("an episode left out a chapter whose speech was not recorded"), "podcast-episode", {
			podcastEpisodeId,
			topicId: podcastEpisode.topicId,
			scanId: podcastEpisode.scanId ?? "none",
			inspectionId: podcastEpisode.inspectionId ?? "none",
			leftOutChapterCount: String(leftOutChapterCount),
		})
	}

	// save the Podcast Episode as published. if another publish of the Topic just took the episode number,
	// the unique index rejects the save and the next attempt takes the next episode number
	const publishedAt = new Date()
	const savePodcastEpisodeAsPublishedOptions = {
		topicId: podcastEpisode.topicId,
		podcastEpisodeId,
		podcastEpisodeScript: recordedScript,
		plannedFindings,
		encodedPodcastEpisode,
		publishedAt,
		isShort: podcastEpisode.isShort,
		recordedChapterKeys: recordedChapterPositions.flatMap((position) =>
			toPodcastEpisodeChapterKeys(podcastEpisodeId, savedScript, position),
		),
		inspectionChapterSources,
		inspectionVisuals,
	}
	const savedPodcastEpisode = await runWithRetries({
		attempts: PUBLISH_ATTEMPTS,
		delayMs: 0,
		runAttempt: () => savePodcastEpisodeAsPublished(savePodcastEpisodeAsPublishedOptions),
		isRetryable: isUniqueViolation,
	})

	// the row stopped recording between the read above and the save, as a row the reaper failed does, so nothing was
	// published. the audio goes only if the row failed or was removed. a row that an overlapping attempt of this
	// publish published plays this audio
	if (!savedPodcastEpisode) {
		const [stoppedPodcastEpisode] = await db
			.select({ status: podcastEpisodes.status })
			.from(podcastEpisodes)
			.where(eq(podcastEpisodes.id, podcastEpisodeId))
		return stoppedRecordingOutcome(stoppedPodcastEpisode?.status, recordedAudioKeys)
	}

	// delete the recorded chapters' audio, which the join left in place for a retried join to read, and the audio of
	// the short Podcast Episodes that this one replaced, now that the publish has committed. clear the cached unseen
	// Comment Mentions that the replaced ones' comments held
	const { podcastEpisodeNumber, audioKeysToDelete, mentionedUserIds } = savedPodcastEpisode
	await rebuildPlatformDashboard(savedPodcastEpisode.hasReplacedEpisodes)
	await deleteStoredObjects(audioKeysToDelete)
	await clearUnseenCommentMentions(mentionedUserIds)

	// trace the recording with what it took, then delete the Topic's cached feeds,
	// and tell IndexNow about a public Topic's podcast episode page
	const audioMinutes = encodedPodcastEpisode.durationSeconds / 60
	const costDollars = Number(podcastEpisode.cost)
	await tracePodcastEpisodeRecording({
		podcastEpisodeId,
		topicId: podcastEpisode.topicId,
		scanId: podcastEpisode.scanId,
		inspectionId: podcastEpisode.inspectionId,
		speechTier,
		chapterAttemptCounts,
		recordingSeconds: Math.round((publishedAt.getTime() - podcastEpisode.createdAt.getTime()) / 1000),
		costDollars,
		costPerAudioMinuteDollars: audioMinutes > 0 ? costDollars / audioMinutes : 0,
	})

	// the podcast feeds and the visitor pages that list the topic's podcast episodes read the new one
	await Promise.all([deletePodcastFeedCache(podcastEpisode.topicId), clearVisitorPagesOfTopic(podcastEpisode.topicId)])

	// the topic's scan status copy, which names its newest podcast episode's status, goes, and IndexNow is sent the page
	await clearStatusReads("scan", podcastEpisode.topicId)
	await notifyPodcastEpisodePage({
		topicId: podcastEpisode.topicId,
		season: publishedAt.getUTCFullYear(),
		podcastEpisodeNumber,
	})
	return "published"
}

/**
 * Saves a recording Podcast Episode as failed with its reason, deletes the audio that the recording left,
 * and reports the failure.
 */
export async function failPodcastEpisode({ podcastEpisodeId, reason }: FailPodcastEpisodeOptions): Promise<void> {
	// fail only a recording Podcast Episode, and record the keys of any audio that the recording left behind
	// in the same transaction
	const failedPodcastEpisode = await db.transaction(async (transaction) => {
		const [failedPodcastEpisodeRow] = await transaction
			.update(podcastEpisodes)
			.set({ status: "failed", error: reason })
			.where(and(eq(podcastEpisodes.id, podcastEpisodeId), eq(podcastEpisodes.status, "recording")))
			.returning({
				id: podcastEpisodes.id,
				topicId: podcastEpisodes.topicId,
				scanId: podcastEpisodes.scanId,
				inspectionId: podcastEpisodes.inspectionId,
				script: podcastEpisodes.script,
			})

		// the audio keys as pending, if the Podcast Episode was recording
		if (failedPodcastEpisodeRow) {
			const objectKeys = toPodcastEpisodeAudioKeys(failedPodcastEpisodeRow)
			await recordPendingObjectDeletions({ handle: transaction, objectKeys })
		}
		return failedPodcastEpisodeRow ?? null
	})

	// nothing to fail. a failed podcast episode's topic loses its scan status copy, which names its status
	if (!failedPodcastEpisode) {
		return
	}
	if (failedPodcastEpisode.topicId) {
		await clearStatusReads("scan", failedPodcastEpisode.topicId)
	}

	// delete any audio that the recording left behind, and give the shared comments its script read back to the
	// next Podcast Episode
	await deleteStoredObjects(toPodcastEpisodeAudioKeys(failedPodcastEpisode))
	await releasePodcastEpisodeSharedComments(podcastEpisodeId)

	// report the failure with its Topic and its Scan or its Inspection
	console.error(`episode ${podcastEpisodeId} failed to record: ${reason}`)
	reportError(new Error("an episode failed to record"), "podcast-episode", {
		podcastEpisodeId,
		topicId: failedPodcastEpisode.topicId ?? "none",
		scanId: failedPodcastEpisode.scanId ?? "none",
		inspectionId: failedPodcastEpisode.inspectionId ?? "none",
		reason,
	})
}

// delete the audio that a recording stored, if its row failed or was removed. a published row keeps the audio it plays
async function stoppedRecordingOutcome(
	recordingStatus: string | undefined,
	recordedAudioKeys: string[],
): Promise<"published" | "failed" | "removed"> {
	if (recordingStatus === "failed" || recordingStatus === "removed") {
		await deleteStoredObjects(recordedAudioKeys)
	}
	// recognize a committed publish even if this attempt lost the race
	return recordingStatus === "published" ? "published" : recordingStatus === "failed" ? "failed" : "removed"
}

// write the published row and its chapters in one transaction, with the replaced short Podcast Episodes removed.
// return the episode number that the Podcast Episode took and the Podcast Episodes that it replaced, or null for a row
// that is no longer recording, which writes nothing. the season is the publish time's UTC year, and the episode number
// is one more than the Topic's highest in that season
async function savePodcastEpisodeAsPublished({
	topicId,
	podcastEpisodeId,
	podcastEpisodeScript,
	plannedFindings,
	encodedPodcastEpisode,
	publishedAt,
	isShort,
	recordedChapterKeys,
	inspectionChapterSources,
	inspectionVisuals,
}: SavePodcastEpisodeAsPublishedOptions): Promise<SavedPodcastEpisode | null> {
	const season = publishedAt.getUTCFullYear()
	return db.transaction(async (transaction) => {
		// serialize publication with the first personal sources confirmation
		if (!(await lockPersonalSourcesTopic(transaction, topicId))) {
			throw new Error("The podcast Topic no longer exists")
		}
		await assertPersonalSourcesConverted(transaction, topicId)

		// take the next episode number in the season. a removed Podcast Episode keeps its episode number, so none is reused
		const [highestPodcastEpisodeNumberRow] = await transaction
			.select({ highestPodcastEpisodeNumber: max(podcastEpisodes.episodeNumber) })
			.from(podcastEpisodes)
			.where(and(eq(podcastEpisodes.topicId, topicId), eq(podcastEpisodes.season, season)))
		const podcastEpisodeNumber = (highestPodcastEpisodeNumberRow?.highestPodcastEpisodeNumber ?? 0) + 1

		// publish the row with its recorded script, only while it is still recording. it is the transaction's first write,
		// so a row that failed or was removed since the publish read it leaves nothing written
		const publishedRows = await transaction
			.update(podcastEpisodes)
			.set({
				status: "published",
				script: podcastEpisodeScript,
				season,
				episodeNumber: podcastEpisodeNumber,
				audioKey: encodedPodcastEpisode.audioKey,
				audioByteSize: encodedPodcastEpisode.audioByteSize,
				durationSeconds: encodedPodcastEpisode.durationSeconds,
				musicBounds: encodedPodcastEpisode.musicBounds,
				...(inspectionVisuals && { inspectionVisuals }),
				publishedAt,
			})
			.where(and(eq(podcastEpisodes.id, podcastEpisodeId), eq(podcastEpisodes.status, "recording")))
			.returning({ id: podcastEpisodes.id })
		if (publishedRows.length === 0) {
			return null
		}

		// Check the selected Findings again on each attempt, under the transaction that writes the chapters.
		const podcastEpisodeChapterRows = await toPodcastEpisodeChapterRows({
			transaction,
			podcastEpisodeId,
			podcastEpisodeScript,
			plannedFindings,
			encodedPodcastEpisode,
			inspectionChapterSources,
		})
		if (podcastEpisodeChapterRows.length > 0) {
			await transaction.insert(podcastEpisodeChapters).values(podcastEpisodeChapterRows)
		}

		// save a Scan's published Podcast Episode's vector from its chapters' resources. an inspection's names no Resource
		// and stores no vector, so nothing drawn from a repository's code is embedded
		if (!inspectionChapterSources) {
			await savePodcastEpisodeVector(podcastEpisodeId, transaction)
		}

		// a short Podcast Episode replaces the Topic's earlier short ones, and a full one replaces none
		const { objectKeys: replacedObjectKeys, mentionedUserIds } = isShort
			? await replaceShortPodcastEpisodes({ transaction, topicId, podcastEpisodeId })
			: { objectKeys: [], mentionedUserIds: [] }

		// record the recorded chapters' audio keys and the replaced audio keys as pending, for the delete after the commit
		const audioKeysToDelete = [...recordedChapterKeys, ...replacedObjectKeys]
		await recordPendingObjectDeletions({ handle: transaction, objectKeys: audioKeysToDelete })
		return {
			hasReplacedEpisodes: replacedObjectKeys.length > 0,
			podcastEpisodeNumber,
			audioKeysToDelete,
			mentionedUserIds,
		}
	})
}

// remove the Topic's other published short Podcast Episodes and keep their chapters, so their Findings stay narrated.
// return the keys of the removed Podcast Episodes' audio, read while their scripts still name the chapters, and films,
// with the users that their deleted comments mentioned
async function replaceShortPodcastEpisodes({
	transaction,
	topicId,
	podcastEpisodeId,
}: ReplaceShortPodcastEpisodesOptions): Promise<ReplacedShortPodcastEpisodes> {
	// find the Topic's other published short Podcast Episodes. a full Podcast Episode is never replaced
	const replacedPodcastEpisodes = await transaction
		.select({ id: podcastEpisodes.id, script: podcastEpisodes.script })
		.from(podcastEpisodes)
		.where(
			and(
				eq(podcastEpisodes.topicId, topicId),
				eq(podcastEpisodes.status, "published"),
				eq(podcastEpisodes.isShort, true),
				ne(podcastEpisodes.id, podcastEpisodeId),
			),
		)

	// mark them removed with their films, if there are any
	if (replacedPodcastEpisodes.length === 0) {
		return { objectKeys: [], mentionedUserIds: [] }
	}
	const replacedPodcastEpisodeIds = replacedPodcastEpisodes.map((replacedPodcastEpisode) => replacedPodcastEpisode.id)
	const { filmKeys, mentionedUserIds } = await markPodcastEpisodesRemoved(transaction, replacedPodcastEpisodeIds)
	const objectKeys = [
		...replacedPodcastEpisodes.flatMap((replacedPodcastEpisode) => toPodcastEpisodeAudioKeys(replacedPodcastEpisode)),
		...filmKeys,
	]
	return { objectKeys, mentionedUserIds }
}

// tell IndexNow about a public Topic's new podcast episode page. a private or invite Topic's episode page is noindex
async function notifyPodcastEpisodePage({
	topicId,
	season,
	podcastEpisodeNumber,
}: NotifyPodcastEpisodePageOptions): Promise<void> {
	const [topic] = await db
		.select({ id: topics.id, name: topics.name, visibility: topics.visibility })
		.from(topics)
		.where(eq(topics.id, topicId))

	// tell IndexNow only about a public Topic, and only if the app's base url is configured
	const appUrl = appBaseUrl()
	if (topic?.visibility !== "public" || !appUrl) {
		return
	}
	await notifyIndexNow([`${appUrl}${toPodcastEpisodePath(topic, { season, episodeNumber: podcastEpisodeNumber })}`])
}
