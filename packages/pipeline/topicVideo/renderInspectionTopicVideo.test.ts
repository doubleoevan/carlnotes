// an inspection's topic video render and rebuild, with the connection pool stubbed: each chapter is drawn from the
// stored visuals, so a render, a second render, and a rebuild read no snapshot, prepare no chapter image, and plan no
// picture animation. the film is joined with its chapter markers, and a rebuild keeps the chapters part it plays
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool, toStoredJson, toStoredText } from "@carlnotes/db/connectionPoolStub"
import * as monthlyBudgetCutoffs from "@carlnotes/db/monthlyBudgetCutoffs"
import * as storage from "@carlnotes/db/store"
import * as visitorPageCaches from "@carlnotes/db/visitorPageCaches"
import * as inspectionSnapshot from "../inspections/inspectionSnapshot"
import * as inspectionChapterShots from "./inspectionChapterShots"
import type { InspectionVisuals } from "./inspectionVisuals"
import * as planPictureAnimation from "./planPictureAnimation"
import { rebuildTopicVideo } from "./rebuildTopicVideo"
import * as rebuildVideoChapters from "./rebuildVideoChapters"
import { renderTopicVideo } from "./renderTopicVideo"
import { RENDERABLE_PODCAST_EPISODE_ROW, stubRenderReads, stubRenderSteps } from "./renderTopicVideoTestFixtures"
import * as renderVideoScene from "./renderVideoScene"
import * as topicVideoInputs from "./topicVideoInputs"
import * as topicVideoRows from "./topicVideoRows"
import * as videoAudio from "./videoAudio"
import * as videoChapterImages from "./videoChapterImages"
import * as videoFilm from "./videoFilm"
import * as videoImageParts from "./videoImageParts"

// the stored visuals of the inspection's one finding chapter, with its code still's lines
const INSPECTION_VISUALS: InspectionVisuals = {
	chapters: [
		{
			chapterKind: "finding",
			title: "Unbounded retries",
			inspectionFindingId: "finding-1",
			d2Texts: ["lit slice", "plain map"],
			highlight: { nodeNames: ["Routes"], edges: [] },
			motion: "none",
			filePath: "apps/api/billing.ts",
			codeLines: { startLine: 10, lines: ["return retry(charge)"] },
			fixSketch: null,
		},
	],
}

// the inspection's published row with its kind and visuals after the Scan podcast episode's columns, and its one
// chapter's row, which narrates no Resource
const INSPECTION_PODCAST_EPISODE_ROW = [
	...RENDERABLE_PODCAST_EPISODE_ROW.slice(0, 12),
	"inspection",
	toStoredJson(INSPECTION_VISUALS),
]
const INSPECTION_CHAPTER_ROW = [
	0,
	toStoredText("Unbounded retries"),
	toStoredText("https://github.com/acme/shop"),
	10,
	50,
	null,
	false,
]

// the chapters part and the chapter markers file that the inspection's renderer writes
const CHAPTERS_PATH = "/work/chapters.mp4"
const CHAPTER_MARKERS_PATH = "/work/chapters.ffmetadata"

// put the connection pool and every spy back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// spy on the inspection's chapters and markers, and on every step that reads a snapshot or calls a model for a chapter
function spyOnChapterSteps(): {
	renderInspectionChaptersPart: ReturnType<typeof spyOn>
	modelSteps: ReturnType<typeof spyOn>[]
} {
	// the inspection's chapters part and its chapter markers
	const renderInspectionChaptersPart = spyOn(inspectionChapterShots, "renderInspectionChaptersPart").mockResolvedValue(
		CHAPTERS_PATH,
	)
	spyOn(inspectionChapterShots, "writeInspectionChapterMarkers").mockResolvedValue(CHAPTER_MARKERS_PATH)

	// the snapshot read, the chapter images that fetch and generate, and the scenes that plan picture animation
	const modelSteps = [
		spyOn(inspectionSnapshot, "readInspectionSnapshot").mockResolvedValue(new Map()),
		spyOn(videoChapterImages, "prepareChapterImages"),
		spyOn(renderVideoScene, "renderVideoScene").mockResolvedValue(CHAPTERS_PATH),
		spyOn(planPictureAnimation, "planPictureAnimation").mockResolvedValue([]),
		spyOn(rebuildVideoChapters, "rebuildVideoChapters").mockResolvedValue({ path: CHAPTERS_PATH }),
	]
	return { renderInspectionChaptersPart, modelSteps }
}

test("a render and a second render draw an inspection's chapters from the stored visuals alone", async () => {
	// the inspection's rows, and every step that reads storage or runs ffmpeg
	stubRenderReads(null, { podcastEpisodeRow: INSPECTION_PODCAST_EPISODE_ROW, chapterRow: INSPECTION_CHAPTER_ROW })
	stubRenderSteps()
	spyOn(visitorPageCaches, "clearVisitorPagesOfTopic").mockResolvedValue()
	const { renderInspectionChaptersPart, modelSteps } = spyOnChapterSteps()

	// render the film twice
	for (const _ of [1, 2]) {
		const renderResult = await renderTopicVideo({ podcastEpisodeId: "episode-1" })
		expect(renderResult).toMatchObject({ outcome: "rendered", generatedChapterImageCount: 0 })
	}

	// each render drew the chapters from the stored visuals and the script, and nothing else ran
	expect(renderInspectionChaptersPart).toHaveBeenCalledTimes(2)
	expect(renderInspectionChaptersPart.mock.calls[0]?.[0]).toMatchObject({ inspectionVisuals: INSPECTION_VISUALS })
	for (const modelStep of modelSteps) {
		expect(modelStep).not.toHaveBeenCalled()
	}

	// the film is joined with the chapter markers
	expect(videoFilm.writeVideoFilm).toHaveBeenCalledWith(
		expect.objectContaining({ chaptersPath: CHAPTERS_PATH, chapterMarkersPath: CHAPTER_MARKERS_PATH }),
	)
})

test("a rebuild keeps an inspection's chapters part and draws no chapter again", async () => {
	// a ready film rendered from an older image, the inspection's rows, and no row found at the swap
	const readyFilmRow = ["ready", "intro.mp4", "chapters.mp4", "sign-off.mp4", "film.mp4", "image-old", 3]
	stubConnectionPool(({ text }) => {
		// the podcast episode with no film image of its own, then the film, then the chapters
		if (text.includes('from "episodes" inner join "topics"')) {
			return [[...RENDERABLE_PODCAST_EPISODE_ROW.slice(0, 11), null, "inspection", toStoredJson(INSPECTION_VISUALS)]]
		}
		if (text.startsWith('select "status"')) {
			return [readyFilmRow]
		}
		return text.includes('from "episode_chapters"') ? [INSPECTION_CHAPTER_ROW] : []
	})

	// the steps that read storage and run ffmpeg
	spyOn(monthlyBudgetCutoffs, "isMonthlyBudgetCutoffPassed").mockResolvedValue(false)
	const download = spyOn(storage, "downloadPodcastEpisodeFile").mockResolvedValue(undefined)
	spyOn(videoAudio, "loadVideoAudio").mockResolvedValue({
		audioPath: "/work/audio.mp3",
		durationSeconds: 60,
		segments: [],
		captionCues: [],
	})
	spyOn(topicVideoInputs, "loadShownImageStill").mockResolvedValue({
		stillPng: new Uint8Array([7]),
		zoomLimit: 2,
		isPodcastCard: false,
	})
	spyOn(videoImageParts, "renderVideoImageParts").mockResolvedValue({ introPath: "/work/intro.mp4", signOffPath: null })
	const rewriteVideoFilm = spyOn(videoFilm, "rewriteVideoFilm").mockResolvedValue(undefined)
	spyOn(topicVideoRows, "uploadTopicVideoFile").mockResolvedValue(null)
	const { renderInspectionChaptersPart, modelSteps } = spyOnChapterSteps()

	// the rebuild finds no film to swap, after it rebuilt the film's files
	expect(await rebuildTopicVideo("episode-1")).toEqual({ outcome: "skipped", reason: "superseded" })

	// the chapters part the film plays is downloaded as it is, and no chapter is drawn or read again
	expect(download.mock.calls.map(([downloadOptions]) => downloadOptions.key)).toContain("chapters.mp4")
	expect(renderInspectionChaptersPart).not.toHaveBeenCalled()
	for (const modelStep of modelSteps) {
		expect(modelStep).not.toHaveBeenCalled()
	}

	// the rebuilt film takes the chapter markers
	expect(rewriteVideoFilm).toHaveBeenCalledWith(expect.objectContaining({ chapterMarkersPath: CHAPTER_MARKERS_PATH }))
})
