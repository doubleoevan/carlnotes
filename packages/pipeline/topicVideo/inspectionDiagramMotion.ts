import { darkRoast } from "@carlnotes/nightshift/colors"
import sharp from "sharp"
import { EDGE_LOOK, HIGHLIGHTED_EDGE_LOOK, toInspectionDiagramPlacement } from "./inspectionDiagrams"
import { toSegmentSeconds, VIDEO_FRAMES_PER_SECOND } from "./videoTimeline"

// the frames a flow's dot takes along one lit edge, the frames of one pulse of a repeated call, and the frames each
// edge holds once it lights in order
const FLOW_FRAMES_PER_EDGE = VIDEO_FRAMES_PER_SECOND
const REPEAT_PULSE_FRAMES = 2 * VIDEO_FRAMES_PER_SECOND
const LIT_EDGE_FRAMES = VIDEO_FRAMES_PER_SECOND

// how many points a curve of an edge's path is sampled at, and the dot's size on the frame
const CURVE_SAMPLE_COUNT = 16
const DOT_DIAMETER = 18

// a motion clip's encode: H.264 sharp enough for a diagram's lines, in the Matroska file that a shot loops
const MOTION_CLIP_ENCODE_ARGUMENTS = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "12", "-pix_fmt", "yuv420p"]

// a path tag of the svg, the path data inside it, and the tokens of that data: its command letters and its numbers
const PATH_TAG_PATTERN = /<path\b[^>]*>/g
const PATH_DATA_PATTERN = / d="([^"]*)"/
const PATH_TOKEN_PATTERN = /[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g

// the number of values each path command a flow reads takes: a move, a line, and a cubic curve
const PATH_COMMAND_VALUE_COUNTS: Record<string, number> = { M: 2, L: 2, C: 6 }

// the inner svg's view box, whose corner D2 sets at the diagram's top left
const INNER_VIEW_BOX_PATTERN = /<svg\b[^>]*\bclass="[^"]*d2-svg[^"]*"[^>]*viewBox="(-?[\d.]+) (-?[\d.]+)/

// a point on the film's frame, or in the svg's own units
type FramePoint = { x: number; y: number }

/**
 * Returns the points a flow's dot passes, one a frame: each lit edge's path in the diagram's svg in order, sampled
 * evenly along its length and placed where the still draws it. Returns null if the svg has no lit edge or an edge's
 * path cannot be read.
 */
export function toFlowDotPoints(diagramSvg: string): FramePoint[] | null {
	// each lit edge's path as the points it passes in the svg's units
	const edgePolylines = toLitEdgePathTags(diagramSvg).map((pathTag) =>
		toPathPolyline(PATH_DATA_PATTERN.exec(pathTag)?.[1] ?? ""),
	)
	if (edgePolylines.length === 0 || edgePolylines.some((edgePolyline) => edgePolyline === null)) {
		return null
	}

	// each point moved from the inner svg's corner onto the still, at the diagram's zoom
	const { zoom, left, top } = toInspectionDiagramPlacement(diagramSvg)
	const [, originX = "0", originY = "0"] = INNER_VIEW_BOX_PATTERN.exec(diagramSvg) ?? []
	const svgPoints = edgePolylines.flatMap((edgePolyline) => toEvenPoints(edgePolyline ?? [], FLOW_FRAMES_PER_EDGE))
	return svgPoints.map(({ x, y }) => ({
		x: left + (x - Number(originX)) * zoom,
		y: top + (y - Number(originY)) * zoom,
	}))
}

/**
 * Returns the svgs of a diagram's lit edges lighting in order: the first with only the first lit edge lit, and each
 * after it with one more. An edge not lit yet takes the plain edge's color and no arrowhead.
 */
export function toLitInOrderSvgs(diagramSvg: string): string[] {
	const litEdgeCount = toLitEdgePathTags(diagramSvg).length
	return Array.from({ length: litEdgeCount }, (_, i) => {
		// the edges up to this one stay lit, and every lit edge after it turns plain
		let litEdgeIndex = -1
		return diagramSvg.replace(PATH_TAG_PATTERN, (pathTag) => {
			litEdgeIndex += isLitEdgePathTag(pathTag) ? 1 : 0
			return isLitEdgePathTag(pathTag) && litEdgeIndex > i ? toPlainEdgePathTag(pathTag) : pathTag
		})
	})
}

// a lit edge's path tag in the plain edge's color, with no arrowhead
function toPlainEdgePathTag(pathTag: string): string {
	const plainPathTag = pathTag.replace(/ stroke="[^"]*"/, ` ${toStrokeAttribute(EDGE_LOOK.stroke)}`)
	return plainPathTag.replace(/ marker-end="[^"]*"/, "")
}

// a looped still as an input of some frames at the film's frame rate
function toLoopedStillInput(stillPath: string, frameCount: number): string[] {
	const seconds = String(toSegmentSeconds(frameCount))
	return ["-loop", "1", "-framerate", String(VIDEO_FRAMES_PER_SECOND), "-t", seconds, "-i", stillPath]
}

// the arguments that end a motion clip: the filter graph's output, its frames, and its encode to the clip's file
function toMotionClipOutput(frameCount: number, clipPath: string): string[] {
	return [
		"-map",
		"[clip]",
		"-frames:v",
		String(frameCount),
		...MOTION_CLIP_ENCODE_ARGUMENTS,
		"-f",
		"matroska",
		clipPath,
	]
}

// the lit diagram's still, the dot's png, the points the dot passes one a frame, and the clip to write
type ToFlowClipArgumentsOptions = { stillPath: string; dotPath: string; dotPoints: FramePoint[]; clipPath: string }

/**
 * Returns ffmpeg's arguments for a flow's clip: the dot over the lit diagram at its point in each frame.
 */
export function toFlowClipArguments({ stillPath, dotPath, dotPoints, clipPath }: ToFlowClipArgumentsOptions): string[] {
	// each axis as one sum that is the dot's corner in each frame
	const frameCount = dotPoints.length
	const toFrameExpression = (values: number[]): string =>
		values.map((value, i) => `eq(n,${i})*${Math.max(0, Math.round(value - DOT_DIAMETER / 2))}`).join("+")
	const dotX = toFrameExpression(dotPoints.map((dotPoint) => dotPoint.x))
	const dotY = toFrameExpression(dotPoints.map((dotPoint) => dotPoint.y))
	return [
		...["-y", ...toLoopedStillInput(stillPath, frameCount), ...toLoopedStillInput(dotPath, frameCount)],
		...["-filter_complex", `[0:v][1:v]overlay=x='${dotX}':y='${dotY}':eval=frame,format=yuv420p[clip]`],
		...toMotionClipOutput(frameCount, clipPath),
	]
}

// the lit diagram's still, the plain diagram's still, and the clip to write
type ToRepeatClipArgumentsOptions = { litStillPath: string; plainStillPath: string; clipPath: string }

/**
 * Returns ffmpeg's arguments for a repeated call's clip: a blend that pulses from the lit diagram to the plain one and
 * back once in each loop.
 */
export function toRepeatClipArguments({
	litStillPath,
	plainStillPath,
	clipPath,
}: ToRepeatClipArgumentsOptions): string[] {
	// the lit diagram's share of each pixel, from all of it to none and back
	const pulseSeconds = toSegmentSeconds(REPEAT_PULSE_FRAMES)
	const litShare = `(0.5+0.5*cos(2*PI*T/${pulseSeconds}))`
	return [
		...["-y", ...toLoopedStillInput(litStillPath, REPEAT_PULSE_FRAMES)],
		...toLoopedStillInput(plainStillPath, REPEAT_PULSE_FRAMES),
		...["-filter_complex", `[0:v][1:v]blend=all_expr='A*${litShare}+B*(1-${litShare})',format=yuv420p[clip]`],
		...toMotionClipOutput(REPEAT_PULSE_FRAMES, clipPath),
	]
}

// the stills of the edges lighting in order, and the clip to write
type ToLitInOrderClipArgumentsOptions = { stillPaths: string[]; clipPath: string }

/**
 * Returns ffmpeg's arguments for the clip of a flow whose path cannot be read: each still of one more lit edge for a
 * second, in order.
 */
export function toLitInOrderClipArguments({ stillPaths, clipPath }: ToLitInOrderClipArgumentsOptions): string[] {
	const inputLabels = stillPaths.map((_, i) => `[${i}:v]`).join("")
	return [
		...["-y", ...stillPaths.flatMap((stillPath) => toLoopedStillInput(stillPath, LIT_EDGE_FRAMES))],
		...["-filter_complex", `${inputLabels}concat=n=${stillPaths.length}:v=1:a=0,format=yuv420p[clip]`],
		...toMotionClipOutput(stillPaths.length * LIT_EDGE_FRAMES, clipPath),
	]
}

// the path tags of a diagram's lit edges, in the svg's order
function toLitEdgePathTags(diagramSvg: string): string[] {
	return (diagramSvg.match(PATH_TAG_PATTERN) ?? []).filter(isLitEdgePathTag)
}

// whether a path tag is an edge drawn in the lit edge's color
function isLitEdgePathTag(pathTag: string): boolean {
	return (
		pathTag.includes('class="connection"') &&
		pathTag.toLowerCase().includes(toStrokeAttribute(HIGHLIGHTED_EDGE_LOOK.stroke))
	)
}

// an svg stroke attribute of a color, as D2 writes it
function toStrokeAttribute(color: string): string {
	return `stroke="${color.toLowerCase()}"`
}

// the points a path passes: its moves, its lines, and each cubic curve sampled along it, or null for a path with any
// other command or too few values
function toPathPolyline(pathData: string): FramePoint[] | null {
	const tokens = pathData.match(PATH_TOKEN_PATTERN) ?? []
	const polyline: FramePoint[] = []
	let command = ""
	let tokenIndex = 0
	while (tokenIndex < tokens.length) {
		// a letter sets the command, which the values after it repeat
		const token = tokens[tokenIndex] ?? ""
		if (/[A-Za-z]/.test(token)) {
			command = token
			tokenIndex += 1
			continue
		}

		// read the command's values, or stop on a command a flow does not read
		const valueCount = PATH_COMMAND_VALUE_COUNTS[command]
		const values = tokens.slice(tokenIndex, tokenIndex + (valueCount ?? 0)).map(Number)
		if (!valueCount || values.length < valueCount || values.some((value) => !Number.isFinite(value))) {
			return null
		}

		// add the points the command passes
		tokenIndex += valueCount
		polyline.push(...toCommandPoints(command, values, polyline.at(-1)))
	}
	return polyline.length >= 2 ? polyline : null
}

// the points one path command adds: its end for a move or a line, and points along a cubic curve from the last point
function toCommandPoints(command: string, values: number[], lastPoint: FramePoint | undefined): FramePoint[] {
	const [x1 = 0, y1 = 0, x2 = 0, y2 = 0, x = 0, y = 0] = values
	if (command !== "C") {
		return [{ x: x1, y: y1 }]
	}

	// sample the curve from the last point through its two control points to its end
	const start = lastPoint ?? { x: x1, y: y1 }
	return Array.from({ length: CURVE_SAMPLE_COUNT }, (_, i) => {
		const t = (i + 1) / CURVE_SAMPLE_COUNT
		const [a, b, c, d] = [(1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t ** 2, t ** 3]
		return { x: a * start.x + b * x1 + c * x2 + d * x, y: a * start.y + b * y1 + c * y2 + d * y }
	})
}

// some points spread evenly along a polyline's length, from its first point to its last
function toEvenPoints(polyline: FramePoint[], pointCount: number): FramePoint[] {
	// the distance along the polyline to each of its points
	const distances = polyline.map(() => 0)
	for (let i = 1; i < polyline.length; i++) {
		const [from, to] = [polyline[i - 1] ?? { x: 0, y: 0 }, polyline[i] ?? { x: 0, y: 0 }]
		distances[i] = (distances[i - 1] ?? 0) + Math.hypot(to.x - from.x, to.y - from.y)
	}

	// each even distance, between the two points it falls between
	const totalDistance = distances.at(-1) ?? 0
	return Array.from({ length: pointCount }, (_, i) => {
		const distance = (totalDistance * i) / Math.max(pointCount - 1, 1)
		const nextIndex = Math.max(
			1,
			distances.findIndex((pointDistance) => pointDistance >= distance),
		)
		const [from, to] = [polyline[nextIndex - 1] ?? { x: 0, y: 0 }, polyline[nextIndex] ?? { x: 0, y: 0 }]
		const span = (distances[nextIndex] ?? 0) - (distances[nextIndex - 1] ?? 0)
		const share = span > 0 ? (distance - (distances[nextIndex - 1] ?? 0)) / span : 0
		return { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share }
	})
}

// the dot a flow moves: a light disc with a ring in the lit edge's color
export function toFlowDotPng(): Promise<Uint8Array> {
	const radius = DOT_DIAMETER / 2
	const dotSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${DOT_DIAMETER}" height="${DOT_DIAMETER}"><circle cx="${radius}" cy="${radius}" r="${radius - 2}" fill="${darkRoast.foreground}" stroke="${darkRoast.primary}" stroke-width="3"/></svg>`
	return sharp(Buffer.from(dotSvg)).png().toBuffer()
}
