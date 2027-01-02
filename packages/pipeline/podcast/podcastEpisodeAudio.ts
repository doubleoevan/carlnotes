// a Podcast Episode's audio. one speech call per chapter, written to object storage, then joined and encoded by ffmpeg.
// audio passes between activities only through object storage. each activity may run on another worker replica
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { PodcastEpisodeMusicBounds } from "@carlnotes/contracts/podcast"
import { db } from "@carlnotes/db"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import {
	downloadPodcastEpisodeFile,
	loadStoredObjectByteSize,
	toPodcastEpisodeAudioKey,
	toPodcastEpisodeChapterClipKey,
	toPodcastEpisodeChapterKey,
	uploadAttachment,
	uploadPodcastEpisodeFile,
} from "@carlnotes/db/store"
import { type SpeechTier, speechCost } from "@carlnotes/models/budget"
import { loadOrProvisionUserLiteLLMKey } from "@carlnotes/models/litellm"
import { recordSpeech } from "@carlnotes/models/speech"
import { eq } from "drizzle-orm"
import {
	readInspectionRevision,
	toRecordedStoragePrefix,
	toResumedPodcastEpisodeStoragePrefix,
} from "./inspectionRevision"
import { claimInspectionSpeech, clearInspectionSpeech, settleInspectionSpeech } from "./inspectionSpeech"
import { joinInspectionFiles, joinScanFiles, toChapterFiles } from "./joinPodcastEpisodeAudio"
import { type ChapterClip, toChapterClips, toChapterTurns } from "./podcastEpisodeScript"
import { assertPodcastPersonalSourcesConverted } from "./podcastPersonalSourcesMigration"
import { addPodcastEpisodeCost } from "./writePodcastEpisodeScript"

// one chapter's recording. the Podcast Episode, the user that the call bills, the chapter's position, and the speech tier
export type RecordPodcastEpisodeChapterOptions = {
	podcastEpisodeId: string
	billedUserId: string
	position: number
	speechTier: SpeechTier
}

// one recorded speech clip of an inspection chapter: where it is stored, how many bytes it is, and its part
export type RecordedClip = { clipKey: string; byteSize: number; partIndex: number }

// a recorded chapter. its position, where its audio is stored, and how many bytes the audio is. an inspection chapter's
// audio is its clips instead
export type RecordedChapter = { position: number; chapterKey: string; byteSize: number; clips?: RecordedClip[] }

// what an inspection podcast episode's encode adds: each recorded chapter's title in order, for its chapter markers
export type InspectionMix = { chapterTitles: string[] }

// where a chapter starts and ends in the Podcast Episode's audio
export type ChapterTime = { startSeconds: number; endSeconds: number }

// the stored Podcast Episode audio. its key, its byte size, its length in seconds, and each chapter's times in order
export type EncodedPodcastEpisode = {
	audioKey: string
	audioByteSize: number
	durationSeconds: number
	chapterTimes: ChapterTime[]
	// older workflow histories may replay the encoded audio without these times
	musicBounds?: PodcastEpisodeMusicBounds
	// each recorded inspection chapter's parts' times, in the chapters' order
	partTimes?: ChapterTime[][]
}

// a speech call that recorded no audio, and whether another attempt can help
export class SpeechFailedError extends Error {
	constructor(
		message: string,
		readonly isRetryable: boolean,
	) {
		super(message)
	}
}

/**
 * Records one chapter as one two-speaker speech call on the billed user's key and writes its audio to object storage.
 * A chapter whose audio an earlier attempt stored is returned as it is, with no speech call and no cost. Throws a
 * SpeechFailedError if the call recorded no audio, or if the row is no longer recording.
 */
export async function recordPodcastEpisodeChapter({
	podcastEpisodeId,
	billedUserId,
	position,
	speechTier,
}: RecordPodcastEpisodeChapterOptions): Promise<RecordedChapter> {
	// read the row's status and the script saved on it. a row that failed or was removed while its workflow went on
	// records nothing more
	const [podcastEpisode] = await db
		.select({
			status: podcastEpisodes.status,
			inspectionId: podcastEpisodes.inspectionId,
			script: podcastEpisodes.script,
		})
		.from(podcastEpisodes)
		.where(eq(podcastEpisodes.id, podcastEpisodeId))
	// A published interim edition remains available throughout the resumed recording.
	const revision = await readInspectionRevision(podcastEpisode?.inspectionId, podcastEpisodeId)
	if (
		!podcastEpisode ||
		(podcastEpisode.status !== "recording" && !(podcastEpisode.status === "published" && revision))
	) {
		throw new SpeechFailedError(`episode ${podcastEpisodeId} is no longer recording`, false)
	}

	// Resolve the script and storage namespace together.
	const storagePrefix = revision
		? toResumedPodcastEpisodeStoragePrefix(podcastEpisodeId, revision.recordingId)
		: podcastEpisodeId
	if (revision) {
		podcastEpisode.script = revision.script
	}
	// the chapter's turns from the script
	const turns = podcastEpisode.script ? toChapterTurns(podcastEpisode.script)[position] : undefined
	if (!podcastEpisode.script || !turns) {
		throw new SpeechFailedError(`episode ${podcastEpisodeId} has no chapter ${position} to record`, false)
	}

	// an inspection chapter records each of its clips as its own speech call, in order
	const recordOptions = { podcastEpisodeId, billedUserId, speechTier }
	const chapterKey = toPodcastEpisodeChapterKey(storagePrefix, position)
	const scriptChapter = podcastEpisode.script.segments.flatMap((segment) => segment.chapters)[position]
	if (scriptChapter?.parts) {
		const clips = await recordChapterClips({
			...recordOptions,
			storagePrefix,
			position,
			clips: toChapterClips(podcastEpisode.script, position),
		})
		const byteSize = clips.reduce((totalByteSize, clip) => totalByteSize + clip.byteSize, 0)
		return { position, chapterKey, byteSize, clips }
	}

	// a Scan's chapter is one speech call
	const byteSize = await recordStoredSpeech({ ...recordOptions, objectKey: chapterKey, turns })
	return { position, chapterKey, byteSize }
}

// a recording's Podcast Episode, the user it bills, and its speech tier
type SpeechRecordingOptions = Omit<RecordPodcastEpisodeChapterOptions, "position">

// record each clip in order under its own key, and return each one's key, size, and part
async function recordChapterClips({
	storagePrefix,
	position,
	clips,
	...recordOptions
}: SpeechRecordingOptions & { storagePrefix: string; position: number; clips: ChapterClip[] }): Promise<
	RecordedClip[]
> {
	const recordedClips: RecordedClip[] = []
	for (const [clipIndex, { partIndex, turns }] of clips.entries()) {
		// each clip is stored under its own key, so a retry records only the clips still missing
		const clipKey = toPodcastEpisodeChapterClipKey(storagePrefix, position, clipIndex)
		const byteSize = await recordStoredSpeech({ ...recordOptions, objectKey: clipKey, turns })
		recordedClips.push({ clipKey, byteSize, partIndex })
	}
	return recordedClips
}

// record the turns as one speech call on the billed user's key, store the audio under its key, and return its byte
// size. audio that an earlier attempt stored is returned with no speech call, so a retry pays for no second call
async function recordStoredSpeech({
	podcastEpisodeId,
	billedUserId,
	speechTier,
	objectKey,
	turns,
}: SpeechRecordingOptions & { objectKey: string; turns: ChapterClip["turns"] }): Promise<number> {
	// audio that an earlier attempt stored
	const storedByteSize = await loadStoredObjectByteSize(objectKey)
	if (storedByteSize !== null) {
		return storedByteSize
	}

	// record the speech on the billed user's key. only a retryable failure is worth another attempt
	const litellmApiKey = await loadOrProvisionUserLiteLLMKey(billedUserId)
	await assertPodcastPersonalSourcesConverted({ podcastEpisodeId })
	const speechClaim = await claimInspectionSpeech(podcastEpisodeId, objectKey)
	if (speechClaim === "unconfirmed") {
		// End this chapter without authorizing another potentially billable request.
		throw new SpeechFailedError("Inspection speech dispatch unconfirmed", false)
	}
	// retry the upload from the encrypted clip before making a new speech call
	if (speechClaim?.audioBytes) {
		await uploadAttachment(objectKey, speechClaim.audioBytes, "audio/wav")
		await clearInspectionSpeech(speechClaim)
		return speechClaim.audioBytes.byteLength
	}
	const recordSpeechResult = await recordSpeech({ turns, speechTier, litellmApiKey })
	if (recordSpeechResult.outcome !== "recorded") {
		const isRetryable = recordSpeechResult.outcome === "retryable"
		// Only a confirmed rejection allows a new dispatch. Keep ambiguous outcomes fenced.
		if (
			speechClaim &&
			((isRetryable && recordSpeechResult.httpStatus === 429) ||
				(recordSpeechResult.outcome === "rejected" &&
					(recordSpeechResult.httpStatus === null ||
						[400, 401, 403, 404, 422].includes(recordSpeechResult.httpStatus))))
		) {
			// release the rejected dispatch before the activity retries
			await settleInspectionSpeech(podcastEpisodeId, speechClaim)
		}
		// preserve the failure for the recording activity
		throw new SpeechFailedError(`the speech call failed: ${recordSpeechResult.reason}`, isRetryable)
	}

	// record what the call cost before the audio is stored, so a failed upload still counts the paid call
	const { inputTokens, audioTokens } = recordSpeechResult
	const costDollars = speechCost({ speechTier, inputTokens, audioTokens })
	if (speechClaim) {
		await settleInspectionSpeech(podcastEpisodeId, speechClaim, {
			costDollars,
			audioBytes: recordSpeechResult.audioBytes,
		})
	} else {
		await addPodcastEpisodeCost(podcastEpisodeId, costDollars)
	}

	// store the audio under the Podcast Episode's temporary chapter prefix
	await assertPodcastPersonalSourcesConverted({ podcastEpisodeId })
	await uploadAttachment(objectKey, recordSpeechResult.audioBytes, "audio/wav")
	if (speechClaim) {
		await clearInspectionSpeech(speechClaim)
	}
	return recordSpeechResult.audioBytes.byteLength
}

/**
 * Joins the recorded chapters into one normalized MP3 on temporary files and stores it. An inspection podcast
 * episode's mix joins its theme cues before the first chapter and after the last and writes its chapter markers.
 * Returns the stored file with each chapter's times. An aborted signal stops the downloads, the join, and the upload.
 */
export async function encodePodcastEpisode(
	podcastEpisodeId: string,
	recordedChapters: RecordedChapter[],
	signal?: AbortSignal,
	inspectionMix?: InspectionMix,
): Promise<EncodedPodcastEpisode> {
	// download each chapter's audio, or an inspection chapter's clips, in Podcast Episode order to a temporary directory
	// that only this call uses
	await assertPodcastPersonalSourcesConverted({ podcastEpisodeId })
	const orderedChapters = recordedChapters.toSorted((first, second) => first.position - second.position)
	// Keep a retry from replacing the public recording with chapters from two editions.
	const storagePrefix = recordingStoragePrefix(podcastEpisodeId, orderedChapters)
	// Isolate temporary files from concurrent recordings.
	const temporaryDirectory = await mkdtemp(join(tmpdir(), "episode-"))
	try {
		const chapterFiles = orderedChapters.map((recordedChapter) => toChapterFiles(temporaryDirectory, recordedChapter))
		await Promise.all(
			chapterFiles
				.flat()
				.map(({ clipKey, path: filePath }) => downloadPodcastEpisodeFile({ key: clipKey, filePath, signal })),
		)

		// join the files into the MP3 with the Scan's theme mix or the inspection's cues
		const audioPath = join(temporaryDirectory, "audio.mp3")
		const joinOptions = { temporaryDirectory, chapterFiles, audioPath, signal }
		const episodeTimes = inspectionMix
			? await joinInspectionFiles({ ...joinOptions, inspectionMix })
			: await joinScanFiles(joinOptions)

		// Keep the interim audio playable through the upload.
		const audioKey = toPodcastEpisodeAudioKey(storagePrefix)
		await uploadPodcastEpisodeFile({ key: audioKey, filePath: audioPath, contentType: "audio/mpeg", signal })
		return {
			audioKey,
			audioByteSize: Bun.file(audioPath).size,
			...episodeTimes,
			durationSeconds: Math.round(episodeTimes.durationSeconds),
		}
	} finally {
		await rm(temporaryDirectory, { recursive: true, force: true })
	}
}

// Match every recorded clip to its edition, including chapters composed entirely of clips.
function recordingStoragePrefix(podcastEpisodeId: string, chapters: RecordedChapter[]): string {
	const first = chapters[0]
	const prefix = toRecordedStoragePrefix(podcastEpisodeId, first?.chapterKey || first?.clips?.[0]?.clipKey || "")
	for (const { chapterKey, clips, position } of chapters) {
		if (chapterKey && chapterKey !== toPodcastEpisodeChapterKey(prefix, position)) {
			throw new Error("Cannot combine chapters from different recordings")
		}
		// A clip-only chapter has no standalone audio file to check.
		if (clips?.some(({ clipKey }) => toRecordedStoragePrefix(podcastEpisodeId, clipKey) !== prefix)) {
			throw new Error("Cannot combine clips from different recordings")
		}
	}
	return prefix
}
