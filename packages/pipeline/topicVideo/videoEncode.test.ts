// the film's ffmpeg arguments: a shot's move, crossfade, lower third, and fades, and the film's mux and rebuild
import { expect, test } from "bun:test"
import {
	toFilmMuxArguments,
	toFilmRemuxArguments,
	toVideoShotArguments,
	type VideoShotEncode,
	type VideoShotPicture,
} from "./videoEncode"

// a six-second shot of an image that holds a zoom to 2, which another shot follows
const SHOT_PICTURE: VideoShotPicture = {
	stillPath: "/work/chapter-0-still-1.png",
	zoomLimit: 2,
	move: "zoom-in",
	frameCount: 134,
	screenFrameCount: 144,
}

// the shot before it, of a smaller image that pans
const PREVIOUS_SHOT_PICTURE: VideoShotPicture = {
	stillPath: "/work/chapter-0-still-0.png",
	zoomLimit: 1.25,
	move: "pan-left",
	frameCount: 120,
	screenFrameCount: 130,
}

// a shot in the middle of its segment, past the lower third
const MIDDLE_SHOT: VideoShotEncode = {
	...SHOT_PICTURE,
	previousShot: PREVIOUS_SHOT_PICTURE,
	lowerThird: null,
	isSegmentStart: false,
	isSegmentEnd: false,
	shotPath: "/work/chapter-0-shot-3.mp4",
}

// a run's filter graph
function toFilterGraph(ffmpegArguments: string[]): string {
	return ffmpegArguments[ffmpegArguments.indexOf("-filter_complex") + 1] ?? ""
}

// a shot stops at its own frames, keeps a keyframe every two seconds, and writes video only
test("a shot encodes its exact frames with fixed keyframes and no audio", () => {
	const shotArguments = toVideoShotArguments(MIDDLE_SHOT)
	expect(shotArguments.join(" ")).toContain("-frames:v 134")
	expect(shotArguments.join(" ")).toContain("-g 48 -keyint_min 48 -sc_threshold 0")
	expect(shotArguments.join(" ")).toContain("-crf 28")
	expect(shotArguments.slice(-2)).toEqual(["-an", "/work/chapter-0-shot-3.mp4"])
})

// a zoom grows by the same share each second, and a zoom out runs the same zoom backward over the frames on screen
test("a zoom in grows 8 percent a second, and a zoom out ends on the full image", () => {
	const zoomInGraph = toFilterGraph(toVideoShotArguments(MIDDLE_SHOT))
	const zoomOutGraph = toFilterGraph(toVideoShotArguments({ ...MIDDLE_SHOT, move: "zoom-out" }))
	expect(zoomInGraph).toContain("[0:v]zoompan=z='pow(1.08,(on+0)/24)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=134:")
	expect(zoomOutGraph).toContain("[0:v]zoompan=z='pow(1.08,(144-(on+0))/24)':")
})

// an image that holds less zoom moves slower, so it ends on its limit as it leaves the screen
test("a small image zooms slower, to its limit", () => {
	const slowGraph = toFilterGraph(toVideoShotArguments({ ...MIDDLE_SHOT, zoomLimit: 1.25 }))
	const [, zoomRate] = slowGraph.match(/z='pow\(([\d.]+),\(on\+0\)\/24\)'/) ?? []
	expect(Number(zoomRate)).toBeLessThan(1.08)
	expect(Number(zoomRate) ** 6).toBeCloseTo(1.25, 4)
})

// a pan holds its zoom and crosses the room that its zoom leaves, from the right to the left or the other way
test("a pan holds its zoom and travels across the image", () => {
	const panLeftGraph = toFilterGraph(toVideoShotArguments({ ...MIDDLE_SHOT, move: "pan-left" }))
	const panRightGraph = toFilterGraph(toVideoShotArguments({ ...MIDDLE_SHOT, move: "pan-right" }))
	expect(panLeftGraph).toContain("zoompan=z='1.48':x='(iw-iw/zoom)*(1-(on+0)/144)':y='ih/2-(ih/zoom/2)':d=134:")
	expect(panRightGraph).toContain("zoompan=z='1.48':x='(iw-iw/zoom)*(on+0)/144':y='ih/2-(ih/zoom/2)':d=134:")
})

// the still before a shot keeps its own move from where its run stopped, for ten frames, and fades out over them
test("a shot crossfades from the still before it, which keeps moving", () => {
	const shotArguments = toVideoShotArguments(MIDDLE_SHOT)
	const filterGraph = toFilterGraph(shotArguments)
	expect(shotArguments.filter((_, i) => shotArguments[i - 1] === "-i")).toEqual([
		SHOT_PICTURE.stillPath,
		PREVIOUS_SHOT_PICTURE.stillPath,
	])

	// the pan goes on from frame 120 of its 130, and the tail fades out over the shot
	expect(filterGraph).toContain("[1:v]zoompan=z='1.25':x='(iw-iw/zoom)*(1-(on+120)/130)':y='ih/2-(ih/zoom/2)':d=10:")
	expect(filterGraph).toMatch(/format=yuva420p,fade=t=out:st=0:d=0\.41\d+:alpha=1\[tail\]/)
	expect(filterGraph).toContain("[shot][tail]overlay=0:0:eof_action=pass[crossfaded]")
	expect(filterGraph).toContain("[crossfaded]format=yuv420p[segment]")
})

// a segment's first shot has no still before it, and fades in from espresso
test("a segment's first shot has no crossfade and fades in from espresso", () => {
	const firstShot = { ...MIDDLE_SHOT, previousShot: null, isSegmentStart: true }
	const shotArguments = toVideoShotArguments(firstShot)
	const filterGraph = toFilterGraph(shotArguments)
	expect(shotArguments.filter((argument) => argument === "-i")).toHaveLength(1)
	expect(filterGraph).not.toContain("[tail]")
	expect(filterGraph).toContain("[shot]fade=t=in:st=0:d=0.3:color=0x0f0c09,format=yuv420p[segment]")
})

// a segment's last shot fades out to espresso over its last 0.3 seconds, and a shot in the middle fades neither way
test("only a segment's ends fade through espresso", () => {
	const lastShotGraph = toFilterGraph(toVideoShotArguments({ ...MIDDLE_SHOT, isSegmentEnd: true }))
	const middleShotGraph = toFilterGraph(toVideoShotArguments(MIDDLE_SHOT))
	expect(lastShotGraph).toMatch(/fade=t=out:st=5\.28\d*:d=0\.3:color=0x0f0c09,format=yuv420p\[segment\]/)
	expect(middleShotGraph).not.toContain("color=0x0f0c09")
})

// a one-shot segment shorter than both fades splits its length between them
test("a short segment fades for half its length each way", () => {
	const shortShot = { ...MIDDLE_SHOT, previousShot: null, frameCount: 12, isSegmentStart: true, isSegmentEnd: true }
	const shortGraph = toFilterGraph(toVideoShotArguments(shortShot))
	expect(shortGraph).toContain("fade=t=in:st=0:d=0.25:color=0x0f0c09,fade=t=out:st=0.25:d=0.25:color=0x0f0c09")
})

// the lower third's fades are timed from the segment's start, whichever shot they fall in
test("the lower third keeps its segment's fades in a shot that starts later", () => {
	const lowerThird = {
		lowerThirdPath: "/work/chapter-0-lower-third.png",
		shotStartSeconds: 5.5,
		isShownThroughout: false,
	}
	const shotArguments = toVideoShotArguments({ ...MIDDLE_SHOT, lowerThird })
	const filterGraph = toFilterGraph(shotArguments)

	// the lower third loops as the third input, after the two stills, for the 2.5 seconds until its fade out ends
	expect(shotArguments.join(" ")).toContain("-framerate 24 -loop 1 -t 2.5 -i /work/chapter-0-lower-third.png")
	expect(filterGraph).toContain(
		"[2:v]format=rgba,setpts=PTS+5.5/TB,fade=t=in:st=0.6:d=0.4:alpha=1,fade=t=out:st=7.6:d=0.4:alpha=1,setpts=PTS-5.5/TB[lowerThird]",
	)
	expect(filterGraph).toContain("[crossfaded][lowerThird]overlay=0:0:eof_action=pass[titled]")
	expect(filterGraph).toContain("[titled]format=yuv420p[segment]")
})

// with no thread count, ffmpeg takes a thread for each core of the node, and a render's memory grows with the node
test("every part of a shot's run takes two threads: each input, the filter graph, and the encoder", () => {
	const lowerThird = { lowerThirdPath: "/work/lower-third.png", shotStartSeconds: 0, isShownThroughout: false }
	const shotArguments = toVideoShotArguments({ ...MIDDLE_SHOT, lowerThird })

	// the filter graph's count comes first, each of the three inputs has a count of its own ahead of its file, and the
	// encoder's follows the H.264 settings
	expect(shotArguments.slice(0, 3)).toEqual(["-y", "-filter_complex_threads", "2"])
	const inputCount = shotArguments.filter((argument) => argument === "-i").length
	const threadCounts = shotArguments.filter((_, i) => shotArguments[i - 1] === "-threads")
	expect(inputCount).toBe(3)
	expect(threadCounts).toEqual(["2", "2", "2", "2"])
	expect(shotArguments.slice(-4)).toEqual(["-threads", "2", "-an", "/work/chapter-0-shot-3.mp4"])
})

// a shot the lower third never reaches has no lower third input
test("a shot past the lower third draws none", () => {
	const shotArguments = toVideoShotArguments(MIDDLE_SHOT)
	expect(shotArguments).not.toContain("-loop")
	expect(toFilterGraph(shotArguments)).not.toContain("[lowerThird]")
})

// the intro's and the sign-off's lower third fades in on the part's first shot and never fades out
test("a lower third shown throughout fades in and stays", () => {
	const lowerThird = { lowerThirdPath: "/work/intro-lower-third.png", shotStartSeconds: 0, isShownThroughout: true }
	const shotArguments = toVideoShotArguments({ ...MIDDLE_SHOT, lowerThird })
	const filterGraph = toFilterGraph(shotArguments)
	expect(shotArguments).not.toContain("-t")
	expect(filterGraph).toContain(
		"[2:v]format=rgba,setpts=PTS+0/TB,fade=t=in:st=0.6:d=0.4:alpha=1,setpts=PTS-0/TB[lowerThird]",
	)
	expect(filterGraph).not.toContain("alpha=1,fade=t=out")
})

// the film copies the video, encodes the MP3 as AAC, and muxes the captions as mov_text
test("the film mux copies the parts and adds AAC audio and mov_text captions", () => {
	const muxArguments = toFilmMuxArguments({
		listPath: "/work/parts.txt",
		audioPath: "/work/audio.mp3",
		captionsPath: "/work/captions.vtt",
		filmPath: "/work/film.mp4",
	}).join(" ")
	expect(muxArguments).toContain("-map 0:v -map 1:a -map 2:s -c:v copy")
	expect(muxArguments).toContain("-c:a aac -b:a 96k -ac 1 -ar 44100")
	expect(muxArguments).toContain("-c:s mov_text")
	expect(muxArguments).toContain("-movflags +faststart")
})

// a rebuild copies every stream, taking the audio and captions from the film that plays now
test("the rebuild copies the audio and captions from the current film", () => {
	const remuxArguments = toFilmRemuxArguments({
		listPath: "/work/parts.txt",
		currentFilmPath: "/work/current.mp4",
		filmPath: "/work/film.mp4",
	}).join(" ")
	expect(remuxArguments).toContain("-map 0:v -map 1:a -map 1:s -c copy")
})

// a Scan's film has no chapter markers, so its mux and its rebuild keep the arguments they had before markers existed
test("a Scan's film mux and rebuild take no chapter markers", () => {
	// the mux reads the parts, the audio, and the captions alone
	const muxArguments = toFilmMuxArguments({
		listPath: "/work/parts.txt",
		audioPath: "/work/audio.mp3",
		captionsPath: "/work/captions.vtt",
		filmPath: "/work/film.mp4",
	})
	expect(muxArguments).toEqual([
		...["-y", "-f", "concat", "-safe", "0", "-i", "/work/parts.txt", "-i", "/work/audio.mp3"],
		...["-i", "/work/captions.vtt", "-map", "0:v", "-map", "1:a", "-map", "2:s", "-c:v", "copy"],
		...["-c:a", "aac", "-b:a", "96k", "-ac", "1", "-ar", "44100", "-c:s", "mov_text"],
		...["-metadata:s:s:0", "language=eng", "-movflags", "+faststart", "/work/film.mp4"],
	])

	// the rebuild reads the parts and the film that plays now alone
	const remuxArguments = toFilmRemuxArguments({
		listPath: "/work/parts.txt",
		currentFilmPath: "/work/current.mp4",
		filmPath: "/work/film.mp4",
	})
	expect(remuxArguments).toEqual([
		...["-y", "-f", "concat", "-safe", "0", "-i", "/work/parts.txt", "-i", "/work/current.mp4"],
		...["-map", "0:v", "-map", "1:a", "-map", "1:s", "-c", "copy", "-movflags", "+faststart", "/work/film.mp4"],
	])
})

// an inspection's film takes its chapters from the FFMETADATA file, its fourth input in the mux and its third in the
// rebuild, before the maps that name the film's streams
test("an inspection's film mux and rebuild take the chapter markers from their FFMETADATA file", () => {
	// the mux reads the markers after the captions
	const muxArguments = toFilmMuxArguments({
		listPath: "/work/parts.txt",
		audioPath: "/work/audio.mp3",
		captionsPath: "/work/captions.vtt",
		filmPath: "/work/film.mp4",
		chapterMarkersPath: "/work/chapters.txt",
	}).join(" ")
	expect(muxArguments).toContain(
		"-i /work/captions.vtt -f ffmetadata -i /work/chapters.txt -map_chapters 3 -map 0:v -map 1:a -map 2:s",
	)

	// the rebuild reads them after the film that plays now
	const remuxArguments = toFilmRemuxArguments({
		listPath: "/work/parts.txt",
		currentFilmPath: "/work/current.mp4",
		filmPath: "/work/film.mp4",
		chapterMarkersPath: "/work/chapters.txt",
	}).join(" ")
	expect(remuxArguments).toContain(
		"-i /work/current.mp4 -f ffmetadata -i /work/chapters.txt -map_chapters 2 -map 0:v -map 1:a -map 1:s -c copy",
	)
})

test("animation uses the still's exact camera path and continues across the ten-frame dissolve", () => {
	// Compare the native filter expressions for all four camera moves on the same source artwork.
	for (const move of ["pan-left", "pan-right", "zoom-in", "zoom-out"] as const) {
		const baseline = { ...MIDDLE_SHOT, move }
		const original = toFilterGraph(toVideoShotArguments(baseline))
		const animated = toFilterGraph(
			toVideoShotArguments({
				...baseline,
				reviewedAnimationPath: "reviewed.webm",
				previousShot: { ...baseline, reviewedAnimationPath: "outgoing.webm" },
			}),
		)
		const camera = original.match(/zoompan=(.*?):d=\d+:/u)?.[1]
		expect(camera).toBeDefined()
		expect(animated).toContain(`zoompan=${camera}:d=1:`)
		expect(animated).toContain("trim=start_frame=134:end_frame=144")
		expect(animated).toContain("fade=t=out")
	}
})
