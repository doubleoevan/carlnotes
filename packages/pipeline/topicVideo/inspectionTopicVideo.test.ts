// an inspection's topic video, rendered for real from its stored visuals: a 65-second podcast episode with a 5-second
// intro, a finding chapter whose narration is a flow and whose fix has a sketch, a finding chapter whose narration
// repeats and whose fix fades to the plain map, and a 6-second sign-off of sine audio, joined with its chapter markers
// and rebuilt with them.
// it runs ffmpeg for real, so it skips if ffmpeg is missing. INSPECTION_FILM_FIXTURE_OUTPUT names a file to keep the
// film at
import { afterAll, beforeAll, expect, test } from "bun:test"
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { PodcastEpisodeChapterScript } from "@carlnotes/contracts/payloads"
import type { PodcastEpisodeScript } from "@carlnotes/contracts/podcast"
import { runFfmpeg } from "@carlnotes/models/ffmpeg"
import { toInspectionChapterImages } from "./inspectionChapterImages"
import { renderInspectionChaptersPart, writeInspectionChapterMarkers } from "./inspectionChapterShots"
import { inspectionGraph } from "./inspectionDiagrams"
import { inspectionVisuals, toInspectionVisuals } from "./inspectionVisuals"
import { loadPodcastCardAnimationPath } from "./reviewedAnimation"
import type { VideoChapterRow } from "./topicVideoInputs"
import { toWebVtt } from "./videoCaptions"
import { rewriteVideoFilm, writeVideoFilm } from "./videoFilm"
import { loadPodcastCardStillPng } from "./videoFrames"
import { renderVideoImageParts } from "./videoImageParts"
import { toVideoTimeline, VIDEO_FRAMES_PER_SECOND } from "./videoTimeline"

// whether ffmpeg and ffprobe are on this machine
const isFfmpegMissing = !Bun.which("ffmpeg") || !Bun.which("ffprobe")

// the fixture's length, and its intro's and sign-off's lower thirds
const DURATION_SECONDS = 65
const INTRO_TEXT = { title: "Inspection of carlnotes", detail: "Health Code · S1 E1" }
const SIGN_OFF_TEXT = { title: "Coffee Break podcast with Carl and Vienna", detail: "Carl and Vienna are AI hosts" }

// the repository's architecture: four components in two groups, with a request flow through two edges
const GRAPH = inspectionGraph.parse({
	nodes: ["Routes", "Billing", "Postgres", "Redis"].map((name) => ({ name })),
	edges: [
		{ from: "Routes", to: "Billing" },
		{ from: "Billing", to: "Postgres" },
		{ from: "Routes", to: "Redis" },
	],
	groups: [
		{ name: "API", nodeNames: ["Routes", "Billing"] },
		{ name: "Data", nodeNames: ["Postgres", "Redis"] },
	],
})

// the two chapters' rows at their times in the audio, with no Resource
const VIDEO_CHAPTER_ROWS: VideoChapterRow[] = [
	{ position: 0, title: "Unbounded retries", startSeconds: 5, endSeconds: 29 },
	{ position: 1, title: "Every cache read", startSeconds: 29, endSeconds: 59 },
].map((chapterTime) => ({
	...chapterTime,
	sourceUrl: "https://github.com/carlnotes/carlnotes",
	resourceId: null,
	isUnsafe: false,
}))

// the script's chapters with their parts' times: each finding chapter's three parts
const SCRIPT: PodcastEpisodeScript = {
	coldOpen: [],
	segments: [
		{
			transition: [],
			chapters: [
				toScriptChapter({
					title: "Unbounded retries",
					inspectionFindingId: "finding-1",
					partStartSeconds: [5, 13, 21],
				}),
				toScriptChapter({
					title: "Every cache read",
					inspectionFindingId: "finding-2",
					partStartSeconds: [29, 39, 49],
				}),
			],
		},
	],
	signOff: [],
}

// the visuals the publish stores: each finding's lit slice and its code, with the first finding's sketch
const INSPECTION_VISUALS = toInspectionVisuals({
	graph: GRAPH,
	chapters: [
		{ chapterKind: "finding", title: "Unbounded retries", inspectionFindingId: "finding-1" },
		{ chapterKind: "finding", title: "Every cache read", inspectionFindingId: "finding-2" },
	],
	findingHighlights: {
		"finding-1": {
			nodeNames: ["Routes", "Billing", "Postgres"],
			edges: [
				{ from: "Routes", to: "Billing" },
				{ from: "Billing", to: "Postgres" },
			],
			motion: "flow",
		},
		"finding-2": { nodeNames: ["Routes", "Redis"], edges: [{ from: "Routes", to: "Redis" }], motion: "repeat" },
	},
	findingStills: {
		"finding-1": {
			filePath: "apps/api/billing.ts",
			codeLines: {
				startLine: 10,
				focusSourceLine: 11,
				lines: ["export async function charge() {", "\treturn retry(charge)", "}"],
			},
			fixSketch: "export async function charge() {\n\treturn retry(charge, { limit: 3 })\n}",
		},
		"finding-2": {
			filePath: "apps/api/cache.ts",
			codeLines: { startLine: 4, lines: ["for (const key of keys) {", "\tawait redis.get(key)", "}"] },
			fixSketch: null,
		},
	},
})

// A rebuild keeps the recorded focus line and never guesses one for an older chapter.
test("stored visuals accept chapters with and without a focus line", () => {
	const { chapters } = inspectionVisuals.parse(INSPECTION_VISUALS)
	expect(chapters[0]?.codeLines?.focusSourceLine).toBe(11)
	expect(chapters[1]?.codeLines).toEqual(INSPECTION_VISUALS.chapters[1]?.codeLines)
})

// the folder the render works in, shared by the tests in order
let workDirectory = ""

// make the work folder, then the fixture audio: a tone for the podcast episode's length
beforeAll(async () => {
	workDirectory = await mkdtemp(join(tmpdir(), "inspection-film-fixture-"))
	if (isFfmpegMissing) {
		return
	}
	await runFfmpeg({
		timeoutMs: 60_000,
		ffmpegArguments: [
			...["-y", "-f", "lavfi", "-i", `sine=f=440:d=${DURATION_SECONDS}`, "-ac", "1", "-ar", "44100"],
			...["-c:a", "libmp3lame", "-b:a", "64k", join(workDirectory, "audio.mp3")],
		],
	})
})

// delete the work folder
afterAll(async () => {
	await rm(workDirectory, { recursive: true, force: true })
})

// the chapters from the stored visuals, the bookends through the film's image, and the film with its chapter markers
test.skipIf(isFfmpegMissing)(
	"a two chapter inspection renders from its stored visuals and plays with its chapter markers",
	async () => {
		// the timeline, the chapters' images with none of their own, and captions with no cue
		const segments = toVideoTimeline({ chapterTimes: VIDEO_CHAPTER_ROWS, durationSeconds: DURATION_SECONDS })
		const shownImageStill = { stillPng: await loadPodcastCardStillPng(), zoomLimit: 1.25, isPodcastCard: true }
		const podcastCardAnimationPath = await loadPodcastCardAnimationPath()
		const preparedChapterImages = toInspectionChapterImages({
			videoChapterRows: VIDEO_CHAPTER_ROWS,
			shownImageStill,
			podcastCardAnimationPath,
		})
		const captionsPath = join(workDirectory, "captions.vtt")
		await Bun.write(captionsPath, toWebVtt([]))

		// render the chapters from the stored visuals, and the bookends, timing the render
		const renderStartMs = performance.now()
		const chaptersPath = await renderInspectionChaptersPart({
			podcastEpisodeId: "fixture-inspection",
			workDirectory,
			segments,
			preparedChapterImages,
			script: SCRIPT,
			inspectionVisuals: INSPECTION_VISUALS,
		})
		const imageParts = await renderVideoImageParts({
			podcastCardAnimationPath,
			podcastEpisodeId: "fixture-inspection",
			workDirectory,
			segments,
			shownImageStill,
			chapterImages: preparedChapterImages.firstChapterImages,
			introText: INTRO_TEXT,
			signOffText: SIGN_OFF_TEXT,
			captionStartSeconds: [],
		})

		// every picture, clip, and shot is deleted once its chapter is joined
		const workFileNames = await readdir(workDirectory)
		expect(workFileNames.filter((fileName) => /\.(png|mkv)$/.test(fileName))).toEqual([])
		expect(workFileNames.filter((fileName) => fileName.endsWith(".mp4")).toSorted()).toEqual([
			"chapters.mp4",
			"intro.mp4",
			"sign-off.mp4",
		])

		// join the film with its chapter markers, and report how long the render took
		const filmPath = join(workDirectory, "film.mp4")
		const audioPath = join(workDirectory, "audio.mp3")
		const chapterMarkersPath = await writeInspectionChapterMarkers(workDirectory, VIDEO_CHAPTER_ROWS)
		await writeVideoFilm({
			workDirectory,
			...imageParts,
			chaptersPath,
			audioPath,
			captionsPath,
			filmPath,
			chapterMarkersPath,
		})
		const renderSeconds = (performance.now() - renderStartMs) / 1000
		console.log(`inspection fixture film: ${renderSeconds.toFixed(1)}s to render ${DURATION_SECONDS}s`)

		// the chapters part's frames match the timeline, and the film decodes a frame for every frame of its audio
		expect(await countFrames(chaptersPath ?? "")).toBe(54 * VIDEO_FRAMES_PER_SECOND)
		expect(await countFrames(filmPath)).toBe(DURATION_SECONDS * VIDEO_FRAMES_PER_SECOND)

		// the film's chapters are the two chapters' titles at their times. an mp4's chapter track starts at the film's
		// start, so the first chapter's marker also covers the intro
		expect(await probeChapterMarkers(filmPath)).toEqual([
			{ title: "Unbounded retries", startSeconds: 0, endSeconds: 29 },
			{ title: "Every cache read", startSeconds: 29, endSeconds: 59 },
		])

		// keep the film to watch, if a file is named for it
		if (Bun.env.INSPECTION_FILM_FIXTURE_OUTPUT) {
			await copyFile(filmPath, Bun.env.INSPECTION_FILM_FIXTURE_OUTPUT)
		}
	},
	300_000,
)

// a rebuild with a new image renders the bookends again, keeps the chapters part, and writes the markers again
test.skipIf(isFfmpegMissing)(
	"a rebuild keeps the inspection's chapters and its chapter markers",
	async () => {
		// the chapters part and the film from the render before
		const chaptersPath = join(workDirectory, "chapters.mp4")
		const currentFilmPath = join(workDirectory, "film.mp4")
		const chaptersHashBefore = Bun.hash(await Bun.file(chaptersPath).bytes())

		// render the bookends again through the podcast card, and join them with the kept chapters and the markers
		const rebuildDirectory = await mkdtemp(join(workDirectory, "rebuild-"))
		const segments = toVideoTimeline({ chapterTimes: VIDEO_CHAPTER_ROWS, durationSeconds: DURATION_SECONDS })
		const imageParts = await renderVideoImageParts({
			podcastEpisodeId: "fixture-inspection",
			workDirectory: rebuildDirectory,
			segments,
			shownImageStill: { stillPng: await loadPodcastCardStillPng(), zoomLimit: 1.25, isPodcastCard: true },
			chapterImages: [],
			introText: INTRO_TEXT,
			signOffText: SIGN_OFF_TEXT,
			captionStartSeconds: [],
		})
		const filmPath = join(rebuildDirectory, "film.mp4")
		const chapterMarkersPath = await writeInspectionChapterMarkers(rebuildDirectory, VIDEO_CHAPTER_ROWS)
		const filmParts = { workDirectory: rebuildDirectory, ...imageParts, chaptersPath, currentFilmPath, filmPath }
		await rewriteVideoFilm({ ...filmParts, chapterMarkersPath })

		// the chapters are untouched, and the rebuilt film keeps its frames and its chapter markers
		expect(Bun.hash(await Bun.file(chaptersPath).bytes())).toBe(chaptersHashBefore)
		expect(await countFrames(filmPath)).toBe(DURATION_SECONDS * VIDEO_FRAMES_PER_SECOND)
		expect((await probeChapterMarkers(filmPath)).map((chapterMarker) => chapterMarker.title)).toEqual([
			"Unbounded retries",
			"Every cache read",
		])
	},
	120_000,
)

// a finding chapter's title, its Inspection Finding, and when each of its parts starts in the audio
type ToScriptChapterOptions = {
	title: string
	inspectionFindingId: string
	partStartSeconds: number[]
}

// one finding chapter of the script, with a turn for each part
function toScriptChapter({
	title,
	inspectionFindingId,
	partStartSeconds,
}: ToScriptChapterOptions): PodcastEpisodeChapterScript {
	return {
		findingId: null,
		title,
		turns: partStartSeconds.map(() => ({ speaker: "host" as const, text: "A line about the code." })),
		chapterKind: "finding",
		inspectionFindingId,
		parts: partStartSeconds.map((startSeconds) => ({ turnCount: 1, startSeconds })),
	}
}

// one chapter marker as ffprobe reads it
type ChapterMarker = { title: string; startSeconds: number; endSeconds: number }

// read a film's chapter markers
async function probeChapterMarkers(filmPath: string): Promise<ChapterMarker[]> {
	const chaptersJson = await runFfprobe(["-show_chapters", "-of", "json", filmPath])
	const { chapters } = JSON.parse(chaptersJson) as {
		chapters: { start_time: string; end_time: string; tags?: { title?: string } }[]
	}
	return chapters.map((chapter) => ({
		title: chapter.tags?.title ?? "",
		startSeconds: Number(chapter.start_time),
		endSeconds: Number(chapter.end_time),
	}))
}

// count a video file's frames by decoding it
async function countFrames(videoPath: string): Promise<number> {
	const countText = await runFfprobe([
		...["-count_frames", "-select_streams", "v", "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", videoPath],
	])
	return Number(countText.trim())
}

// run ffprobe quietly and return what it printed
async function runFfprobe(ffprobeArguments: string[]): Promise<string> {
	const ffprobeProcess = Bun.spawn(["ffprobe", "-v", "error", ...ffprobeArguments], { stdout: "pipe" })
	const [outputText] = await Promise.all([new Response(ffprobeProcess.stdout).text(), ffprobeProcess.exited])
	return outputText
}

test("a Tech Stack scope chapter shows only the host illustration, even with a stale finding reference", () => {
	// no restricted marker may reach a stored visual or a later rebuild
	const marker = "restricted-marker"
	const visuals = toInspectionVisuals({
		hostForScope: true,
		graph: { ...GRAPH, nodes: [{ name: marker }] },
		chapters: [{ chapterKind: "architecture", title: "Package changes", inspectionFindingId: marker }],
		findingHighlights: { [marker]: { nodeNames: [marker], edges: [], motion: "repeat" } },
		findingStills: { [marker]: { filePath: marker, codeLines: { startLine: 1, lines: [marker] }, fixSketch: marker } },
	})
	expect(JSON.stringify(inspectionVisuals.parse(visuals))).not.toContain(marker)
	expect(visuals.chapters[0]).toMatchObject({
		d2Texts: [],
		filePath: null,
		codeLines: null,
		fixSketch: null,
		motion: "none",
		inspectionFindingId: null,
	})
})
