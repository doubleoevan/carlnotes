// an inspection podcast episode's mix: two theme cues cut with fades from the theme files, one before the first turn
// and one after the last, with the chapters' speech joined back to back and nothing under it, each chapter's and part's
// times with the cues counted in, and the chapter markers that the MP3 holds
import { join } from "node:path"
import type { PodcastEpisodeMusicBounds } from "@carlnotes/contracts/podcast"
import { runFfmpeg } from "@carlnotes/models/ffmpeg"
import { SPEECH_BYTES_PER_SECOND, WAV_HEADER_BYTES } from "@carlnotes/models/speech"
import type { ChapterTime } from "./podcastEpisodeAudio"
import type { ThemeClips } from "./podcastEpisodeTheme"

// how long each cue plays, in seconds: the opening cue before the first turn and the closing cue after the last turn
const OPENING_CUE_SECONDS = 6
const CLOSING_CUE_SECONDS = 8

// how long a cut takes to cut, which a few seconds of audio never come close to
const CUE_CUT_TIMEOUT_MS = 60 * 1000

// each cue's source, its length, and its fades as an ffmpeg filter. the opening cue comes from the intro and the
// closing cue from the outro
const CUE_CUTS = {
	opening: { source: "intro", seconds: OPENING_CUE_SECONDS, fadeFilter: "afade=t=out:st=4.5:d=1.5" },
	closing: { source: "outro", seconds: CLOSING_CUE_SECONDS, fadeFilter: "afade=t=in:d=0.5,afade=t=out:st=5:d=3" },
} as const
type CueName = keyof typeof CUE_CUTS

// the cue files on disk, at the speech's sample rate so the concat demuxer joins them with it, and their lengths
export type ThemeCueFiles = Record<CueName, { path: string; seconds: number }>

// one recorded chapter's speech: each part's seconds in order
export type InspectionChapterSpeech = { partSeconds: number[] }

// an inspection podcast episode's times once its cues are joined in
export type InspectionEpisodeTimes = {
	chapterTimes: ChapterTime[]
	partTimes: ChapterTime[][]
	durationSeconds: number
	musicBounds: PodcastEpisodeMusicBounds
}

// the directory the cues are cut into, the theme files, and what stops the cuts
type WriteThemeCueFilesOptions = { temporaryDirectory: string; themeClips: ThemeClips; signal?: AbortSignal }

// one cue's source file, its length, its fades, and the file it is cut into
type ToCueCutArgumentsOptions = { sourcePath: string; seconds: number; fadeFilter: string; path: string }

// the directory the file is written into, and the chapters' titles and times in order
type WriteChapterMetadataFileOptions = {
	temporaryDirectory: string
	chapterTitles: string[]
	chapterTimes: ChapterTime[]
}

// the concat list, the chapter markers, the loudness filter, and the encode's arguments
type ToInspectionJoinArgumentsOptions = {
	chapterListPath: string
	metadataPath: string
	loudnessFilter: string
	encodeArguments: string[]
}

/**
 * Cuts the two theme cues from the theme files with their fades into the directory, as 24 kHz mono WAV files like the
 * speech's, and returns them with their lengths. Throws an error if a theme file is missing.
 */
export async function writeThemeCueFiles({
	temporaryDirectory,
	themeClips,
	signal,
}: WriteThemeCueFilesOptions): Promise<ThemeCueFiles> {
	// cut each cue in its own ffmpeg run, with no metadata chunk, so the header is the plain 44 bytes
	const cueNames = Object.keys(CUE_CUTS) as CueName[]
	const cueFiles = await Promise.all(
		cueNames.map(async (cueName) => {
			// the cue's source clip must exist
			const { source, seconds, fadeFilter } = CUE_CUTS[cueName]
			const sourceClip = themeClips[source]
			if (!sourceClip) {
				throw new Error(`the theme ${source} file is missing, so the ${cueName} cue cannot be cut`)
			}

			// the cut, and its length from the file's size
			const path = join(temporaryDirectory, `cue-${cueName}.wav`)
			const cutArguments = toCueCutArguments({ sourcePath: sourceClip.path, seconds, fadeFilter, path })
			await runFfmpeg({ ffmpegArguments: cutArguments, timeoutMs: CUE_CUT_TIMEOUT_MS, signal })
			const cueSeconds = (Bun.file(path).size - WAV_HEADER_BYTES) / SPEECH_BYTES_PER_SECOND
			return [cueName, { path, seconds: cueSeconds }] as const
		}),
	)
	return Object.fromEntries(cueFiles) as ThemeCueFiles
}

/**
 * Returns ffmpeg's arguments that cut one cue: the first seconds of its theme file with its fades, at the speech's
 * sample rate as a plain WAV.
 */
export function toCueCutArguments({ sourcePath, seconds, fadeFilter, path }: ToCueCutArgumentsOptions): string[] {
	// a mono 24 kHz WAV with no metadata, after the source's first seconds with the fades
	const outputArguments = ["-ac", "1", "-ar", "24000", "-c:a", "pcm_s16le", "-fflags", "+bitexact", path]
	return ["-y", "-i", sourcePath, "-t", String(seconds), "-af", fadeFilter, "-map_metadata", "-1", ...outputArguments]
}

/**
 * Returns the files the concat demuxer joins in order: the opening cue, each chapter's clips back to back, and the
 * closing cue.
 */
export function toInspectionJoinPaths(cueFiles: ThemeCueFiles, chapterClipPaths: string[][]): string[] {
	return [cueFiles.opening.path, ...chapterClipPaths.flat(), cueFiles.closing.path]
}

/**
 * Returns each chapter's and each part's times, and the length, with the cues joined in. A chapter runs from its first
 * turn to the next chapter's first turn, the last chapter holds the closing cue, and the opening cue is before the
 * first.
 */
export function toInspectionEpisodeTimes(
	chapterSpeeches: InspectionChapterSpeech[],
	cueFiles: Pick<ThemeCueFiles, "opening" | "closing">,
): InspectionEpisodeTimes {
	// each chapter's parts back to back from the end of the cue before it
	let startSeconds = cueFiles.opening.seconds
	const lastChapterIndex = chapterSpeeches.length - 1
	const partTimes: ChapterTime[][] = []
	const chapterTimes = chapterSpeeches.map(({ partSeconds }, i) => {
		// the parts' times, then the chapter's, which the last chapter's closing cue ends
		const chapterStartSeconds = startSeconds
		partTimes.push(
			partSeconds.map((seconds) => {
				const partTime = { startSeconds, endSeconds: startSeconds + seconds }
				startSeconds = partTime.endSeconds
				return partTime
			}),
		)
		startSeconds += i === lastChapterIndex ? cueFiles.closing.seconds : 0
		return { startSeconds: chapterStartSeconds, endSeconds: startSeconds }
	})

	// the music plays before the first turn and after the last
	const durationSeconds = startSeconds
	const musicBounds = {
		openingMusicEndSeconds: cueFiles.opening.seconds,
		closingMusicStartSeconds: durationSeconds - cueFiles.closing.seconds,
	}
	return { chapterTimes, partTimes, durationSeconds, musicBounds }
}

/**
 * Writes the FFMETADATA file of the chapters' titles and times in milliseconds, and returns its path.
 */
export async function writeChapterMetadataFile({
	temporaryDirectory,
	chapterTitles,
	chapterTimes,
}: WriteChapterMetadataFileOptions): Promise<string> {
	const metadataPath = join(temporaryDirectory, "chapters.ffmetadata")
	await Bun.write(metadataPath, toChapterMetadata(chapterTitles, chapterTimes))
	return metadataPath
}

/**
 * Returns the FFMETADATA text of the chapters: each one's start and end in milliseconds and its escaped title.
 */
export function toChapterMetadata(chapterTitles: string[], chapterTimes: ChapterTime[]): string {
	// one block for each chapter, under the file's header line
	const chapterBlocks = chapterTimes.map(({ startSeconds, endSeconds }, i) =>
		[
			"[CHAPTER]",
			"TIMEBASE=1/1000",
			`START=${Math.round(startSeconds * 1000)}`,
			`END=${Math.round(endSeconds * 1000)}`,
			`title=${toMetadataText(chapterTitles[i] ?? "")}`,
		].join("\n"),
	)
	return [";FFMETADATA1", ...chapterBlocks, ""].join("\n")
}

/**
 * Returns ffmpeg's arguments that join an inspection podcast episode: the files through the concat demuxer, the
 * chapter markers from the FFMETADATA file, the loudness filter, and the encode.
 */
export function toInspectionJoinArguments({
	chapterListPath,
	metadataPath,
	loudnessFilter,
	encodeArguments,
}: ToInspectionJoinArgumentsOptions): string[] {
	const inputArguments = [
		"-y",
		"-f",
		"concat",
		"-safe",
		"0",
		"-i",
		chapterListPath,
		"-f",
		"ffmetadata",
		"-i",
		metadataPath,
	]
	return [...inputArguments, "-map", "0:a", "-map_chapters", "1", "-af", loudnessFilter, ...encodeArguments]
}

// a title with the characters FFMETADATA reserves escaped by a backslash, and its line breaks as spaces
function toMetadataText(text: string): string {
	return text.replace(/[\r\n]+/g, " ").replace(/[=;#\\]/g, (character) => `\\${character}`)
}
