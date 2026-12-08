// an inspection chapter's shots and their ffmpeg arguments, for each row of design D18's table: a static structure
// still, the system map's groups at an even split, a flow's looping clip, the fix's crossfade to its sketch or to the
// plain map, and the steam that ends each chapter. the cuts follow the parts' times
import { expect, test } from "bun:test"
import type { InspectionChapterPictures, InspectionPicture, InspectionPictureKey } from "./inspectionChapterImages"
import { type InspectionShot, toInspectionChapterShots, toInspectionShotEncodes } from "./inspectionChapterShots"
import type { InspectionChapterVisual } from "./inspectionVisuals"
import { toVideoShotArguments, type VideoShotEncode } from "./videoEncode"
import { toVideoShots } from "./videoShots"
import { VIDEO_FRAMES_PER_SECOND } from "./videoTimeline"

// a chapter's segment: 30 seconds that start 100 seconds into the audio
const SEGMENT = { startSeconds: 100, frameCount: 30 * VIDEO_FRAMES_PER_SECOND }

// the frames the steam holds at the end of each chapter, and the frame it starts at in the segment
const STEAM_FRAMES = 3 * VIDEO_FRAMES_PER_SECOND
const STEAM_START_FRAME = SEGMENT.frameCount - STEAM_FRAMES

// a finding chapter whose narration is a flow and whose fix has a sketch
const FINDING_VISUAL: InspectionChapterVisual = {
	chapterKind: "finding",
	title: "Unbounded retries",
	inspectionFindingId: "finding-1",
	d2Texts: ["lit slice", "plain map"],
	highlight: { nodeNames: ["Routes"], edges: [{ from: "Routes", to: "Billing" }] },
	motion: "flow",
	filePath: "apps/api/billing.ts",
	codeLines: { startLine: 10, lines: ["retry()"] },
	fixSketch: "retry({ limit: 3 })",
}

// the host illustration with its steam, which every chapter ends on and any missing picture shows as
const HOST_PICTURE: InspectionPicture = {
	stillPath: "/work/chapter-1-host.png",
	zoomLimit: 2,
	reviewedAnimationPath: "/work/host-steam.mkv",
	lowerThirdPath: null,
}

// a frame count from seconds
function toFrames(seconds: number): number {
	return Math.round(seconds * VIDEO_FRAMES_PER_SECOND)
}

// a chapter's pictures, each a static still under the chapter's title or its own lower third, and the flow's clip
function toChapterPictures(pictureKeys: InspectionPictureKey[]): InspectionChapterPictures {
	const pictures = new Map<InspectionPictureKey, InspectionPicture>(
		pictureKeys.map((pictureKey) => {
			// a diagram shows under the chapter's title, and the code and the sketch under their own lower thirds
			const isDiagram = pictureKey.startsWith("diagram") || pictureKey === "motion"
			const lowerThirdPath = isDiagram ? "/work/chapter-1-title.png" : `/work/chapter-1-${pictureKey}-title.png`
			const stillPath = `/work/chapter-1-${pictureKey === "motion" ? "diagram-0" : pictureKey}.png`
			const reviewedAnimationPath = pictureKey === "motion" ? "/work/chapter-1-motion.mkv" : undefined
			return [pictureKey, { stillPath, zoomLimit: 1, reviewedAnimationPath, lowerThirdPath }]
		}),
	)
	return { pictures, hostPicture: HOST_PICTURE, writtenPaths: [] }
}

// a chapter's shot encodes, with every picture of the given keys drawn
function toShotEncodes(shots: InspectionShot[], pictureKeys: InspectionPictureKey[]): VideoShotEncode[] {
	return toInspectionShotEncodes({
		shots,
		chapterPictures: toChapterPictures(pictureKeys),
		filePrefix: "/work/chapter-1",
	})
}

// a run's filter graph
function toFilterGraph(shotEncode: VideoShotEncode | undefined): string {
	if (!shotEncode) {
		throw new Error("the chapter has no such shot")
	}
	const shotArguments = toVideoShotArguments(shotEncode)
	return shotArguments[shotArguments.indexOf("-filter_complex") + 1] ?? ""
}

// an inspection chapter cuts where each part starts, and no caption break moves a cut
test("an inspection chapter's cuts are its parts' times, while a Scan chapter's cut still moves to a caption break", () => {
	// the finding chapter's three parts: where it sits, the problem, and the fix
	const shots = toInspectionChapterShots({
		visual: FINDING_VISUAL,
		partStartSeconds: [100, 108.3, 117.1],
		segment: SEGMENT,
	})
	expect(shots).toEqual([
		{ pictureKey: "motion", startFrame: 0, frameCount: toFrames(8.3) },
		{ pictureKey: "code", startFrame: toFrames(8.3), frameCount: toFrames(17.1) - toFrames(8.3) },
		{ pictureKey: "sketch", startFrame: toFrames(17.1), frameCount: STEAM_START_FRAME - toFrames(17.1) },
		{ pictureKey: "host", startFrame: STEAM_START_FRAME, frameCount: STEAM_FRAMES },
	])

	// a Scan chapter of the same length, with a caption break every second, cuts on its caption breaks
	const captionBreakFrames = Array.from({ length: 29 }, (_, i) => toFrames(i + 1) + 5)
	const scanShots = toVideoShots({ frameCount: SEGMENT.frameCount, captionBreakFrames, imageCount: 3, seed: "e:1" })
	expect(scanShots.slice(1).every((shot) => captionBreakFrames.includes(shot.startFrame))).toBe(true)
})

// a structure still: a finding chapter whose narration does not move shows its lit slice with no zoom
test("a still with zoomLimit 1 is static", () => {
	// a chapter whose narration neither flows nor repeats shows its lit diagram in its first part
	const visual = { ...FINDING_VISUAL, motion: "none" as const }
	const shots = toInspectionChapterShots({ visual, partStartSeconds: [100, 108, 116], segment: SEGMENT })
	expect(shots[0]?.pictureKey).toBe("diagram-0")

	// the still's zoom grows by a rate of 1 a second, so it holds
	const [firstShotEncode] = toShotEncodes(shots, ["diagram-0", "diagram-1", "code", "sketch"])
	expect(toFilterGraph(firstShotEncode)).toContain("zoompan=z='pow(1,(on+0)/24)'")
})

// the opening system map: the architecture chapter's groups one more at a time across its first part, in the graph's
// order, each crossfading from the one before, and the whole map after it
test("the architecture chapter's groups share its first part evenly and join by the crossfade", () => {
	// three groups, then a second part
	const visual: InspectionChapterVisual = {
		...FINDING_VISUAL,
		chapterKind: "architecture",
		inspectionFindingId: null,
		d2Texts: ["one group", "two groups", "three groups"],
		motion: "none",
	}
	const shots = toInspectionChapterShots({ visual, partStartSeconds: [100, 112], segment: SEGMENT })
	expect(shots).toEqual([
		{ pictureKey: "diagram-0", startFrame: 0, frameCount: toFrames(4) },
		{ pictureKey: "diagram-1", startFrame: toFrames(4), frameCount: toFrames(4) },
		{ pictureKey: "diagram-2", startFrame: toFrames(8), frameCount: toFrames(4) },
		{ pictureKey: "diagram-2", startFrame: toFrames(12), frameCount: STEAM_START_FRAME - toFrames(12) },
		{ pictureKey: "host", startFrame: STEAM_START_FRAME, frameCount: STEAM_FRAMES },
	])

	// each group crossfades from the one before it, and every diagram holds still
	const shotEncodes = toShotEncodes(shots, ["diagram-0", "diagram-1", "diagram-2"])
	const secondGroupGraph = toFilterGraph(shotEncodes[1])
	expect(shotEncodes[1]?.previousShot?.stillPath).toBe("/work/chapter-1-diagram-0.png")
	expect(secondGroupGraph).toContain("fade=t=out:st=0:d=")
	expect(secondGroupGraph).toContain(":alpha=1[tail]")
	expect(secondGroupGraph).toContain("zoompan=z='pow(1,")

	// the chapter's title fades in once and stays across every diagram
	const lowerThirds = shotEncodes.slice(0, 4).map((shotEncode) => shotEncode.lowerThird)
	expect(lowerThirds.map((lowerThird) => lowerThird?.shotStartSeconds)).toEqual([0, 4, 8, 12])
	expect(lowerThirds.every((lowerThird) => lowerThird?.isShownThroughout)).toBe(true)
})

// a request flow: the first part loops the lit diagram's clip, in which a dot moves along the lit edges
test("a flow chapter's first part loops its motion clip", () => {
	const shots = toInspectionChapterShots({
		visual: FINDING_VISUAL,
		partStartSeconds: [100, 110, 120],
		segment: SEGMENT,
	})
	const [motionShotEncode] = toShotEncodes(shots, ["diagram-0", "diagram-1", "motion", "code", "sketch"])
	const motionArguments = toVideoShotArguments(motionShotEncode as VideoShotEncode).join(" ")
	expect(motionArguments).toContain("-stream_loop -1 -f matroska -i /work/chapter-1-motion.mkv")
	expect(toFilterGraph(motionShotEncode)).toContain("trim=start_frame=0:end_frame=240")
})

// the fix: the 10 frame crossfade from the code still to the sketch still, each under its own lower third
test("the fix crossfades from the code still to the sketch", () => {
	const shots = toInspectionChapterShots({
		visual: FINDING_VISUAL,
		partStartSeconds: [100, 110, 120],
		segment: SEGMENT,
	})
	const shotEncodes = toShotEncodes(shots, ["diagram-0", "diagram-1", "motion", "code", "sketch"])

	// the sketch's shot fades the code still out over its first frames
	const sketchShotEncode = shotEncodes[2]
	expect(sketchShotEncode?.stillPath).toBe("/work/chapter-1-sketch.png")
	expect(sketchShotEncode?.previousShot?.stillPath).toBe("/work/chapter-1-code.png")
	expect(toFilterGraph(sketchShotEncode)).toContain("fade=t=out:st=0:d=0.4166666666666667:alpha=1[tail]")

	// the sketch's own lower third fades in at its first frame
	expect(sketchShotEncode?.lowerThird).toEqual({
		lowerThirdPath: "/work/chapter-1-sketch-title.png",
		shotStartSeconds: 0,
		isShownThroughout: true,
	})
})

// the fix with no sketch: the lit slice, then the crossfade to the plain map, sharing the fix's part
test("a fix with no sketch crossfades from the lit slice to the plain map", () => {
	// the fix's part split in two
	const visual = { ...FINDING_VISUAL, fixSketch: null }
	const shots = toInspectionChapterShots({ visual, partStartSeconds: [100, 110, 117], segment: SEGMENT })
	expect(shots.slice(2, 4)).toEqual([
		{ pictureKey: "diagram-0", startFrame: toFrames(17), frameCount: toFrames(5) },
		{ pictureKey: "diagram-1", startFrame: toFrames(22), frameCount: toFrames(5) },
	])

	// the plain map fades in over the lit slice
	const shotEncodes = toShotEncodes(shots, ["diagram-0", "diagram-1", "motion", "code"])
	expect(shotEncodes[3]?.previousShot?.stillPath).toBe("/work/chapter-1-diagram-0.png")
	expect(toFilterGraph(shotEncodes[3])).toContain("fade=t=out:st=0:d=")
})

// the steam: every chapter's last 3 seconds loop the host illustration's steam, with no lower third, out to espresso
test("each chapter ends on the host illustration with its steam", () => {
	const shots = toInspectionChapterShots({
		visual: FINDING_VISUAL,
		partStartSeconds: [100, 110, 120],
		segment: SEGMENT,
	})
	const steamShotEncode = toShotEncodes(shots, ["diagram-0", "motion", "code", "sketch"]).at(-1)
	expect(steamShotEncode).toMatchObject({
		stillPath: "/work/chapter-1-host.png",
		reviewedAnimationPath: "/work/host-steam.mkv",
		frameCount: STEAM_FRAMES,
		lowerThird: null,
		isSegmentEnd: true,
	})
	expect(toVideoShotArguments(steamShotEncode as VideoShotEncode).join(" ")).toContain("-i /work/host-steam.mkv")
})

// a picture that failed to draw shows as the host illustration with its steam, and a chapter with no visual shows it
// throughout
test("a still that was not drawn, or a chapter with no visual, shows the host illustration", () => {
	// the code still failed to draw
	const shots = toInspectionChapterShots({
		visual: FINDING_VISUAL,
		partStartSeconds: [100, 110, 120],
		segment: SEGMENT,
	})
	const codeShotEncode = toShotEncodes(shots, ["diagram-0", "motion", "sketch"])[1]
	expect(codeShotEncode).toMatchObject({
		stillPath: "/work/chapter-1-host.png",
		reviewedAnimationPath: "/work/host-steam.mkv",
		lowerThird: null,
	})

	// a chapter missing from the stored visuals
	const hostShots = toInspectionChapterShots({ visual: undefined, partStartSeconds: [100], segment: SEGMENT })
	expect(hostShots.map((shot) => shot.pictureKey)).toEqual(["host", "host"])
})

// parts' times that run backward or past the steam are held in order before it, and a part with no frames is left out
test("parts out of order are held before the steam, and an empty part is left out", () => {
	const shots = toInspectionChapterShots({ visual: FINDING_VISUAL, partStartSeconds: [100, 95, 200], segment: SEGMENT })
	expect(shots).toEqual([
		{ pictureKey: "code", startFrame: 0, frameCount: STEAM_START_FRAME },
		{ pictureKey: "host", startFrame: STEAM_START_FRAME, frameCount: STEAM_FRAMES },
	])
})

// Page turns stay inside the existing narration, even when the shot has an odd number of frames.
test("code and sketch pages preserve the chapter's cuts and total frames", () => {
	const { pictures } = toChapterPictures(["code", "code-1", "sketch", "sketch-1"])
	const shots = toInspectionChapterShots({
		visual: FINDING_VISUAL,
		partStartSeconds: [100, 110, 117 + 1 / VIDEO_FRAMES_PER_SECOND],
		segment: SEGMENT,
		pictures,
	})
	expect(shots.map((shot) => shot.pictureKey)).toEqual(["motion", "code", "code-1", "sketch", "sketch-1", "host"])
	expect(shots[1]?.startFrame).toBe(toFrames(10))
	expect(shots[3]?.startFrame).toBe(toFrames(17) + 1)
	expect(shots[5]?.startFrame).toBe(STEAM_START_FRAME)
	expect(shots.reduce((sum, shot) => sum + shot.frameCount, 0)).toBe(SEGMENT.frameCount)
})
