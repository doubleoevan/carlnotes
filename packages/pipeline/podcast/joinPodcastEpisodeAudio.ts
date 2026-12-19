import { join } from "node:path"
import { runFfmpeg } from "@carlnotes/models/ffmpeg"
import { SPEECH_BYTES_PER_SECOND, WAV_HEADER_BYTES } from "@carlnotes/models/speech"
import {
	type InspectionChapterSpeech,
	toInspectionEpisodeTimes,
	toInspectionJoinArguments,
	toInspectionJoinPaths,
	writeChapterMetadataFile,
	writeThemeCueFiles,
} from "./inspectionPodcastEpisodeMix"
import type {
	ChapterTime,
	EncodedPodcastEpisode,
	InspectionMix,
	RecordedChapter,
	RecordedClip,
} from "./podcastEpisodeAudio"
import { loadThemeClips, type ThemeClips, toThemedEpisodeTimes, toThemeMix } from "./podcastEpisodeTheme"

// Normalize podcast audio to the target loudness.
const LOUDNESS_FILTER = "loudnorm=I=-16:TP=-1.5:LRA=11:dual_mono=true"

// Encode mono speech at the episode bitrate.
const MP3_BITRATE = "64k"
const MP3_SAMPLE_RATE = "44100"

type ChapterFile = RecordedClip & { path: string }

type JoinRecordedFilesOptions = {
	temporaryDirectory: string
	chapterFiles: ChapterFile[][]
	audioPath: string
	signal?: AbortSignal
}

type JoinedEpisodeTimes = Pick<EncodedPodcastEpisode, "chapterTimes" | "musicBounds" | "partTimes"> & {
	durationSeconds: number
}

/**
 * Orders the recorded chapter files for the audio mix.
 */
export function toChapterFiles(temporaryDirectory: string, recordedChapter: RecordedChapter): ChapterFile[] {
	const { position, chapterKey, byteSize, clips } = recordedChapter
	if (!clips) {
		return [{ clipKey: chapterKey, byteSize, partIndex: 0, path: join(temporaryDirectory, `${position}.wav`) }]
	}
	return clips.map((clip, clipIndex) => ({ ...clip, path: join(temporaryDirectory, `${position}-${clipIndex}.wav`) }))
}

/**
 * Mixes the theme into a Scan recording and offsets chapter times for the intro.
 */
export async function joinScanFiles({
	temporaryDirectory,
	chapterFiles,
	audioPath,
	signal,
}: JoinRecordedFilesOptions): Promise<JoinedEpisodeTimes> {
	// Measure narration before applying the intro offset.
	const chapterPaths = chapterFiles.flatMap((files) => files.map(({ path }) => path))
	const speechChapterTimes = toChapterTimes(chapterFiles.map((files) => toTotalByteSize(files)))
	const speechSeconds = speechChapterTimes.at(-1)?.endSeconds ?? 0
	const themeClips = await loadThemeClips()

	// Normalize the final mix before encoding.
	await joinChapterFiles({ temporaryDirectory, chapterPaths, audioPath, themeClips, speechSeconds, signal })
	return toThemedEpisodeTimes(speechChapterTimes, themeClips)
}

/**
 * Joins Inspection chapters with their opening and closing cues.
 */
export async function joinInspectionFiles({
	temporaryDirectory,
	chapterFiles,
	audioPath,
	signal,
	inspectionMix,
}: JoinRecordedFilesOptions & { inspectionMix: InspectionMix }): Promise<JoinedEpisodeTimes> {
	// Load the cues before measuring chapter offsets.
	const cueFiles = await writeThemeCueFiles({ temporaryDirectory, themeClips: await loadThemeClips(), signal })
	const chapterSpeeches = chapterFiles.map(toChapterSpeech)
	const episodeTimes = toInspectionEpisodeTimes(chapterSpeeches, cueFiles)

	// Preserve the order of the cues and spoken clips.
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

	// Normalize and encode with chapter markers.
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

function toTotalByteSize(files: ChapterFile[]): number {
	const audioByteSize = files.reduce((total, { byteSize }) => total + Math.max(0, byteSize - WAV_HEADER_BYTES), 0)
	return audioByteSize + WAV_HEADER_BYTES
}

// Convert WAV payload bytes to playback time.
function toWavSeconds(wavByteSize: number): number {
	return Math.max(0, wavByteSize - WAV_HEADER_BYTES) / SPEECH_BYTES_PER_SECOND
}

/**
 * Returns where each chapter starts and ends, from the byte sizes of the chapters' WAV files in order.
 */
export function toChapterTimes(wavByteSizes: number[]): ChapterTime[] {
	let startSeconds = 0
	return wavByteSizes.map((wavByteSize) => {
		// Accumulate chapter times from the preceding audio.
		const chapterSeconds = toWavSeconds(wavByteSize)
		const chapterTime = { startSeconds, endSeconds: startSeconds + chapterSeconds }
		startSeconds = chapterTime.endSeconds
		return chapterTime
	})
}

// Bound a stalled encoder.
const AUDIO_JOIN_TIMEOUT_MS = 8 * 60 * 1000

export type JoinChapterFilesOptions = {
	temporaryDirectory: string
	chapterPaths: string[]
	audioPath: string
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
	// Escape paths for the concat demuxer.
	const chapterListPath = join(temporaryDirectory, "chapters.txt")
	await Bun.write(chapterListPath, chapterPaths.map((chapterPath) => `file '${chapterPath}'`).join("\n"))

	// Bound ffmpeg by the join deadline.
	const joinArguments = toJoinArguments({ chapterListPath, audioPath, themeClips, speechSeconds, hasThemeMix })
	await runFfmpeg({ ffmpegArguments: joinArguments, timeoutMs: AUDIO_JOIN_TIMEOUT_MS, signal })
}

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
	// Read the chapters through the concat input.
	const chapterArguments = ["-y", "-f", "concat", "-safe", "0", "-i", chapterListPath]
	const encodeArguments = toEncodeArguments(audioPath)

	// Encode speech alone when no theme is available.
	if (!hasThemeMix || (!themeClips.intro && !themeClips.outro)) {
		return [...chapterArguments, "-af", LOUDNESS_FILTER, ...encodeArguments]
	}

	// Mix the theme under the narration.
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

// Keep the output mono.
function toEncodeArguments(audioPath: string): string[] {
	return ["-ac", "1", "-ar", MP3_SAMPLE_RATE, "-c:a", "libmp3lame", "-b:a", MP3_BITRATE, audioPath]
}
