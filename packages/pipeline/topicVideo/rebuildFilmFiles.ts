// render the replacement film files for a changed poster
import { join } from "node:path"
import { downloadPodcastEpisodeFile } from "@carlnotes/db/store"
import { toInspectionChapterImages } from "./inspectionChapterImages"
import { writeInspectionChapterMarkers } from "./inspectionChapterShots"
import { downloadVideoChapters, rebuildVideoChapters } from "./rebuildVideoChapters"
import { loadPodcastCardAnimationPath } from "./reviewedAnimation"
import type { VideoSceneSource } from "./topicVideoImageCheck"
import {
	loadShownImageStill,
	loadVideoChapterRows,
	type RenderableTopicVideoPodcastEpisode,
	toScanVideoChapterRows,
} from "./topicVideoInputs"
import { loadVideoAudio } from "./videoAudio"
import { prepareChapterImages } from "./videoChapterImages"
import { rewriteVideoFilm } from "./videoFilm"
import { renderVideoImageParts } from "./videoImageParts"
import { toSegmentSeconds } from "./videoTimeline"

// the stored keys of a ready film, or of a film marked rendering that still has its files, the image hash it was
// rendered from, and the render version it was rendered at
export type ReadyTopicVideo = {
	status: "ready" | "rendering"
	// the parts and the joined film
	introKey: string | null
	chaptersKey: string
	signOffKey: string | null
	filmKey: string
	renderedImageHash: string
	renderVersion: number
}

// the rebuilt intro, sign-off, and film on disk, and the film seconds rendered again
export type RebuiltFilm = {
	sceneSources?: VideoSceneSource[]
	chapters: { path: string; scenePlansHash?: string }
	introPath: string | null
	signOffPath: string | null
	filmPath: string
	renderedSeconds: number
}

// the podcast episode, its ready film, the temp folder, and the signal that stops the ffmpeg runs
type RebuildFilmFilesOptions = {
	topicVideoPodcastEpisode: RenderableTopicVideoPodcastEpisode
	readyTopicVideo: ReadyTopicVideo
	workDirectory: string
	signal?: AbortSignal
}

/** Renders the bookends and joins them with the verified chapters and the published narration. */
export async function rebuildFilmFiles({
	topicVideoPodcastEpisode,
	readyTopicVideo,
	workDirectory,
	signal,
}: RebuildFilmFilesOptions): Promise<RebuiltFilm> {
	// the render's own timeline and caption times, from the audio and the chapters
	const { podcastEpisodeId, billedUserId } = topicVideoPodcastEpisode
	const videoChapterRows = await loadVideoChapterRows(podcastEpisodeId)
	const { segments, captionCues } = await loadVideoAudio({
		topicVideoPodcastEpisode,
		videoChapterRows,
		workDirectory,
		signal,
	})
	const captionStartSeconds = captionCues.map((cue) => cue.startSeconds)

	// the chapters' images that the render stored, for the intro and the sign-off to cut through, with none generated.
	// an inspection's chapters show no Resource Image and no generated image
	const { inspectionVisuals } = topicVideoPodcastEpisode
	const shownImageStill = await loadShownImageStill(topicVideoPodcastEpisode)
	const podcastCardAnimationPath =
		readyTopicVideo.renderVersion === 4 ? await loadPodcastCardAnimationPath() : undefined
	const preparedChapterImages = inspectionVisuals
		? toInspectionChapterImages({ videoChapterRows, shownImageStill, podcastCardAnimationPath })
		: await prepareChapterImages({
				requiresPublicSceneSources: readyTopicVideo.renderVersion === 4,
				priorVersion: readyTopicVideo.renderVersion,
				podcastCardAnimationPath,
				podcastEpisodeId,
				billedUserId,
				isPlatformBilled: false,
				isChapterImageGenerationSkipped: true,
				videoChapterRows: toScanVideoChapterRows(videoChapterRows),
				segments,
				shownImageStill,
				signal,
			})

	// use verified chapters or encode them again with the currently approved poster and picture sources. an
	// inspection's chapters never show the film's image, so they are kept as they are
	const { firstChapterImages, sceneSources } = preparedChapterImages
	const { chaptersKey } = readyTopicVideo
	const chapters = inspectionVisuals
		? await downloadVideoChapters({ chaptersKey, workDirectory, signal })
		: await rebuildVideoChapters({
				podcastEpisodeId,
				billedUserId,
				workDirectory,
				renderVersion: readyTopicVideo.renderVersion,
				chaptersKey,
				segments,
				captionCues,
				preparedChapterImages,
				shownImageStill,
				signal,
			})

	// copy only narration and captions from the previously published film
	const chaptersPath = chapters.path
	const currentFilmPath = join(workDirectory, "current.mp4")
	await downloadPodcastEpisodeFile({ key: readyTopicVideo.filmKey, filePath: currentFilmPath, signal })
	// the new intro and sign-off, joined with the chapters by stream copy
	const imageParts = await renderVideoImageParts({
		podcastCardAnimationPath,
		podcastEpisodeId,
		workDirectory,
		segments,
		shownImageStill,
		chapterImages: firstChapterImages,
		introText: topicVideoPodcastEpisode.introText,
		signOffText: topicVideoPodcastEpisode.signOffText,
		captionStartSeconds,
		signal,
	})
	const filmPath = join(workDirectory, "film.mp4")
	const chapterMarkersPath = inspectionVisuals
		? await writeInspectionChapterMarkers(workDirectory, videoChapterRows)
		: undefined
	const filmParts = { workDirectory, ...imageParts, chaptersPath, currentFilmPath, filmPath }
	await rewriteVideoFilm({ ...filmParts, chapterMarkersPath, signal })

	// a poster rebuild bills the bookends, including when older chapter artwork requires replacement
	const imagePartFrameCount = segments
		.filter((segment) => segment.kind === "intro" || segment.kind === "sign-off")
		.reduce((frameCount, segment) => frameCount + segment.frameCount, 0)
	return { ...imageParts, sceneSources, chapters, filmPath, renderedSeconds: toSegmentSeconds(imagePartFrameCount) }
}
