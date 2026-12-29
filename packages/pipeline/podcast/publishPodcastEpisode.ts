// how a Podcast Episode's recording ends. published with its season, its episode number, and its chapters,
// replacing the Topic's earlier short Podcast Episodes if it is short, or failed with its reason

import type { PodcastEpisodeScript } from "@carlnotes/contracts/podcast"
import { toPodcastEpisodePath } from "@carlnotes/contracts/seo"
import { db, isUniqueViolation } from "@carlnotes/db"
import { deletePodcastFeedCache } from "@carlnotes/db/podcastFeedCache"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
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
import { and, eq } from "drizzle-orm"
import { rebuildPlatformDashboard } from "../dashboardRebuild"
import { notifyIndexNow } from "../indexNow"
import type { InspectionVisuals } from "../topicVideo/inspectionVisuals"
import { readRecordedInspectionRevision, toRecordedStoragePrefix } from "./inspectionRevision"
import type { EncodedPodcastEpisode } from "./podcastEpisodeAudio"
import { toShortenedEpisodeSummary } from "./podcastEpisodeChapterRepair"
import type { InspectionChapterSources } from "./podcastEpisodeChapterRows"
import type { SelectedPodcastEpisodeFinding } from "./podcastEpisodeFindings"
import { toRecordedPodcastEpisodeScript, toTimedPartsScript } from "./podcastEpisodeRecording"
import { toChapterTurns } from "./podcastEpisodeScript"
import {
	discardInspectionRecordings,
	toPodcastEpisodeAudioKeys,
	toPodcastEpisodeChapterKeys,
} from "./removePodcastEpisode"
import { type SavePodcastEpisodeAsPublishedOptions, savePodcastEpisodeAsPublished } from "./savePodcastEpisode"

async function recordingEdition(
	episode: typeof podcastEpisodes.$inferSelect | undefined,
	podcastEpisodeId: string,
	audioKey: string,
): Promise<{
	revision: PodcastEpisodeScript | null
	interim: InterimPodcastEpisode
	storagePrefix: string
	publishedAt: Date
	stagedScriptInspectionId?: string
}> {
	const revision = await readRecordedInspectionRevision(episode?.inspectionId, podcastEpisodeId, audioKey)
	const interim = revision ? interimEdition(episode) : undefined
	// Preserve the public date, path and previous upload until replacement.
	return {
		revision,
		interim,
		stagedScriptInspectionId: revision ? (episode?.inspectionId ?? undefined) : undefined,
		storagePrefix: toRecordedStoragePrefix(podcastEpisodeId, audioKey),
		publishedAt: interim && episode?.publishedAt ? episode.publishedAt : new Date(),
	}
}
// Retain the routing fields only for an already published episode.
export type InterimPodcastEpisode = SavePodcastEpisodeAsPublishedOptions["interim"]
function interimEdition(episode: typeof podcastEpisodes.$inferSelect | undefined): InterimPodcastEpisode {
	if (episode?.status !== "published") {
		return undefined
	}
	const { audioKey, episodeNumber, season } = episode
	return audioKey && episodeNumber && season ? { audioKey, episodeNumber, season } : undefined
}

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
	const [podcastEpisode] = await db.select().from(podcastEpisodes).where(eq(podcastEpisodes.id, podcastEpisodeId))
	// Match the staged recording with the new upload before replacing an interim edition.
	const { revision, interim, storagePrefix, stagedScriptInspectionId, publishedAt } = await recordingEdition(
		podcastEpisode,
		podcastEpisodeId,
		encodedPodcastEpisode.audioKey,
	)
	// Remove only files from this recording if publication loses a race.
	const recordedAudioKeys = [
		encodedPodcastEpisode.audioKey,
		...recordedChapterPositions.map((position) => toPodcastEpisodeChapterKey(storagePrefix, position)),
	]
	if (
		!podcastEpisode ||
		(podcastEpisode.status !== "recording" && !interim) ||
		(storagePrefix !== podcastEpisodeId && !revision)
	) {
		return stoppedRecordingOutcome(podcastEpisode?.status, recordedAudioKeys)
	}

	// throw an error if the Podcast Episode has no Topic or no script
	const savedScript = revision ?? podcastEpisode.script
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
	const savePodcastEpisodeAsPublishedOptions = {
		stagedScriptInspectionId,
		interim,
		topicId: podcastEpisode.topicId,
		podcastEpisodeId,
		podcastEpisodeScript: recordedScript,
		shortenedSummary:
			leftOutChapterCount > 0 && podcastEpisode.kind === "scan" ? toShortenedEpisodeSummary(recordedScript) : undefined,
		plannedFindings,
		encodedPodcastEpisode,
		publishedAt,
		isShort: podcastEpisode.isShort,
		recordedChapterKeys: recordedChapterPositions.flatMap((position) =>
			toPodcastEpisodeChapterKeys(storagePrefix, savedScript, position),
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

		// A staged replacement can fail while the original is still published.
		await discardInspectionRecordings(transaction, [podcastEpisodeId])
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
