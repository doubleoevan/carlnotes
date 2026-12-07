// the stored episode, chapter and file operations used by film render tests
import { spyOn } from "bun:test"
import { type SentQuery, stubConnectionPool, toStoredJson, toStoredText } from "@carlnotes/db/connectionPoolStub"
import * as podcastFeedCache from "@carlnotes/db/podcastFeedCache"
import * as storage from "@carlnotes/db/store"
import * as ffmpeg from "@carlnotes/models/ffmpeg"
import * as topicVideoImage from "./topicVideoImage"
import * as topicVideoInputs from "./topicVideoInputs"
import * as topicVideoRows from "./topicVideoRows"
import * as videoCaptions from "./videoCaptions"
import * as videoChapterImages from "./videoChapterImages"
import * as videoFilm from "./videoFilm"
import * as videoHotTakes from "./videoHotTakes"
import * as videoImageParts from "./videoImageParts"
import * as videoParts from "./videoParts"

// a published Scan podcast episode with its audio and a script, in the column order the film's read selects, with its
// film's own image, its kind, and no inspection visuals last
export const RENDERABLE_PODCAST_EPISODE_ROW = [
	"topic-1",
	"owner-1",
	"published",
	"Agents that review code",
	2026,
	14,
	"episodes/episode-1/audio.mp3",
	toStoredJson({ coldOpen: [], segments: [], signOff: [] }),
	null,
	"AI Agents",
	null,
	"image-1",
	"scan",
	null,
]

// one chapter's row, in the column order the chapters' read selects
const CHAPTER_ROW = [0, toStoredText("Chapter 0"), toStoredText("https://example.com/0"), 10, 50, "resource-0", false]

// a film row as the render reads it before it starts: its status and its render version
export const toFilmStateRow = (status: string, renderVersion: number): unknown[] => [status, renderVersion]

// the five keys of the film that plays, as the swap reads them under the row's lock
const REPLACED_FILM_ROW = [
	"episodes/episode-1/video/intro-image-1.mp4",
	"episodes/episode-1/video/chapters.mp4",
	"episodes/episode-1/video/sign-off-image-1.mp4",
	"episodes/episode-1/video/film-image-1.mp4",
	"episodes/episode-1/video/captions.vtt",
]

// the status that a failed render reads, the podcast episode's row, and its one chapter's row, each in place of the
// published Scan podcast episode's
type StubRenderReadsOptions = { podcastEpisodeStatus?: string; podcastEpisodeRow?: unknown[]; chapterRow?: unknown[] }

// answer the render's reads: the podcast episode, its film row if it has one, the keys the swap reads, its chapters,
// the status that a failed render reads to learn whether its podcast episode was removed, and the row a film's update
// returns
export function stubRenderReads(
	filmStateRow: unknown[] | null,
	{
		podcastEpisodeStatus = "published",
		podcastEpisodeRow = RENDERABLE_PODCAST_EPISODE_ROW,
		chapterRow = CHAPTER_ROW,
	}: StubRenderReadsOptions = {},
): SentQuery[] {
	return stubConnectionPool(({ text }) => {
		if (text.includes('from "episodes" inner join "topics"')) {
			return [podcastEpisodeRow]
		}
		if (text.startsWith('select "status" from "episodes"')) {
			return [[podcastEpisodeStatus]]
		}

		// the film row as the render reads it before it starts
		if (text.startsWith('select "status", "render_version"')) {
			return filmStateRow ? [filmStateRow] : []
		}

		// the swap's read of the files the row plays
		if (text.includes("for no key update")) {
			return [REPLACED_FILM_ROW]
		}

		// the chapters, and the id a film row's update returns
		if (text.includes('from "episode_chapters"')) {
			return [chapterRow]
		}
		return text.startsWith('update "topic_videos"') ? [["film-1"]] : []
	})
}

// stub every step that reads storage, runs ffmpeg, or generates an image, so a render writes its rows and nothing else.
// returns the upload's spy, which records each key, and the spy of the delete that a failure runs
export function stubRenderSteps(): { upload: ReturnType<typeof spyOn>; deleteObjects: ReturnType<typeof spyOn> } {
	// the audio, the timeline's inputs, and the captions
	spyOn(storage, "downloadPodcastEpisodeFile").mockResolvedValue(undefined)
	spyOn(ffmpeg, "probeDurationSeconds").mockResolvedValue(60)
	spyOn(videoCaptions, "detectPauseSeconds").mockResolvedValue([])
	spyOn(videoHotTakes, "loadHotTakesStartSeconds").mockResolvedValue(new Map())
	spyOn(topicVideoInputs, "toVideoCaptionChapters").mockReturnValue([])

	// the film's image, the parts, and the joined film
	spyOn(topicVideoImage, "generateTopicVideoImage").mockResolvedValue(null)
	spyOn(topicVideoInputs, "loadShownImageStill").mockResolvedValue({
		stillPng: new Uint8Array([7]),
		zoomLimit: 2,
		isPodcastCard: false,
	})
	spyOn(videoImageParts, "renderVideoImageParts").mockResolvedValue({ introPath: "/work/intro.mp4", signOffPath: null })
	spyOn(videoChapterImages, "prepareChapterImages").mockResolvedValue({
		chapterImages: new Map(),
		podcastCardImages: [],
		firstChapterImages: [],
		newlyGeneratedChapterImageCount: 5,
	})
	spyOn(videoParts, "renderVideoChaptersPart").mockResolvedValue("/work/chapters.mp4")
	spyOn(videoFilm, "writeVideoFilm").mockResolvedValue(undefined)

	// each upload records its key, and the feeds' cache is dropped
	const upload = spyOn(topicVideoRows, "uploadTopicVideoFile").mockImplementation(
		async ({ filePath, key, uploadedKeys }) => {
			if (!filePath) {
				return null
			}
			uploadedKeys.push(key)
			return key
		},
	)
	spyOn(podcastFeedCache, "deletePodcastFeedCache").mockResolvedValue(undefined)
	spyOn(storage, "listStoredObjectKeys").mockResolvedValue([])
	const deleteObjects = spyOn(storage, "deleteStoredObjects").mockResolvedValue(undefined)
	return { upload, deleteObjects }
}
