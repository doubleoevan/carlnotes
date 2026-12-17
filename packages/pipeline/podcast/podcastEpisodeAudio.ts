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
import { runFfmpeg } from "@carlnotes/models/ffmpeg"
import { loadOrProvisionUserLiteLLMKey } from "@carlnotes/models/litellm"
import { recordSpeech, SPEECH_BYTES_PER_SECOND, WAV_HEADER_BYTES } from "@carlnotes/models/speech"
import { eq } from "drizzle-orm"
import {
	type InspectionChapterSpeech,
	toInspectionEpisodeTimes,
	toInspectionJoinArguments,
	toInspectionJoinPaths,
	writeChapterMetadataFile,
	writeThemeCueFiles,
} from "./inspectionPodcastEpisodeMix"
import { claimInspectionSpeech, clearInspectionSpeech, settleInspectionSpeech } from "./inspectionSpeech"
import { type ChapterClip, toChapterClips, toChapterTurns } from "./podcastEpisodeScript"
import { loadThemeClips, type ThemeClips, toThemedEpisodeTimes, toThemeMix } from "./podcastEpisodeTheme"
import { assertPodcastPersonalSourcesConverted } from "./podcastPersonalSourcesMigration"
import { addPodcastEpisodeCost } from "./writePodcastEpisodeScript"

// the podcast loudness. -16 LUFS with a true peak of -1.5 dB, measured as mono
const LOUDNESS_FILTER = "loudnorm=I=-16:TP=-1.5:LRA=11:dual_mono=true"

// the finished file. a 64 kbps mono MP3 at 44.1 kHz, about 14 MB for 30 minutes
const MP3_BITRATE = "64k"
const MP3_SAMPLE_RATE = "44100"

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
		.select({ status: podcastEpisodes.status, script: podcastEpisodes.script })
		.from(podcastEpisodes)
		.where(eq(podcastEpisodes.id, podcastEpisodeId))
	if (podcastEpisode?.status !== "recording") {
		throw new SpeechFailedError(`episode ${podcastEpisodeId} is no longer recording`, false)
	}

	// the chapter's turns from the script
	const turns = podcastEpisode.script ? toChapterTurns(podcastEpisode.script)[position] : undefined
	if (!podcastEpisode.script || !turns) {
		throw new SpeechFailedError(`episode ${podcastEpisodeId} has no chapter ${position} to record`, false)
	}

	// an inspection chapter records each of its clips as its own speech call, in order
	const recordOptions = { podcastEpisodeId, billedUserId, speechTier }
	const chapterKey = toPodcastEpisodeChapterKey(podcastEpisodeId, position)
	const scriptChapter = podcastEpisode.script.segments.flatMap((segment) => segment.chapters)[position]
	if (scriptChapter?.parts) {
		const clips = await recordChapterClips({
			...recordOptions,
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
	position,
	clips,
	...recordOptions
}: SpeechRecordingOptions & { position: number; clips: ChapterClip[] }): Promise<RecordedClip[]> {
	const recordedClips: RecordedClip[] = []
	for (const [clipIndex, { partIndex, turns }] of clips.entries()) {
		// each clip is stored under its own key, so a retry records only the clips still missing
		const clipKey = toPodcastEpisodeChapterClipKey(recordOptions.podcastEpisodeId, position, clipIndex)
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
	const temporaryDirectory = await mkdtemp(join(tmpdir(), "episode-"))
	try {
		const chapterFiles = orderedChapters.map((recordedChapter) => toChapterFiles(temporaryDirectory, recordedChapter))
		await Promise.all(
			chapterFiles
				.flat()
				.map(({ clipKey, path }) => downloadPodcastEpisodeFile({ key: clipKey, filePath: path, signal })),
		)

		// join the files into the MP3 with the Scan's theme mix or the inspection's cues
		const audioPath = join(temporaryDirectory, "audio.mp3")
		const joinOptions = { temporaryDirectory, chapterFiles, audioPath, signal }
		const episodeTimes = inspectionMix
			? await joinInspectionFiles({ ...joinOptions, inspectionMix })
			: await joinScanFiles(joinOptions)

		// store the finished file
		const audioKey = toPodcastEpisodeAudioKey(podcastEpisodeId)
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

// one downloaded file of a chapter: its stored key, its byte size, its part, and its path on disk
type ChapterFile = RecordedClip & { path: string }

// the files one join reads, in order, and what it writes
type JoinRecordedFilesOptions = {
	temporaryDirectory: string
	chapterFiles: ChapterFile[][]
	audioPath: string
	signal?: AbortSignal
}

// the times an encode returns before its length is rounded
type JoinedEpisodeTimes = Pick<EncodedPodcastEpisode, "chapterTimes" | "musicBounds" | "partTimes"> & {
	durationSeconds: number
}

// a chapter's files on disk: a Scan chapter's audio, or each clip of an inspection chapter
function toChapterFiles(temporaryDirectory: string, recordedChapter: RecordedChapter): ChapterFile[] {
	const { position, chapterKey, byteSize, clips } = recordedChapter
	if (!clips) {
		return [{ clipKey: chapterKey, byteSize, partIndex: 0, path: join(temporaryDirectory, `${position}.wav`) }]
	}
	return clips.map((clip, clipIndex) => ({ ...clip, path: join(temporaryDirectory, `${position}-${clipIndex}.wav`) }))
}

// join a Scan's chapters with the theme mixed under the talk, and return the chapters' times shifted by the intro's
// lead and the length with the outro's tail
async function joinScanFiles({
	temporaryDirectory,
	chapterFiles,
	audioPath,
	signal,
}: JoinRecordedFilesOptions): Promise<JoinedEpisodeTimes> {
	// the talk's chapter times from the chapters' byte sizes, which place the outro, and the theme clips on disk
	const chapterPaths = chapterFiles.flatMap((files) => files.map(({ path }) => path))
	const speechChapterTimes = toChapterTimes(chapterFiles.map((files) => toTotalByteSize(files)))
	const speechSeconds = speechChapterTimes.at(-1)?.endSeconds ?? 0
	const themeClips = await loadThemeClips()

	// join, mix in the theme, normalize, and encode in one ffmpeg pass that reads and writes files
	await joinChapterFiles({ temporaryDirectory, chapterPaths, audioPath, themeClips, speechSeconds, signal })
	return toThemedEpisodeTimes(speechChapterTimes, themeClips)
}

// join an inspection's chapters back to back between the opening and closing theme cues with the chapter markers, and
// return each chapter's and part's times with the cues counted in
async function joinInspectionFiles({
	temporaryDirectory,
	chapterFiles,
	audioPath,
	signal,
	inspectionMix,
}: JoinRecordedFilesOptions & { inspectionMix: InspectionMix }): Promise<JoinedEpisodeTimes> {
	// the cues on disk, and the times from each part's clips
	const cueFiles = await writeThemeCueFiles({ temporaryDirectory, themeClips: await loadThemeClips(), signal })
	const chapterSpeeches = chapterFiles.map(toChapterSpeech)
	const episodeTimes = toInspectionEpisodeTimes(chapterSpeeches, cueFiles)

	// the concat list of the cues and clips, and the markers at the chapters' times
	const chapterListPath = join(temporaryDirectory, "chapters.txt")
	const joinPaths = toInspectionJoinPaths(
		cueFiles,
		chapterFiles.map((files) => files.map(({ path }) => path)),
	)
	await Bun.write(chapterListPath, joinPaths.map((joinPath) => `file '${joinPath}'`).join("\n"))
	const { chapterTitles } = inspectionMix
	const metadataPath = await writeChapterMetadataFile({
		temporaryDirectory,
		chapterTitles,
		chapterTimes: episodeTimes.chapterTimes,
	})

	// join, normalize, and encode with the markers in one ffmpeg pass
	const encodeArguments = toEncodeArguments(audioPath)
	const joinArguments = toInspectionJoinArguments({
		chapterListPath,
		metadataPath,
		loudnessFilter: LOUDNESS_FILTER,
		encodeArguments,
	})
	await runFfmpeg({ ffmpegArguments: joinArguments, timeoutMs: AUDIO_JOIN_TIMEOUT_MS, signal })
	return episodeTimes
}

/**
 * Returns a chapter's speech in seconds for each of its parts, from its clips' byte sizes.
 */
export function toChapterSpeech(files: Pick<RecordedClip, "byteSize" | "partIndex">[]): InspectionChapterSpeech {
	const partSeconds = Array.from({ length: Math.max(...files.map(({ partIndex }) => partIndex)) + 1 }, () => 0)
	for (const { partIndex, byteSize } of files) {
		partSeconds[partIndex] = (partSeconds[partIndex] ?? 0) + toWavSeconds(byteSize)
	}
	return { partSeconds }
}

// the files' bytes together, counting each file's header once so the total's length is the files' lengths together
function toTotalByteSize(files: ChapterFile[]): number {
	const audioByteSize = files.reduce((total, { byteSize }) => total + Math.max(0, byteSize - WAV_HEADER_BYTES), 0)
	return audioByteSize + WAV_HEADER_BYTES
}

// a WAV file's length in seconds, from its audio bytes divided by the bytes that one second takes
function toWavSeconds(wavByteSize: number): number {
	return Math.max(0, wavByteSize - WAV_HEADER_BYTES) / SPEECH_BYTES_PER_SECOND
}

/**
 * Returns where each chapter starts and ends, from the byte sizes of the chapters' WAV files in order.
 */
export function toChapterTimes(wavByteSizes: number[]): ChapterTime[] {
	let startSeconds = 0
	return wavByteSizes.map((wavByteSize) => {
		// each chapter starts where the one before it ends
		const chapterSeconds = toWavSeconds(wavByteSize)
		const chapterTime = { startSeconds, endSeconds: startSeconds + chapterSeconds }
		startSeconds = chapterTime.endSeconds
		return chapterTime
	})
}

// how long the join may run before it is killed. a full podcast episode's join took under two minutes on one core
const AUDIO_JOIN_TIMEOUT_MS = 8 * 60 * 1000

// one join. the temporary directory that the join works in, the chapter files in order, the file that the join writes,
// the theme clips that exist, the talk's length that places the outro, whether the theme is mixed in, which a
// Podcast Episode does and a Topic Post Discussion does not, and a signal that kills the join once it aborts
export type JoinChapterFilesOptions = {
	temporaryDirectory: string
	chapterPaths: string[]
	audioPath: string
	// what the join mixes in, and what stops it
	themeClips: ThemeClips
	speechSeconds: number
	hasThemeMix?: boolean
	signal?: AbortSignal
}

/**
 * Runs ffmpeg's concat demuxer over the chapter files, mixing in the theme clips, normalizing the loudness,
 * and encoding the MP3. The join is killed after eight minutes or once the signal aborts.
 */
export async function joinChapterFiles({
	temporaryDirectory,
	chapterPaths,
	audioPath,
	themeClips,
	speechSeconds,
	hasThemeMix,
	signal,
}: JoinChapterFilesOptions): Promise<void> {
	// the concat demuxer reads its inputs from a list file
	const chapterListPath = join(temporaryDirectory, "chapters.txt")
	await Bun.write(chapterListPath, chapterPaths.map((chapterPath) => `file '${chapterPath}'`).join("\n"))

	// run ffmpeg over the chapters and the theme clips, which writes the MP3 at the audio path
	const joinArguments = toJoinArguments({ chapterListPath, audioPath, themeClips, speechSeconds, hasThemeMix })
	await runFfmpeg({ ffmpegArguments: joinArguments, timeoutMs: AUDIO_JOIN_TIMEOUT_MS, signal })
}

// one join's arguments: the join's own options, with the chapters' list file in place of the chapter files
type ToJoinArgumentsOptions = Omit<JoinChapterFilesOptions, "temporaryDirectory" | "chapterPaths"> & {
	chapterListPath: string
}

/**
 * Returns ffmpeg's arguments for one join: the chapters through the concat demuxer, the theme clips if the theme is
 * mixed in and any exist, the loudness filter, and the encode of one channel at the MP3's bitrate and sample rate.
 */
export function toJoinArguments({
	chapterListPath,
	audioPath,
	themeClips,
	speechSeconds,
	hasThemeMix = true,
}: ToJoinArgumentsOptions): string[] {
	// read the chapters through the concat demuxer, and overwrite the output without a prompt
	const chapterArguments = ["-y", "-f", "concat", "-safe", "0", "-i", chapterListPath]
	const encodeArguments = toEncodeArguments(audioPath)

	// with the theme mix off, or with no theme clip, normalize the talk alone
	if (!hasThemeMix || (!themeClips.intro && !themeClips.outro)) {
		return [...chapterArguments, "-af", LOUDNESS_FILTER, ...encodeArguments]
	}

	// otherwise mix the clips under the talk, normalize the mix, and encode the mix
	const themeMix = toThemeMix({ themeClips, speechSeconds, loudnessFilter: LOUDNESS_FILTER })
	return [
		...chapterArguments,
		...themeMix.inputArguments,
		"-filter_complex",
		themeMix.filterGraph,
		"-map",
		"[mixed]",
		...encodeArguments,
	]
}

// the encode of one channel at the MP3's bitrate and sample rate into the audio path
function toEncodeArguments(audioPath: string): string[] {
	return ["-ac", "1", "-ar", MP3_SAMPLE_RATE, "-c:a", "libmp3lame", "-b:a", MP3_BITRATE, audioPath]
}
