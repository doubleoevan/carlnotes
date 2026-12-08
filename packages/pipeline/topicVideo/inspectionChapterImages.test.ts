// an inspection chapter's pictures: a flow's dot on the lit edges where the still draws them, the motion clips' ffmpeg
// arguments for a flow, a repeated call, and edges lit in order, and the fallbacks. an edge path that cannot be read
// lights its edges in order, a motion that fails leaves the lit still, and a still that fails shows the host
// illustration. the diagrams render with D2 for real, and ffmpeg is stubbed
import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import * as ffmpeg from "@carlnotes/models/ffmpeg"
import { darkRoast, toColorChannels } from "@carlnotes/nightshift/colors"
import * as monitoring from "@carlnotes/server/monitoring"
import sharp from "sharp"
import {
	drawInspectionChapterPictures,
	toFlowClipArguments,
	toFlowDotPoints,
	toLitInOrderClipArguments,
	toLitInOrderSvgs,
	toRepeatClipArguments,
} from "./inspectionChapterImages"
import { toInspectionChapterShots, toInspectionShotEncodes } from "./inspectionChapterShots"
import * as inspectionCodeStills from "./inspectionCodeStills"
import * as inspectionDiagrams from "./inspectionDiagrams"
import type { InspectionChapterVisual } from "./inspectionVisuals"

// a repository of four components in two groups, with a request flow through two of its edges
const GRAPH = inspectionDiagrams.inspectionGraph.parse({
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
const FLOW_HIGHLIGHT = {
	nodeNames: ["Routes", "Billing", "Postgres"],
	edges: [
		{ from: "Routes", to: "Billing" },
		{ from: "Billing", to: "Postgres" },
	],
}

// a finding chapter whose narration is that flow, with its lit slice, its plain map, its code, and its sketch
const FLOW_VISUAL: InspectionChapterVisual = {
	chapterKind: "finding",
	title: "Unbounded retries",
	inspectionFindingId: "finding-1",
	d2Texts: [
		inspectionDiagrams.toInspectionDiagramD2Text({ graph: GRAPH, highlight: FLOW_HIGHLIGHT }),
		inspectionDiagrams.toInspectionDiagramD2Text({ graph: GRAPH }),
	],
	highlight: FLOW_HIGHLIGHT,
	motion: "flow",
	filePath: "apps/api/billing.ts",
	codeLines: { startLine: 10, lines: ["export async function charge() {", "\treturn retry(charge)", "}"] },
	fixSketch: "return retry(charge, { limit: 3 })",
}

// the lower third the chapter's diagrams show
const LOWER_THIRD_TEXT = { title: "Unbounded retries", detail: "github.com" }

// the lit slice's and the plain map's svgs, rendered once, and the folder the pictures are drawn in
let litSvg = ""
let plainSvg = ""
let workDirectory = ""

// render the two diagrams, and make the work folder
beforeAll(async () => {
	;[litSvg = "", plainSvg = ""] = await inspectionDiagrams.renderInspectionDiagramSvgs(FLOW_VISUAL.d2Texts)
	workDirectory = await mkdtemp(join(tmpdir(), "inspection-pictures-"))
})

// put every spy back after each test, and delete the work folder at the end
afterEach(() => {
	mock.restore()
})
afterAll(async () => {
	await rm(workDirectory, { recursive: true, force: true })
})

// the svg with every lit edge's path written in an arc, a command the flow does not read
function toArcEdgeSvg(diagramSvg: string): string {
	return diagramSvg.replace(/<path\b[^>]*>/g, (pathTag) =>
		pathTag.includes('class="connection"') && pathTag.toLowerCase().includes(darkRoast.primary.toLowerCase())
			? pathTag.replace(/ d="[^"]*"/, ' d="M 10 10 A 20 20 0 0 1 60 60"')
			: pathTag,
	)
}

// how many of an svg's edges are lit
function countLitEdges(diagramSvg: string): number {
	const pathTags = diagramSvg.match(/<path\b[^>]*>/g) ?? []
	const litStroke = `stroke="${darkRoast.primary.toLowerCase()}"`
	return pathTags.filter((pathTag) => pathTag.includes('class="connection"') && pathTag.includes(litStroke)).length
}

// the chapter's pictures drawn into the work folder under a file prefix of its own
function drawPictures(filePrefixName: string): ReturnType<typeof drawInspectionChapterPictures> {
	return drawInspectionChapterPictures({
		podcastEpisodeId: "episode-1",
		visual: FLOW_VISUAL,
		lowerThirdText: LOWER_THIRD_TEXT,
		filePrefix: join(workDirectory, filePrefixName),
	})
}

// a request flow: the dot passes along each lit edge for a second, on the pixels the still draws the edge in
test("a flow's dot passes along the lit edges, where the still draws them", async () => {
	// a second of points for each of the two lit edges, all on the frame
	const dotPoints = toFlowDotPoints(litSvg) ?? []
	expect(countLitEdges(litSvg)).toBe(2)
	expect(dotPoints).toHaveLength(48)
	expect(dotPoints.every(({ x, y }) => x >= 0 && x < 1280 && y >= 0 && y < 720)).toBe(true)

	// the still's pixels around each point, as raw rgb
	const stillPng = await inspectionDiagrams.toInspectionDiagramPng(litSvg)
	const { data, info } = await sharp(stillPng).removeAlpha().raw().toBuffer({ resolveWithObject: true })
	const [litRed, litGreen, litBlue] = toColorChannels(darkRoast.primary).channels
	const isLitPixel = (x: number, y: number): boolean => {
		const offset = (Math.round(y) * info.width + Math.round(x)) * 3
		const [red = 0, green = 0, blue = 0] = [data[offset], data[offset + 1], data[offset + 2]]
		return Math.abs(red - litRed) + Math.abs(green - litGreen) + Math.abs(blue - litBlue) < 60
	}

	// nearly every point has a pixel of the lit edge's color within 4 pixels
	const nearOffsets = Array.from({ length: 9 }, (_, i) => i - 4)
	const pointsOnEdge = dotPoints.filter(({ x, y }) =>
		nearOffsets.some((dx) => nearOffsets.some((dy) => isLitPixel(x + dx, y + dy))),
	)
	expect(pointsOnEdge.length).toBeGreaterThanOrEqual(dotPoints.length * 0.9)
})

// the flow's clip overlays the dot at its point in each frame, one frame a point
test("a flow's clip moves the dot one point a frame over the lit still", () => {
	const flowArguments = toFlowClipArguments({
		stillPath: "/work/diagram-0.png",
		dotPath: "/work/dot.png",
		dotPoints: [
			{ x: 100, y: 200 },
			{ x: 110, y: 205 },
			{ x: 120, y: 210 },
		],
		clipPath: "/work/motion.mkv",
	}).join(" ")
	expect(flowArguments).toContain("-loop 1 -framerate 24 -t 0.125 -i /work/diagram-0.png")
	expect(flowArguments).toContain("[0:v][1:v]overlay=x='eq(n,0)*91+eq(n,1)*101+eq(n,2)*111'")
	expect(flowArguments).toContain(":y='eq(n,0)*191+eq(n,1)*196+eq(n,2)*201':eval=frame")
	expect(flowArguments).toContain("-frames:v 3 -c:v libx264")
	expect(flowArguments).toEndWith("-f matroska /work/motion.mkv")
})

// a repeated call: a blend from the lit diagram to the plain one and back over two seconds
test("a repeated call's clip pulses between the lit and the plain diagram", () => {
	const repeatArguments = toRepeatClipArguments({
		litStillPath: "/work/diagram-0.png",
		plainStillPath: "/work/diagram-1.png",
		clipPath: "/work/motion.mkv",
	}).join(" ")
	expect(repeatArguments).toContain("-i /work/diagram-0.png -loop 1 -framerate 24 -t 2 -i /work/diagram-1.png")
	expect(repeatArguments).toContain("blend=all_expr='A*(0.5+0.5*cos(2*PI*T/2))+B*(1-(0.5+0.5*cos(2*PI*T/2)))'")
	expect(repeatArguments).toContain("-frames:v 48")
})

// an edge's path that cannot be read: no dot, and the edges light one more a second instead
test("an edge path that cannot be read lights the edges in order", () => {
	// the flow reads no point from an arc
	const arcSvg = toArcEdgeSvg(litSvg)
	expect(toFlowDotPoints(arcSvg)).toBeNull()

	// the first svg lights the first edge alone, and the second both, with the plain edges' arrowheads gone
	const litInOrderSvgs = toLitInOrderSvgs(litSvg)
	expect(litInOrderSvgs.map(countLitEdges)).toEqual([1, 2])
	expect(litInOrderSvgs[1]).toBe(litSvg)

	// each lit still holds a second, joined in order
	const litInOrderArguments = toLitInOrderClipArguments({
		stillPaths: ["/work/lit-0.png", "/work/lit-1.png"],
		clipPath: "/work/motion.mkv",
	}).join(" ")
	expect(litInOrderArguments).toContain("[0:v][1:v]concat=n=2:v=1:a=0")
	expect(litInOrderArguments).toContain("-frames:v 48")
})

// the drawing turns a flow it cannot read into the lit-in-order clip, with no failure reported
test("a drawn flow whose path cannot be read encodes its edges lit in order", async () => {
	// the diagrams render with arcs, and ffmpeg records the clip's arguments
	spyOn(inspectionDiagrams, "renderInspectionDiagramSvgs").mockResolvedValue([toArcEdgeSvg(litSvg), plainSvg])
	const runFfmpegSpy = spyOn(ffmpeg, "runFfmpeg").mockResolvedValue(new Uint8Array())
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})
	const chapterPictures = await drawPictures("chapter-arc")

	// the clip lights two edges in order, and the motion loops it over the lit still
	const [clipArguments = []] = runFfmpegSpy.mock.calls.map(([runOptions]) => runOptions.ffmpegArguments)
	expect(clipArguments.join(" ")).toContain("concat=n=2:v=1:a=0")
	expect(chapterPictures.pictures.get("motion")?.reviewedAnimationPath).toBe(
		join(workDirectory, "chapter-arc-motion.mkv"),
	)
	expect(reportErrorSpy).not.toHaveBeenCalled()
})

// a motion that fails to encode leaves the lit diagram still, reported, and the render goes on
test("a motion that fails leaves the static lit still", async () => {
	// ffmpeg fails the clip
	spyOn(ffmpeg, "runFfmpeg").mockRejectedValue(new Error("ffmpeg failed"))
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})
	const chapterPictures = await drawPictures("chapter-still")

	// the motion is the lit diagram's still, with no clip
	const litPicture = chapterPictures.pictures.get("diagram-0")
	expect(chapterPictures.pictures.get("motion")).toEqual(litPicture)
	expect(litPicture?.reviewedAnimationPath).toBeUndefined()
	expect(reportErrorSpy.mock.calls[0]?.[2]).toEqual({ podcastEpisodeId: "episode-1", step: "inspection-motion" })
})

// a diagram or a code still that fails to draw is left out, reported, and its shots show the host illustration
test("a still that fails to draw shows the host illustration with its steam", async () => {
	// the diagrams and the code still fail, and the sketch draws
	spyOn(inspectionDiagrams, "renderInspectionDiagramSvgs").mockRejectedValue(new Error("d2 failed"))
	spyOn(inspectionCodeStills, "drawInspectionCodeStills").mockRejectedValue(new Error("font failed"))
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})
	const chapterPictures = await drawPictures("chapter-host")
	expect([...chapterPictures.pictures.keys()]).toEqual(["sketch"])
	expect(reportErrorSpy.mock.calls.map(([, , extra]) => extra?.step)).toEqual([
		"inspection-diagram",
		"inspection-code-still",
	])

	// the parts that show the diagram and the code show the host illustration with its steam, and the sketch shows
	const segment = { startSeconds: 0, frameCount: 30 * 24 }
	const shots = toInspectionChapterShots({ visual: FLOW_VISUAL, partStartSeconds: [0, 10, 20], segment })
	const shotEncodes = toInspectionShotEncodes({
		shots,
		chapterPictures,
		filePrefix: join(workDirectory, "chapter-host"),
	})
	const { stillPath: hostStillPath, reviewedAnimationPath } = chapterPictures.hostPicture
	expect(reviewedAnimationPath).toBeDefined()
	const shotStillPaths: (string | undefined)[] = shotEncodes.map((shotEncode) => shotEncode.stillPath)
	expect(shotStillPaths).toEqual([
		hostStillPath,
		hostStillPath,
		chapterPictures.pictures.get("sketch")?.stillPath,
		hostStillPath,
	])
})
