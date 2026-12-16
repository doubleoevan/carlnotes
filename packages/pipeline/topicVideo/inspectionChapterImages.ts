// an inspection chapter's pictures, drawn from its stored visuals with no model call and no Resource Image: its diagram
// stills, a finding's code and sketch stills, the motion of its lit diagram, and the host illustration with its steam,
// which shows in place of any picture that fails to draw

import {
	toFlowClipArguments,
	toFlowDotPng,
	toFlowDotPoints,
	toLitInOrderClipArguments,
	toLitInOrderSvgs,
	toRepeatClipArguments,
} from "./inspectionDiagramMotion"

export {
	toFlowClipArguments,
	toFlowDotPoints,
	toLitInOrderClipArguments,
	toLitInOrderSvgs,
	toRepeatClipArguments,
} from "./inspectionDiagramMotion"

import { runFfmpeg } from "@carlnotes/models/ffmpeg"
import { reportError } from "@carlnotes/server/monitoring"
import {
	drawInspectionCodeStills,
	drawInspectionFixSketchStills,
	type InspectionCodeStill,
} from "./inspectionCodeStills"
import { renderInspectionDiagramSvgs, toInspectionDiagramPng } from "./inspectionDiagrams"
import type { InspectionChapterVisual } from "./inspectionVisuals"
import { loadPodcastCardAnimationPath } from "./reviewedAnimation"
import { type ShownImageStill, toChapterLowerThirdText, type VideoChapterRow } from "./topicVideoInputs"
import { type PreparedChapterImages, toFirstChapterImages } from "./videoChapterImages"
import { type LowerThirdText, loadPodcastCardStillPng, PODCAST_CARD_ZOOM_LIMIT, toLowerThirdPng } from "./videoFrames"
import type { VideoSegmentImage } from "./videoParts"

// how long a motion clip may take to encode: a few seconds of frames
const MOTION_CLIP_TIMEOUT_MS = 2 * 60 * 1000

// what one picture an inspection chapter shows is: a diagram still by its index in the chapter's D2 texts, the lit
// diagram with its motion, the code still, the sketch still, or the host illustration
export type InspectionPictureKey =
	| `diagram-${number}`
	| "motion"
	| "code"
	| "sketch"
	| `code-${number}`
	| `sketch-${number}`
	| "host"

// one picture on disk: its still and how far it may zoom, the looping clip that moves it, and its lower third png, or
// null for none
export type InspectionPicture = {
	stillPath: string
	zoomLimit: number
	reviewedAnimationPath?: string
	lowerThirdPath: string | null
}

// a chapter's pictures by their keys, the host illustration that shows in place of a missing one, and the files the
// drawing wrote, which the chapter deletes once it is encoded
export type InspectionChapterPictures = {
	pictures: Map<InspectionPictureKey, InspectionPicture>
	hostPicture: InspectionPicture
	writtenPaths: string[]
}

// the podcast episode, the chapter's visual, the lower third its diagram stills show, the start of its file names,
// and the signal that stops the drawing
type DrawInspectionChapterPicturesOptions = {
	podcastEpisodeId: string
	visual: InspectionChapterVisual | undefined
	lowerThirdText: LowerThirdText
	filePrefix: string
	signal?: AbortSignal
}

// what a drawing step reads: the chapter's visual, its pictures so far, the start of its file names and the files
// written so far, how it reports a picture that fails, and the signal that stops it
type PictureDrawing = {
	visual: InspectionChapterVisual
	pictures: Map<InspectionPictureKey, InspectionPicture>
	filePrefix: string
	writtenPaths: string[]
	reportFailure: (step: string) => (error: unknown) => null
	signal?: AbortSignal
}

/**
 * Draws an inspection chapter's pictures to files: its diagram stills under the chapter's lower third, a finding's
 * code and sketch stills under their own, the motion of its lit diagram, and the host illustration with its steam. A
 * picture that fails to draw is reported and left out, and a motion that fails leaves its diagram still.
 */
export async function drawInspectionChapterPictures({
	podcastEpisodeId,
	visual,
	lowerThirdText,
	filePrefix,
	signal,
}: DrawInspectionChapterPicturesOptions): Promise<InspectionChapterPictures> {
	// each failure is reported unless the render was stopped
	const reportFailure = (step: string) => (error: unknown) => {
		signal?.throwIfAborted()
		reportError(error, "topic-video", { podcastEpisodeId, step })
		return null
	}

	// the host illustration with its steam, which a chapter with no visual shows throughout
	const pictures = new Map<InspectionPictureKey, InspectionPicture>()
	const pictureDrawing = { pictures, filePrefix, writtenPaths: [] as string[], reportFailure, signal }
	const hostPicture: InspectionPicture = {
		stillPath: await writePictureFile(pictureDrawing, "host.png", await loadPodcastCardStillPng()),
		zoomLimit: PODCAST_CARD_ZOOM_LIMIT,
		reviewedAnimationPath: await loadPodcastCardAnimationPath(),
		lowerThirdPath: null,
	}
	if (!visual) {
		return { pictures, hostPicture, writtenPaths: pictureDrawing.writtenPaths }
	}

	// the diagrams, then a finding's code and sketch, then the lit diagram's motion
	const visualDrawing = { ...pictureDrawing, visual }
	const diagramSvgs = await drawDiagramPictures(visualDrawing, lowerThirdText)
	await drawCodePictures(visualDrawing)
	await drawMotionPicture(visualDrawing, diagramSvgs)
	return { pictures, hostPicture, writtenPaths: pictureDrawing.writtenPaths }
}

// write one of the chapter's files under its file prefix, record it, and return its path
async function writePictureFile(
	{ filePrefix, writtenPaths }: Pick<PictureDrawing, "filePrefix" | "writtenPaths">,
	fileName: string,
	bytes: Uint8Array,
): Promise<string> {
	const filePath = `${filePrefix}-${fileName}`
	writtenPaths.push(filePath)
	await Bun.write(filePath, bytes)
	return filePath
}

// draw the chapter's diagram stills under its lower third, and return their svgs, none if they fail to render
async function drawDiagramPictures(pictureDrawing: PictureDrawing, lowerThirdText: LowerThirdText): Promise<string[]> {
	// render every D2 text in one batch, and the chapter's lower third once for all of them
	const { visual, pictures, reportFailure } = pictureDrawing
	const diagramSvgs =
		(await renderInspectionDiagramSvgs(visual.d2Texts).catch(reportFailure("inspection-diagram"))) ?? []
	const lowerThirdPng = diagramSvgs.length > 0 ? await toLowerThirdPng(lowerThirdText) : null
	const lowerThirdPath = lowerThirdPng && (await writePictureFile(pictureDrawing, "title.png", lowerThirdPng))

	// each diagram's still, left out if it fails to draw
	for (const [i, diagramSvg] of diagramSvgs.entries()) {
		const stillPng = await toInspectionDiagramPng(diagramSvg).catch(reportFailure("inspection-diagram"))
		if (!stillPng) {
			continue
		}

		// write the still, which shows under the chapter's lower third
		const stillPath = await writePictureFile(pictureDrawing, `diagram-${i}.png`, stillPng)
		pictures.set(`diagram-${i}`, { stillPath, zoomLimit: 1, lowerThirdPath })
	}
	return diagramSvgs
}

// draw a finding chapter's code still and its sketch still, each under its own lower third, and leave out a still with
// no lines or one that fails to draw
async function drawCodePictures(pictureDrawing: PictureDrawing): Promise<void> {
	// the code still, and the sketch still
	const { visual, pictures, reportFailure } = pictureDrawing
	const { filePath, codeLines: sourceLines, fixSketch } = visual
	const onFailure = reportFailure("inspection-code-still")
	const codeStills: ["code" | "sketch", Promise<InspectionCodeStill[] | null> | null][] = [
		["code", filePath && sourceLines ? drawInspectionCodeStills({ filePath, sourceLines }).catch(onFailure) : null],
		["sketch", filePath && fixSketch ? drawInspectionFixSketchStills({ filePath, fixSketch }).catch(onFailure) : null],
	]

	// Preserve page order and the original picture key for the first page.
	for (const [pictureKey, codePages] of codeStills) {
		const pages = await codePages
		for (const [index, page] of (pages ?? []).entries()) {
			// write each code page as a still
			const key: InspectionPictureKey = index === 0 ? pictureKey : `${pictureKey}-${index}`
			const stillPath = await writePictureFile(pictureDrawing, `${key}.png`, page.stillPng)
			// generate and save the lower third
			const lowerThirdPng = await toLowerThirdPng(page.lowerThirdText)
			const lowerThirdPath = await writePictureFile(pictureDrawing, `${key}-title.png`, lowerThirdPng)
			pictures.set(key, { stillPath, zoomLimit: 1, lowerThirdPath })
		}
	}
}

// draw the motion of a finding chapter's lit diagram: a dot along its lit edges for a flow, or else its edges lit in
// order, and a pulse between the lit and the plain diagram for a repeat. a motion that fails leaves the lit still
async function drawMotionPicture(pictureDrawing: PictureDrawing, diagramSvgs: string[]): Promise<void> {
	// a chapter that moves needs its lit diagram, and keeps it still if its motion fails
	const { visual, pictures, filePrefix, writtenPaths, reportFailure, signal } = pictureDrawing
	const [litSvg] = diagramSvgs
	const litPicture = pictures.get("diagram-0")
	if (!litPicture || !litSvg || visual.motion === "none") {
		return
	}
	pictures.set("motion", litPicture)

	// the motion clip's arguments, then its encode
	const clipPath = `${filePrefix}-motion.mkv`
	writtenPaths.push(clipPath)
	const motionClipArguments = await toMotionClipArguments({ ...pictureDrawing, litSvg, litPicture, clipPath }).catch(
		reportFailure("inspection-motion"),
	)
	const motionClipBytes =
		motionClipArguments &&
		(await runFfmpeg({ ffmpegArguments: motionClipArguments, timeoutMs: MOTION_CLIP_TIMEOUT_MS, signal }).catch(
			reportFailure("inspection-motion"),
		))
	if (motionClipBytes) {
		pictures.set("motion", { ...litPicture, reviewedAnimationPath: clipPath })
	}
}

// the drawing, the lit diagram's svg and picture, and the clip to write
type ToMotionClipArgumentsOptions = PictureDrawing & { litSvg: string; litPicture: InspectionPicture; clipPath: string }

// the arguments of a chapter's motion clip: a pulse for a repeat, and a dot along the lit edges for a flow, or the lit
// edges in order if a path cannot be read
async function toMotionClipArguments(options: ToMotionClipArgumentsOptions): Promise<string[]> {
	// a repeat pulses between the lit and the plain diagram
	const { visual, pictures, litSvg, litPicture, clipPath } = options
	const plainPicture = pictures.get("diagram-1")
	if (visual.motion === "repeat") {
		if (!plainPicture) {
			throw new Error("A repeated call has no plain diagram to pulse with")
		}
		return toRepeatClipArguments({
			litStillPath: litPicture.stillPath,
			plainStillPath: plainPicture.stillPath,
			clipPath,
		})
	}

	// a flow moves a dot along its lit edges' paths
	const dotPoints = toFlowDotPoints(litSvg)
	if (dotPoints) {
		const dotPath = await writePictureFile(options, "dot.png", await toFlowDotPng())
		return toFlowClipArguments({ stillPath: litPicture.stillPath, dotPath, dotPoints, clipPath })
	}

	// a path that cannot be read lights its edges in order
	const litInOrderSvgs = toLitInOrderSvgs(litSvg)
	if (litInOrderSvgs.length === 0) {
		throw new Error("A flow's diagram has no lit edge")
	}

	// a still for each edge that lights, in order
	const stillPaths: string[] = []
	for (const [i, litInOrderSvg] of litInOrderSvgs.entries()) {
		stillPaths.push(await writePictureFile(options, `lit-${i}.png`, await toInspectionDiagramPng(litInOrderSvg)))
	}
	return toLitInOrderClipArguments({ stillPaths, clipPath })
}

// the chapters, the image the film shows, and the host illustration's steam if the render version shows it
type ToInspectionChapterImagesOptions = {
	videoChapterRows: VideoChapterRow[]
	shownImageStill: ShownImageStill
	podcastCardAnimationPath?: string
}

/**
 * Returns the chapters' images of an inspection's topic video: each chapter with no image of its own under its lower
 * third, which its own renderer draws, the podcast card for any other segment, and the images the intro and the
 * sign-off cut through, as a film's with no chapter image.
 */
export function toInspectionChapterImages({
	videoChapterRows,
	shownImageStill,
	podcastCardAnimationPath,
}: ToInspectionChapterImagesOptions): PreparedChapterImages {
	// the podcast card, and each chapter's lower third with no image
	const podcastCardImage: VideoSegmentImage = {
		reviewedAnimationPath: podcastCardAnimationPath,
		loadStillPng: loadPodcastCardStillPng,
		zoomLimit: PODCAST_CARD_ZOOM_LIMIT,
	}
	const chapterImages = new Map(
		videoChapterRows.map((videoChapterRow) => [
			videoChapterRow.position,
			{ images: [], lowerThirdText: toChapterLowerThirdText(videoChapterRow) },
		]),
	)
	return {
		chapterImages,
		podcastCardImages: [podcastCardImage],
		firstChapterImages: toFirstChapterImages({
			chapterImages,
			podcastCardImage,
			isFilmImagePodcastCard: shownImageStill.isPodcastCard,
		}),
		newlyGeneratedChapterImageCount: 0,
	}
}
