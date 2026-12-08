// an inspection chapter's shots: its pictures cut where each of its parts starts, never moved to a caption break, the
// host illustration with its steam for its last 3 seconds, and each picture's lower third while it shows. a chapter's
// shots are encoded and joined into one file, and the chapters' files into the topic video's chapters part

import { rm } from "node:fs/promises"
import { join } from "node:path"
import type { PodcastEpisodeScript } from "@carlnotes/contracts/podcast"
import { writeChapterMetadataFile } from "../podcast/inspectionPodcastEpisodeMix"
import {
	drawInspectionChapterPictures,
	type InspectionChapterPictures,
	type InspectionPictureKey,
} from "./inspectionChapterImages"
import type { InspectionChapterVisual, InspectionVisuals } from "./inspectionVisuals"
import type { VideoChapterRow } from "./topicVideoInputs"
import type { PreparedChapterImages } from "./videoChapterImages"
import type { VideoShotEncode, VideoShotPicture } from "./videoEncode"
import type { LowerThirdText } from "./videoFrames"
import { joinVideoPartShots, renderVideoChaptersPart } from "./videoParts"
import { encodeVideoShots } from "./videoShotStore"
import { toShotScreenFrameCount } from "./videoShots"
import { toSegmentSeconds, VIDEO_FRAMES_PER_SECOND, type VideoSegment } from "./videoTimeline"

// the frames at the end of each chapter that show the host illustration with its steam
const STEAM_FRAMES = 3 * VIDEO_FRAMES_PER_SECOND

// one shot of an inspection chapter: the picture it shows, its first frame in the chapter's segment, and its frames to
// the next cut
export type InspectionShot = { pictureKey: InspectionPictureKey; startFrame: number; frameCount: number }

// a chapter's segment of the topic video
type ChapterSegment = Extract<VideoSegment, { kind: "chapter" }>

// the chapter's visual, or none if its stored visuals lack it, when each of its parts starts in the audio, and its
// segment's start in the audio and its frames
type ToInspectionChapterShotsOptions = {
	pictures?: InspectionChapterPictures["pictures"]
	visual: InspectionChapterVisual | undefined
	partStartSeconds: number[]
	segment: Pick<ChapterSegment, "startSeconds" | "frameCount">
}

/**
 * Returns an inspection chapter's shots in order. Each part's pictures start at the part's first frame, which no caption
 * break moves, and share the part's frames evenly. The chapter's last 3 seconds show the host illustration with its
 * steam. A shot with no frames is left out.
 */
export function toInspectionChapterShots({
	pictures,
	visual,
	partStartSeconds,
	segment,
}: ToInspectionChapterShotsOptions): InspectionShot[] {
	// the steam's first frame, and each part's first frame before it, in order. the first part starts the chapter
	const steamStartFrame = Math.max(0, segment.frameCount - STEAM_FRAMES)
	const partStartFrames: number[] = []
	for (const [i, startSeconds] of (partStartSeconds.length > 0 ? partStartSeconds : [0]).entries()) {
		const partStartFrame = Math.round((startSeconds - segment.startSeconds) * VIDEO_FRAMES_PER_SECOND)
		const earliestFrame = partStartFrames.at(-1) ?? 0
		partStartFrames.push(i === 0 ? 0 : Math.min(steamStartFrame, Math.max(earliestFrame, partStartFrame)))
	}

	// each part runs to the next part or the steam, and its pictures share its frames
	const partShots = partStartFrames.flatMap((startFrame, i) => {
		const partFrameCount = (partStartFrames[i + 1] ?? steamStartFrame) - startFrame
		const pictureKeys = toPartPictureKeys(visual, i).flatMap((key) => {
			// Split only the original code or sketch time across its pages, leaving narration and chapter cuts intact.
			const keys = [key]
			if (key === "code" || key === "sketch") {
				while (pictures?.has(`${key}-${keys.length}`)) {
					keys.push(`${key}-${keys.length}`)
				}
			}
			return keys
		})

		// each picture's even share of the part, in order
		return pictureKeys.map((pictureKey, j) => {
			const shotStartFrame = startFrame + Math.round((partFrameCount * j) / pictureKeys.length)
			const shotEndFrame = startFrame + Math.round((partFrameCount * (j + 1)) / pictureKeys.length)
			return { pictureKey, startFrame: shotStartFrame, frameCount: shotEndFrame - shotStartFrame }
		})
	})

	// the steam ends the chapter
	const steamShot: InspectionShot = {
		pictureKey: "host",
		startFrame: steamStartFrame,
		frameCount: segment.frameCount - steamStartFrame,
	}
	return [...partShots, steamShot].filter((shot) => shot.frameCount > 0)
}

// the pictures a part shows in order: the architecture chapter's groups one more at a time in its first part and its
// whole map after it, and a finding chapter's lit diagram, its code, and its fix, which is its sketch or else its lit
// diagram and then its plain one. a chapter with no visual shows the host illustration
function toPartPictureKeys(visual: InspectionChapterVisual | undefined, partIndex: number): InspectionPictureKey[] {
	// a chapter with no visual or no diagram
	const diagramKeys = (visual?.d2Texts ?? []).map((_, i): InspectionPictureKey => `diagram-${i}`)
	if (!visual || diagramKeys.length === 0) {
		return ["host"]
	}

	// the architecture chapter
	if (visual.chapterKind === "architecture") {
		return partIndex === 0 ? diagramKeys : diagramKeys.slice(-1)
	}

	// a finding chapter's three parts: where it sits, the problem, and the fix
	const findingPartPictureKeys: InspectionPictureKey[][] = [
		[visual.motion === "none" ? "diagram-0" : "motion"],
		["code"],
		visual.fixSketch ? ["sketch"] : ["diagram-0", "diagram-1"],
	]
	return findingPartPictureKeys[Math.min(partIndex, findingPartPictureKeys.length - 1)] ?? ["host"]
}

// a chapter's shots, its pictures, and the start of its shots' file names
type ToInspectionShotEncodesOptions = {
	shots: InspectionShot[]
	chapterPictures: InspectionChapterPictures
	filePrefix: string
}

/**
 * Returns the runs of an inspection chapter's shots. Each shows its picture still unless the picture moves, crossfades
 * from the shot before it, and shows its picture's lower third throughout, faded in once for shots in a row that share
 * one. A picture that was not drawn shows as the host illustration with its steam.
 */
export function toInspectionShotEncodes({
	shots,
	chapterPictures,
	filePrefix,
}: ToInspectionShotEncodesOptions): VideoShotEncode[] {
	// each shot's picture, which the shot after it crossfades from, and its lower third
	const lastShotIndex = shots.length - 1
	const shownPictures = shots.map((shot, i) => {
		const { lowerThirdPath, ...picture } = chapterPictures.pictures.get(shot.pictureKey) ?? chapterPictures.hostPicture
		const screenFrameCount = toShotScreenFrameCount(shot, i === lastShotIndex)
		const shotPicture: VideoShotPicture = { ...picture, move: "zoom-in", frameCount: shot.frameCount, screenFrameCount }
		return { shotPicture, lowerThirdPath }
	})

	// each shot's run, with its lower third timed from the first shot in the row that shows it
	let lowerThirdStartFrame = 0
	return shots.map((shot, i): VideoShotEncode => {
		const { shotPicture, lowerThirdPath } = shownPictures[i] ?? { shotPicture: null, lowerThirdPath: null }
		if (!shotPicture) {
			throw new Error(`the chapter has no shot at index ${i}`)
		}

		// a lower third other than the last shot's fades in at this shot
		if (lowerThirdPath !== shownPictures[i - 1]?.lowerThirdPath) {
			lowerThirdStartFrame = shot.startFrame
		}
		const shotStartSeconds = toSegmentSeconds(shot.startFrame - lowerThirdStartFrame)
		return {
			...shotPicture,
			previousShot: shownPictures[i - 1]?.shotPicture ?? null,
			lowerThird: lowerThirdPath ? { lowerThirdPath, shotStartSeconds, isShownThroughout: true } : null,
			isSegmentStart: i === 0,
			isSegmentEnd: i === lastShotIndex,
			shotPath: `${filePrefix}-shot-${i}.mp4`,
		}
	})
}

// the podcast episode, the folder the render works in, the chapter's segment, its visual, when each of its parts
// starts in the audio, the lower third of its diagram stills, and the signal that stops the encodes
type RenderInspectionChapterOptions = {
	podcastEpisodeId: string
	workDirectory: string
	// what the chapter shows, and when
	segment: ChapterSegment
	visual: InspectionChapterVisual | undefined
	partStartSeconds: number[]
	lowerThirdText: LowerThirdText
	signal?: AbortSignal
}

/**
 * Renders one inspection chapter to its own file: its pictures drawn from its stored visual, and its shots at its parts'
 * times, encoded and joined by stream copy. Its pictures are deleted once its file is joined.
 */
export async function renderInspectionChapter({
	podcastEpisodeId,
	workDirectory,
	segment,
	visual,
	partStartSeconds,
	lowerThirdText,
	signal,
}: RenderInspectionChapterOptions): Promise<string> {
	// draw the chapter's pictures, then plan its shots over them
	const filePrefix = join(workDirectory, `chapter-${segment.position}`)
	const drawingOptions = { podcastEpisodeId, visual, lowerThirdText, filePrefix, signal }
	const chapterPictures = await drawInspectionChapterPictures(drawingOptions)
	const shots = toInspectionChapterShots({ visual, partStartSeconds, segment, pictures: chapterPictures.pictures })

	// encode the shots and join them into the chapter's file
	const shotEncodes = toInspectionShotEncodes({ shots, chapterPictures, filePrefix })
	await encodeVideoShots(shotEncodes, signal)
	const chapterPath = `${filePrefix}.mp4`
	const shotPaths = shotEncodes.map((shotEncode) => shotEncode.shotPath)
	await joinVideoPartShots({ shotPaths, listPath: `${filePrefix}-shots.txt`, partPath: chapterPath, signal })

	// the pictures go once the chapter's file is joined
	await Promise.all(chapterPictures.writtenPaths.map((filePath) => rm(filePath, { force: true })))
	return chapterPath
}

// the podcast episode, the folder the render works in, the topic video's timeline, the chapters' images, the stored
// script with each chapter's parts, the stored visuals, and the signal that stops the encodes
type RenderInspectionChaptersPartOptions = {
	podcastEpisodeId: string
	workDirectory: string
	// what the chapters show, and when
	segments: VideoSegment[]
	preparedChapterImages: PreparedChapterImages
	script: PodcastEpisodeScript
	inspectionVisuals: InspectionVisuals
	signal?: AbortSignal
}

/**
 * Renders an inspection's chapters part: each chapter from its stored visual at its parts' times, with no model call,
 * no snapshot, and no Resource Image, joined by stream copy. Returns null if the timeline has no chapters.
 */
export function renderInspectionChaptersPart({
	podcastEpisodeId,
	workDirectory,
	segments,
	preparedChapterImages,
	script,
	inspectionVisuals,
	signal,
}: RenderInspectionChaptersPartOptions): Promise<string | null> {
	// each chapter's script in its position's order, with its parts
	const scriptChapters = script.segments.flatMap((scriptSegment) => scriptSegment.chapters)
	return renderVideoChaptersPart({
		podcastEpisodeId,
		workDirectory,
		segments,
		renderChapter: (segment, chapter) =>
			renderInspectionChapter({
				podcastEpisodeId,
				workDirectory,
				segment,
				visual: inspectionVisuals.chapters[segment.position],
				partStartSeconds: (scriptChapters[segment.position]?.parts ?? []).map(
					(part) => part.startSeconds ?? segment.startSeconds,
				),
				lowerThirdText: chapter.lowerThirdText,
				signal,
			}),
		chapterImages: preparedChapterImages.chapterImages,
		podcastCardImages: preparedChapterImages.podcastCardImages,
		captionStartSeconds: [],
		signal,
	})
}

/**
 * Writes the FFMETADATA file of an inspection topic video's chapter markers, each chapter's title at its time in the
 * audio, which is its time in the topic video, and returns its path.
 */
export function writeInspectionChapterMarkers(
	workDirectory: string,
	videoChapterRows: VideoChapterRow[],
): Promise<string> {
	return writeChapterMetadataFile({
		temporaryDirectory: workDirectory,
		chapterTitles: videoChapterRows.map((videoChapterRow) => videoChapterRow.title),
		chapterTimes: videoChapterRows,
	})
}
