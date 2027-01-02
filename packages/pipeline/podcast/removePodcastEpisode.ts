// removing a Podcast Episode, marking Podcast Episodes removed with their films, and the keys of the stored audio and
// films of one Podcast Episode or of every Podcast Episode of a Topic

import type { PodcastEpisodeScript } from "@carlnotes/contracts/podcast"
import { type DbHandle, type DbTransaction, db } from "@carlnotes/db"
import { releasePodcastEpisodeHomeOrder, releaseTopicVideoHomeOrders } from "@carlnotes/db/podcastEpisodeHomeOrder"
import { releasePodcastEpisodeProfileOrder, releaseTopicVideoProfileOrders } from "@carlnotes/db/profileOrder"
import {
	podcastEpisodeChapters,
	podcastEpisodeListens,
	podcastEpisodes,
	topicVideos,
} from "@carlnotes/db/schema/podcast"
import { comments, reactions } from "@carlnotes/db/schema/social"
import {
	deleteStoredObjects,
	recordPendingObjectDeletions,
	toPodcastEpisodeAudioKey,
	toPodcastEpisodeChapterClipKey,
	toPodcastEpisodeChapterKey,
} from "@carlnotes/db/store"
import { toTopicVideoKeys } from "@carlnotes/db/topicVideoKeys"
import { clearUnseenCommentMentions, loadPodcastEpisodeMentionedUserIds } from "@carlnotes/db/unseenCommentMentions"
import { clearVisitorPagesOfTopic } from "@carlnotes/db/visitorPageCaches"
import { and, asc, eq, gt, inArray } from "drizzle-orm"
import { rebuildTopicDashboardsById } from "../dashboardRebuild"
import { deletePodcastEpisodeVectors } from "../meanVectors"
import { toPodcastEpisodeImageObjectKeys } from "../topicImages/topicImageFiles"
import {
	readInspectionRevision,
	retireInspectionRevision,
	toRecordedStoragePrefix,
	toResumedPodcastEpisodeStoragePrefix,
} from "./inspectionRevision"
import { toChapterClips, toChapterTurns } from "./podcastEpisodeScript"

/**
 * Removes a published or failed Podcast Episode and keeps its row as removed with its season, episode number, and cost.
 * Returns whether there was a Podcast Episode to remove.
 */
export async function removePodcastEpisode(podcastEpisodeId: string): Promise<boolean> {
	// remove only a published or failed Podcast Episode. a recording Podcast Episode belongs to its workflow
	const [podcastEpisode] = await db
		.select({
			id: podcastEpisodes.id,
			status: podcastEpisodes.status,
			audioKey: podcastEpisodes.audioKey,
			script: podcastEpisodes.script,
			imageHash: podcastEpisodes.imageHash,
			topicId: podcastEpisodes.topicId,
		})
		.from(podcastEpisodes)
		.where(eq(podcastEpisodes.id, podcastEpisodeId))
	if (podcastEpisode?.status !== "published" && podcastEpisode?.status !== "failed") {
		return false
	}

	// read the audio keys while the script still names the chapters, and the image's keys
	const audioAndImageKeys = [
		...toPodcastEpisodeAudioKeys(podcastEpisode),
		...(podcastEpisode.imageHash ? toPodcastEpisodeImageObjectKeys(podcastEpisode.id, podcastEpisode.imageHash) : []),
	]

	// delete the chapters and the listens, keep the row as removed, and record every key with its film's, in one
	// transaction
	const { objectKeys, mentionedUserIds } = await db.transaction(async (transaction) => {
		// a featured podcast episode leaves the home and its topic owner's featured profile items
		await releasePodcastEpisodeHomeOrder(podcastEpisodeId, transaction)
		await releasePodcastEpisodeProfileOrder(podcastEpisodeId, transaction)
		// delete the chapters, so a later Podcast Episode may narrate the Findings again
		await transaction
			.delete(podcastEpisodeChapters)
			.where(eq(podcastEpisodeChapters.podcastEpisodeId, podcastEpisodeId))
		const removedPodcastEpisodes = await markPodcastEpisodesRemoved(transaction, [podcastEpisodeId])
		const removedObjectKeys = [...audioAndImageKeys, ...removedPodcastEpisodes.filmKeys]
		await recordPendingObjectDeletions({ handle: transaction, objectKeys: removedObjectKeys })
		return { objectKeys: removedObjectKeys, mentionedUserIds: removedPodcastEpisodes.mentionedUserIds }
	})

	// delete the audio and the film once the row is marked, without holding the caller, and clear the cached unseen
	// Comment Mentions that its Comments held
	void deleteStoredObjects(objectKeys)
	await clearUnseenCommentMentions(mentionedUserIds)

	// the removed podcast episode leaves its topic's visitor pages and Dashboards at once
	if (podcastEpisode.topicId) {
		await Promise.all([
			clearVisitorPagesOfTopic(podcastEpisode.topicId),
			rebuildTopicDashboardsById(podcastEpisode.topicId),
		])
	}
	return true
}

// what marking Podcast Episodes removed leaves for its caller: the films' stored keys, to record as pending deletions
// in the same transaction, and the users whose cached unseen Comment Mentions to clear after the commit
export type RemovedPodcastEpisodes = { filmKeys: string[]; mentionedUserIds: string[] }

/**
 * Deletes the Podcast Episodes' listen state, vectors, reactions, comments, and films and marks their rows removed, with
 * no script and no audio fields. Their chapters stay, so the Findings that they narrated still count as narrated.
 * Returns the films' stored keys and the users that the deleted comments mentioned.
 */
export async function markPodcastEpisodesRemoved(
	transaction: DbTransaction,
	podcastEpisodeIds: string[],
): Promise<RemovedPodcastEpisodes> {
	// count each film's chapters while its podcast episode still holds the script
	const chapterCounts = await loadTopicVideoChapterCounts(transaction, podcastEpisodeIds)

	// delete the listens and the vectors
	await transaction
		.delete(podcastEpisodeListens)
		.where(inArray(podcastEpisodeListens.podcastEpisodeId, podcastEpisodeIds))
	await deletePodcastEpisodeVectors(podcastEpisodeIds, transaction)

	// delete the reactions and the comments, which the kept row would otherwise keep, after reading who the comments
	// mention
	const mentionedUserIds = await loadPodcastEpisodeMentionedUserIds(podcastEpisodeIds, transaction)
	await transaction.delete(reactions).where(inArray(reactions.podcastEpisodeId, podcastEpisodeIds))
	await transaction.delete(comments).where(inArray(comments.podcastEpisodeId, podcastEpisodeIds))

	// Retire any replacement under the same lock as an owner removal.
	await discardInspectionRecordings(transaction, podcastEpisodeIds)
	// mark each row removed, and clear its script, its audio fields, and its image
	await transaction
		.update(podcastEpisodes)
		.set({
			status: "removed",
			script: null,
			audioKey: null,
			audioByteSize: null,
			durationSeconds: null,
			imageHash: null,
		})
		.where(inArray(podcastEpisodes.id, podcastEpisodeIds))

	// a featured film leaves the home and its topic owner's featured profile items. then delete the films, which the kept row would
	// otherwise keep, and return their keys with the mentioned users
	await releaseTopicVideoHomeOrders(podcastEpisodeIds, transaction)
	await releaseTopicVideoProfileOrders(podcastEpisodeIds, transaction)
	const filmRows = await transaction
		.delete(topicVideos)
		.where(inArray(topicVideos.podcastEpisodeId, podcastEpisodeIds))
		.returning(TOPIC_VIDEO_KEY_COLUMNS)
	const filmKeys = filmRows.flatMap((filmRow) =>
		toTopicVideoKeys({ ...filmRow, chapterCount: chapterCounts.get(filmRow.podcastEpisodeId) ?? 0 }),
	)
	return { filmKeys, mentionedUserIds }
}

// the chapter count of each of the podcast episodes that has a film, by podcast episode
async function loadTopicVideoChapterCounts(
	transaction: DbTransaction,
	podcastEpisodeIds: string[],
): Promise<Map<string, number>> {
	const scriptRows = await transaction
		.select({ id: podcastEpisodes.id, script: podcastEpisodes.script })
		.from(podcastEpisodes)
		.innerJoin(topicVideos, eq(topicVideos.podcastEpisodeId, podcastEpisodes.id))
		.where(inArray(podcastEpisodes.id, podcastEpisodeIds))
	return new Map(scriptRows.map((scriptRow) => [scriptRow.id, toChapterCount(scriptRow.script)]))
}

// the film row's columns that hold stored keys, and the two that name its own image's key
const TOPIC_VIDEO_KEY_COLUMNS = {
	introKey: topicVideos.introKey,
	chaptersKey: topicVideos.chaptersKey,
	signOffKey: topicVideos.signOffKey,
	filmKey: topicVideos.filmKey,
	captionsKey: topicVideos.captionsKey,
	podcastEpisodeId: topicVideos.podcastEpisodeId,
	imageHash: topicVideos.imageHash,
}

// the most Podcast Episodes, each with its script, that one read of a Topic's object keys holds at once
const TOPIC_PODCAST_EPISODE_KEYS_PAGE_SIZE = 50

/**
 * Returns the keys of the stored audio and films of every Podcast Episode of a Topic, finished audio and chapter audio
 * alike, for a Topic's delete to record while the rows still hold their scripts.
 */
export async function loadTopicPodcastEpisodeObjectKeys(topicId: string, handle: DbHandle = db): Promise<string[]> {
	// the keys so far, and the id that the next page starts after
	const objectKeys: string[] = []
	let afterPodcastEpisodeId: string | null = null
	while (true) {
		// read the next page of the Topic's Podcast Episodes by id with their films' keys. a Podcast Episode has at most
		// one film, so the join keeps one row for each Podcast Episode
		const topicFilter = eq(podcastEpisodes.topicId, topicId)
		const podcastEpisodeRows = await handle
			.select({
				id: podcastEpisodes.id,
				audioKey: podcastEpisodes.audioKey,
				script: podcastEpisodes.script,
				...TOPIC_VIDEO_KEY_COLUMNS,
				episodeImageHash: podcastEpisodes.imageHash,
			})
			.from(podcastEpisodes)
			.leftJoin(topicVideos, eq(topicVideos.podcastEpisodeId, podcastEpisodes.id))
			.where(afterPodcastEpisodeId ? and(topicFilter, gt(podcastEpisodes.id, afterPodcastEpisodeId)) : topicFilter)
			.orderBy(asc(podcastEpisodes.id))
			.limit(TOPIC_PODCAST_EPISODE_KEYS_PAGE_SIZE)

		// list each one's audio keys and film keys
		for (const podcastEpisodeRow of podcastEpisodeRows) {
			if (podcastEpisodeRow.episodeImageHash) {
				objectKeys.push(...toPodcastEpisodeImageObjectKeys(podcastEpisodeRow.id, podcastEpisodeRow.episodeImageHash))
			}
			// Keep the film image hash separate from the episode cover.
			const chapterCount = toChapterCount(podcastEpisodeRow.script)
			objectKeys.push(
				...toPodcastEpisodeAudioKeys(podcastEpisodeRow),
				...toTopicVideoKeys({ ...podcastEpisodeRow, chapterCount }),
			)
		}

		// stop after a short page, or read the page after the last id
		const lastPodcastEpisodeRow = podcastEpisodeRows.at(-1)
		if (!lastPodcastEpisodeRow || podcastEpisodeRows.length < TOPIC_PODCAST_EPISODE_KEYS_PAGE_SIZE) {
			return objectKeys
		}
		afterPodcastEpisodeId = lastPodcastEpisodeRow.id
	}
}

/**
 * Schedules deletion of staged clips while preserving the published edition.
 */
export async function discardInspectionRecordings(transaction: DbTransaction, ids: string[]): Promise<void> {
	const episodes = await transaction
		.select({ id: podcastEpisodes.id, inspectionId: podcastEpisodes.inspectionId })
		.from(podcastEpisodes)
		.where(and(inArray(podcastEpisodes.id, ids), eq(podcastEpisodes.kind, "inspection")))
		.orderBy(asc(podcastEpisodes.id))
		.for("update")
	// Persist the deletion keys before releasing a staged script.
	for (const { id: podcastEpisodeId, inspectionId } of episodes) {
		const revision = await readInspectionRevision(inspectionId, podcastEpisodeId, transaction)
		// Preserve the active recording's separate keys.
		if (inspectionId && revision) {
			const objectKeys = toPodcastEpisodeAudioKeys({
				id: toResumedPodcastEpisodeStoragePrefix(podcastEpisodeId, revision.recordingId),
				script: revision.script,
			})
			await recordPendingObjectDeletions({ handle: transaction, objectKeys })
			await retireInspectionRevision(transaction, inspectionId, podcastEpisodeId)
		}
	}
}

/**
 * Returns a Podcast Episode's audio keys: its finished audio, and one chapter object for each chapter of its script.
 */
export function toPodcastEpisodeAudioKeys({
	id,
	script,
	audioKey,
}: Pick<typeof podcastEpisodes.$inferSelect, "id" | "script"> & { audioKey?: string | null }): string[] {
	const storagePrefix = audioKey ? toRecordedStoragePrefix(id, audioKey) : id
	const chapterKeys = Array.from({ length: toChapterCount(script) }, (_, position) =>
		script ? toPodcastEpisodeChapterKeys(storagePrefix, script, position) : [],
	)
	return [audioKey ?? toPodcastEpisodeAudioKey(id), ...chapterKeys.flat()]
}

/**
 * Returns the object keys that one chapter's recording stores: the chapter's audio, and an inspection chapter's clips.
 */
export function toPodcastEpisodeChapterKeys(
	podcastEpisodeId: string,
	script: PodcastEpisodeScript,
	position: number,
): string[] {
	const clips = script.segments.flatMap((segment) => segment.chapters)[position]?.parts
		? toChapterClips(script, position)
		: []
	const clipKeys = clips.map((_, clipIndex) => toPodcastEpisodeChapterClipKey(podcastEpisodeId, position, clipIndex))
	return [toPodcastEpisodeChapterKey(podcastEpisodeId, position), ...clipKeys]
}

// how many chapters a script has, or none for a podcast episode with no script
function toChapterCount(script: PodcastEpisodeScript | null): number {
	return script ? toChapterTurns(script).length : 0
}
