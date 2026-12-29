import type { PodcastEpisodeScript } from "@carlnotes/contracts/podcast"
import { type DbTransaction, db } from "@carlnotes/db"
import { PENDING_INSPECTION_FILM_STEP_KEY } from "@carlnotes/db/inspectionExecution"
import { assertPersonalSourcesConverted, lockPersonalSourcesTopic } from "@carlnotes/db/personalSourcesLocks"
import { inspectionSteps } from "@carlnotes/db/schema/inspections"
import { podcastEpisodeChapters, podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { clearPendingObjectDeletions, recordPendingObjectDeletions } from "@carlnotes/db/store"
import { and, eq, max, ne } from "drizzle-orm"
import { savePodcastEpisodeVector } from "../meanVectors"
import { readInspectionRevision, retireInspectionRevision } from "./inspectionRevision"
import type { EncodedPodcastEpisode } from "./podcastEpisodeAudio"
import { toPodcastEpisodeChapterRows } from "./podcastEpisodeChapterRows"
import type { SelectedPodcastEpisodeFinding } from "./podcastEpisodeFindings"
import type { InterimPodcastEpisode, PublishPodcastEpisodeOptions } from "./publishPodcastEpisode"
import { markPodcastEpisodesRemoved, toPodcastEpisodeAudioKeys } from "./removePodcastEpisode"

export type SavePodcastEpisodeAsPublishedOptions = Pick<
	PublishPodcastEpisodeOptions,
	"inspectionChapterSources" | "inspectionVisuals"
> & {
	topicId: string
	podcastEpisodeId: string
	podcastEpisodeScript: PodcastEpisodeScript
	shortenedSummary?: { title: string; description: string }
	plannedFindings: SelectedPodcastEpisodeFinding[]
	encodedPodcastEpisode: EncodedPodcastEpisode
	publishedAt: Date
	stagedScriptInspectionId?: string
	interim?: { audioKey: string; episodeNumber: number; season: number }
	isShort: boolean
	recordedChapterKeys: string[]
}

type SavedPodcastEpisode = {
	hasReplacedEpisodes: boolean
	podcastEpisodeNumber: number
	audioKeysToDelete: string[]
	mentionedUserIds: string[]
}

type ReplaceShortPodcastEpisodesOptions = { transaction: DbTransaction; topicId: string; podcastEpisodeId: string }

type ReplacedShortPodcastEpisodes = { objectKeys: string[]; mentionedUserIds: string[] }

// Retire the staged script and any chapters replaced by this recording.
async function retireDraft(
	transaction: DbTransaction,
	podcastEpisodeId: string,
	stagedScriptInspectionId: string | undefined,
	interim: InterimPodcastEpisode,
	audioKey: string,
): Promise<void> {
	if (!stagedScriptInspectionId) {
		return
	}
	// Remove only the old chapters after winning the conditional publish.
	await retireInspectionRevision(transaction, stagedScriptInspectionId, podcastEpisodeId, audioKey)
	if (interim) {
		await transaction
			.delete(podcastEpisodeChapters)
			.where(eq(podcastEpisodeChapters.podcastEpisodeId, podcastEpisodeId))
	}
}
/**
 * Publishes the audio and chapter list together, preserving an interim edition’s number.
 */
export async function savePodcastEpisodeAsPublished({
	stagedScriptInspectionId,
	interim,
	topicId,
	podcastEpisodeId,
	podcastEpisodeScript,
	shortenedSummary,
	plannedFindings,
	encodedPodcastEpisode,
	publishedAt,
	isShort,
	recordedChapterKeys,
	inspectionChapterSources,
	inspectionVisuals,
}: SavePodcastEpisodeAsPublishedOptions): Promise<SavedPodcastEpisode | null> {
	const season = interim?.season ?? publishedAt.getUTCFullYear()
	const expectedRecording = interim
		? and(eq(podcastEpisodes.status, "published"), eq(podcastEpisodes.audioKey, interim.audioKey))
		: eq(podcastEpisodes.status, "recording")
	const oldAudio = interim ? [interim.audioKey] : []
	return db.transaction(async (transaction) => {
		// Serialize the first confirmation of Personal sources with publication.
		if (!(await lockPersonalSourcesTopic(transaction, topicId))) {
			throw new Error("The podcast Topic no longer exists")
		}
		await assertPersonalSourcesConverted(transaction, topicId)

		// Keep season numbers unique after removals.
		const [highestPodcastEpisodeNumberRow] = await transaction
			.select({ highestPodcastEpisodeNumber: max(podcastEpisodes.episodeNumber) })
			.from(podcastEpisodes)
			.where(and(eq(podcastEpisodes.topicId, topicId), eq(podcastEpisodes.season, season)))
		const podcastEpisodeNumber =
			interim?.episodeNumber ?? (highestPodcastEpisodeNumberRow?.highestPodcastEpisodeNumber ?? 0) + 1

		// Publish the written title and description with their matching audio.
		const revision = await readInspectionRevision(stagedScriptInspectionId, podcastEpisodeId, transaction)
		// Require the expected edition before swapping scripts.
		const publishedRows = await transaction
			.update(podcastEpisodes)
			.set({
				status: "published",
				script: podcastEpisodeScript,
				...shortenedSummary,
				...revision?.titles,
				season,
				episodeNumber: podcastEpisodeNumber,
				audioKey: encodedPodcastEpisode.audioKey,
				audioByteSize: encodedPodcastEpisode.audioByteSize,
				durationSeconds: encodedPodcastEpisode.durationSeconds,
				musicBounds: encodedPodcastEpisode.musicBounds,
				...(inspectionVisuals && { inspectionVisuals }),
				publishedAt,
			})
			.where(and(eq(podcastEpisodes.id, podcastEpisodeId), expectedRecording))
			.returning({ id: podcastEpisodes.id })
		if (publishedRows.length === 0) {
			return null
		}

		// A previous failed attempt may have queued this replacement's audio for cleanup.
		if (stagedScriptInspectionId) {
			await clearPendingObjectDeletions([encodedPodcastEpisode.audioKey], transaction)
			// Retain the render request if the earlier film still owns the workflow ID.
			await transaction
				.insert(inspectionSteps)
				.values({
					inspectionId: stagedScriptInspectionId,
					topicId,
					stepKey: PENDING_INSPECTION_FILM_STEP_KEY,
					revision: 0,
					payload: true,
				})
				.onConflictDoNothing()
		}
		// Swap chapters and retire the draft under the same episode lock as the audio.
		await retireDraft(transaction, podcastEpisodeId, stagedScriptInspectionId, interim, encodedPodcastEpisode.audioKey)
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

		// Build the Scan vector from its chapter Resources.
		if (!inspectionChapterSources) {
			await savePodcastEpisodeVector(podcastEpisodeId, transaction)
		}

		// Retire earlier short episodes only for a new short episode.
		const { objectKeys: replacedObjectKeys, mentionedUserIds } = isShort
			? await replaceShortPodcastEpisodes({ transaction, topicId, podcastEpisodeId })
			: { objectKeys: [], mentionedUserIds: [] }

		// Queue temporary and superseded audio for deletion after commit.
		const audioKeysToDelete = [...recordedChapterKeys, ...replacedObjectKeys, ...oldAudio]
		await recordPendingObjectDeletions({ handle: transaction, objectKeys: audioKeysToDelete })
		return {
			hasReplacedEpisodes: replacedObjectKeys.length > 0,
			podcastEpisodeNumber,
			audioKeysToDelete,
			mentionedUserIds,
		}
	})
}

// Preserve earlier chapter links when retiring short recordings.
async function replaceShortPodcastEpisodes({
	transaction,
	topicId,
	podcastEpisodeId,
}: ReplaceShortPodcastEpisodesOptions): Promise<ReplacedShortPodcastEpisodes> {
	// Select only other published short episodes on this Topic.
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

	// Remove their films and release their home positions.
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
