// the inspection podcast episode's mix: the part times from the clips' byte sizes, the chapter times with the cues
// counted in, the cue cuts, the join order, the chapter markers, and a real encode whose MP3 lists every chapter
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { copyFile, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import * as store from "@carlnotes/db/store"
import { SPEECH_BYTES_PER_SECOND, toWavBytes, WAV_HEADER_BYTES } from "@carlnotes/models/speech"
import {
	type ThemeCueFiles,
	toChapterMetadata,
	toCueCutArguments,
	toInspectionEpisodeTimes,
	toInspectionJoinArguments,
	toInspectionJoinPaths,
} from "./inspectionPodcastEpisodeMix"
import { toChapterSpeech } from "./joinPodcastEpisodeAudio"
import { encodePodcastEpisode, type RecordedChapter } from "./podcastEpisodeAudio"
import * as podcastPersonalSourcesMigration from "./podcastPersonalSourcesMigration"

// put back the module mocks after each test
afterEach(() => {
	mock.restore()
})

// a WAV file's byte size for a number of seconds of speech
const toWavByteSize = (seconds: number): number => WAV_HEADER_BYTES + seconds * SPEECH_BYTES_PER_SECOND

// the cues at their cut lengths, on made-up paths
const CUE_FILES: ThemeCueFiles = {
	opening: { path: "/cues/opening.wav", seconds: 6 },
	closing: { path: "/cues/closing.wav", seconds: 8 },
}

test("three clips' byte sizes give three back to back part times that sum to the chapter's speech", () => {
	// a finding chapter whose problem part was split into two clips at the eight minute limit
	const chapterSpeech = toChapterSpeech([
		{ byteSize: toWavByteSize(20), partIndex: 0 },
		{ byteSize: toWavByteSize(30), partIndex: 1 },
		{ byteSize: toWavByteSize(10), partIndex: 1 },
		{ byteSize: toWavByteSize(15), partIndex: 2 },
	])
	expect(chapterSpeech.partSeconds).toEqual([20, 40, 15])

	// each part starts where the one before it ends, after the opening cue
	const { partTimes } = toInspectionEpisodeTimes([chapterSpeech], CUE_FILES)
	expect(partTimes[0]).toEqual([
		{ startSeconds: 6, endSeconds: 26 },
		{ startSeconds: 26, endSeconds: 66 },
		{ startSeconds: 66, endSeconds: 81 },
	])
})

test("a chapter's end is the next chapter's start, with no cue between them", () => {
	const episodeTimes = toInspectionEpisodeTimes([{ partSeconds: [100] }, { partSeconds: [10, 20, 30] }], CUE_FILES)
	expect(episodeTimes.chapterTimes).toEqual([
		{ startSeconds: 6, endSeconds: 106 },
		{ startSeconds: 106, endSeconds: 174 },
	])

	// the last chapter holds the closing cue, which ends the episode
	expect(episodeTimes.durationSeconds).toBe(174)
	expect(episodeTimes.musicBounds).toEqual({ openingMusicEndSeconds: 6, closingMusicStartSeconds: 166 })
})

test("each cue is cut to the speech's 24 kHz mono WAV with no metadata", () => {
	const cutArguments = toCueCutArguments({
		sourcePath: "/theme/intro.wav",
		seconds: 6,
		fadeFilter: "afade=t=out:st=4.5:d=1.5",
		path: "/cues/opening.wav",
	})
	expect(cutArguments).toEqual([
		...["-y", "-i", "/theme/intro.wav", "-t", "6", "-af", "afade=t=out:st=4.5:d=1.5", "-map_metadata", "-1"],
		...["-ac", "1", "-ar", "24000", "-c:a", "pcm_s16le", "-fflags", "+bitexact", "/cues/opening.wav"],
	])
})

test("the join reads the opening cue, each chapter's clips back to back, and the closing cue", () => {
	const joinPaths = toInspectionJoinPaths(CUE_FILES, [["/0-0.wav", "/0-1.wav"], ["/1-0.wav"], ["/2-0.wav"]])
	expect(joinPaths).toEqual(["/cues/opening.wav", "/0-0.wav", "/0-1.wav", "/1-0.wav", "/2-0.wav", "/cues/closing.wav"])
})

test("the chapter markers are in milliseconds with the reserved characters escaped and line breaks as spaces", () => {
	const chapterMetadata = toChapterMetadata(
		["How it is built", "One = two; #three\\four\nfive"],
		[
			{ startSeconds: 6, endSeconds: 107.5 },
			{ startSeconds: 107.5, endSeconds: 175.25 },
		],
	)
	expect(chapterMetadata).toBe(
		[
			";FFMETADATA1",
			...["[CHAPTER]", "TIMEBASE=1/1000", "START=6000", "END=107500", "title=How it is built"],
			...["[CHAPTER]", "TIMEBASE=1/1000", "START=107500", "END=175250", "title=One \\= two\\; \\#three\\\\four five"],
			"",
		].join("\n"),
	)
})

test("the join maps the speech and the markers' chapters before the loudness filter and the encode", () => {
	const joinArguments = toInspectionJoinArguments({
		chapterListPath: "/chapters.txt",
		metadataPath: "/chapters.ffmetadata",
		loudnessFilter: "loudnorm",
		encodeArguments: ["/audio.mp3"],
	})
	expect(joinArguments).toEqual([
		...["-y", "-f", "concat", "-safe", "0", "-i", "/chapters.txt", "-f", "ffmetadata", "-i", "/chapters.ffmetadata"],
		...["-map", "0:a", "-map_chapters", "1", "-af", "loudnorm", "/audio.mp3"],
	])
})

// three recorded finding chapters of silent clips, the second with a clip for each of its three parts
const RECORDED_CHAPTERS: RecordedChapter[] = [
	{ position: 0, chapterKey: "", byteSize: 0, clips: [{ clipKey: "0-0", byteSize: toWavByteSize(3), partIndex: 0 }] },
	{
		position: 1,
		chapterKey: "",
		byteSize: 0,
		clips: [
			{ clipKey: "1-0", byteSize: toWavByteSize(1), partIndex: 0 },
			{ clipKey: "1-1", byteSize: toWavByteSize(2), partIndex: 1 },
			{ clipKey: "1-2", byteSize: toWavByteSize(1), partIndex: 2 },
		],
	},
	{ position: 2, chapterKey: "", byteSize: 0, clips: [{ clipKey: "2-0", byteSize: toWavByteSize(2), partIndex: 0 }] },
]
const CHAPTER_TITLES = ["The cart reads every row", "The orders loop", "Every search sorts everything"]

// one chapter that ffprobe reads from an MP3
type ProbedChapter = { start_time: string; end_time: string; tags: { title: string } }

// the encode needs ffmpeg and ffprobe, which the runtime image has and a developer's machine may not
// allow the real ffmpeg cuts and encode to finish on a busy development machine
test.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))(
	"an encoded inspection podcast episode's MP3 lists every chapter with its title and times",
	async () => {
		// the directory that keeps the MP3, and each clip by its key
		const testDirectory = await mkdtemp(join(tmpdir(), "inspection-mix-test-"))
		const audioPath = join(testDirectory, "audio.mp3")
		const recordedClips = new Map(
			RECORDED_CHAPTERS.flatMap(({ clips }) => clips ?? []).map((clip) => [clip.clipKey, clip]),
		)

		// each download writes a silent clip of its byte size, and the upload keeps a copy of the MP3
		spyOn(podcastPersonalSourcesMigration, "assertPodcastPersonalSourcesConverted").mockResolvedValue(undefined)
		spyOn(store, "downloadPodcastEpisodeFile").mockImplementation(async ({ key, filePath }) => {
			const audioByteSize = (recordedClips.get(key)?.byteSize ?? WAV_HEADER_BYTES) - WAV_HEADER_BYTES
			await Bun.write(filePath, toWavBytes(new Uint8Array(audioByteSize)))
		})
		spyOn(store, "uploadPodcastEpisodeFile").mockImplementation(({ filePath }) => copyFile(filePath, audioPath))
		try {
			// encode with the cues and the chapter markers
			const encodedPodcastEpisode = await encodePodcastEpisode("episode-1", RECORDED_CHAPTERS, undefined, {
				chapterTitles: CHAPTER_TITLES,
			})

			// read the MP3's chapters back
			const probeProcess = Bun.spawn(["ffprobe", "-v", "error", "-show_chapters", "-of", "json", audioPath], {
				stdout: "pipe",
			})
			const { chapters } = (await new Response(probeProcess.stdout).json()) as { chapters: ProbedChapter[] }

			// every chapter's title, and its times to the millisecond the encode returned
			expect(chapters.map(({ tags }) => tags.title)).toEqual(CHAPTER_TITLES)
			const probedTimes = chapters.map(({ start_time, end_time }) => ({
				startSeconds: Number(start_time),
				endSeconds: Number(end_time),
			}))
			expect(probedTimes).toEqual(encodedPodcastEpisode.chapterTimes)

			// the finding chapter's three parts at their clips' lengths
			const findingPartTimes = encodedPodcastEpisode.partTimes?.[1] ?? []
			expect(findingPartTimes.map(({ startSeconds, endSeconds }) => endSeconds - startSeconds)).toEqual([1, 2, 1])
		} finally {
			await rm(testDirectory, { recursive: true, force: true })
		}
	},
	30_000,
)
