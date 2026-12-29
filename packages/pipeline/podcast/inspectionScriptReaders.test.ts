import { describe, expect, test } from "bun:test"
import type { PodcastEpisodeTurn } from "@carlnotes/contracts/payloads"
import type { PodcastEpisodeScript } from "@carlnotes/contracts/podcast"
import type { DbTransaction } from "@carlnotes/db"
import { toVideoCaptionChapters } from "../topicVideo/topicVideoInputs"
import { toPodcastEpisodeChapterRows } from "./podcastEpisodeChapterRows"
import { toRecordedPodcastEpisodeScript, toTimedPartsScript } from "./podcastEpisodeRecording"
import { toChapterClips, toChapterTurns, toScriptMinutes } from "./podcastEpisodeScript"

// a turn of the host's with the given text
const hostTurn = (text: string): PodcastEpisodeTurn => ({ speaker: "host", text })

// an inspection podcast episode's script: two finding chapters of three parts each, in one segment with no transition
const inspectionScript: PodcastEpisodeScript = {
	coldOpen: [hostTurn("Cold open.")],
	segments: [
		{
			transition: [],
			chapters: [
				{
					findingId: null,
					chapterKind: "finding",
					inspectionFindingId: "inspection-finding-1",
					title: "The order list",
					turns: [hostTurn("Where."), hostTurn("Problem one."), hostTurn("Problem two."), hostTurn("The fix.")],
					parts: [{ turnCount: 1 }, { turnCount: 2 }, { turnCount: 1 }],
				},
				{
					findingId: null,
					chapterKind: "finding",
					inspectionFindingId: "inspection-finding-2",
					title: "The search sort",
					turns: [hostTurn("Search."), hostTurn("It sorts."), hostTurn("Sort in the query.")],
					parts: [{ turnCount: 1 }, { turnCount: 1 }, { turnCount: 1 }],
				},
			],
		},
	],
	signOff: [hostTurn("Sign-off."), hostTurn("Goodbye.")],
}

// the turns of each of a chapter's clips, with its part
const toClipTexts = (chapterIndex: number): [number, string[]][] =>
	toChapterClips(inspectionScript, chapterIndex).map(({ partIndex, turns }) => [
		partIndex,
		turns.map((turn) => turn.text),
	])

describe("an inspection script through the script readers", () => {
	test("the cold open records with the first chapter and the sign-off with the last chapter", () => {
		const chapterTurns = toChapterTurns(inspectionScript).map((turns) => turns.map((turn) => turn.text))
		expect(chapterTurns).toEqual([
			["Cold open.", "Where.", "Problem one.", "Problem two.", "The fix."],
			["Search.", "It sorts.", "Sort in the query.", "Sign-off.", "Goodbye."],
		])
	})

	test("each part of a finding chapter is its own clip, with the cold open first and the sign-off last", () => {
		expect(toClipTexts(0)).toEqual([
			[0, ["Cold open.", "Where."]],
			[1, ["Problem one.", "Problem two."]],
			[2, ["The fix."]],
		])
		expect(toClipTexts(1)).toEqual([
			[0, ["Search."]],
			[1, ["It sorts."]],
			[2, ["Sort in the query.", "Sign-off.", "Goodbye."]],
		])
	})

	test("a part past 8 minutes is split into more clips", () => {
		// two turns of 700 words each run past 8 minutes together at 150 words a minute, in the one part of the
		// architecture chapter of an Inspection with no finding to narrate
		const longTurn = hostTurn(Array.from({ length: 700 }, () => "word").join(" "))
		const longScript: PodcastEpisodeScript = {
			coldOpen: [],
			segments: [
				{
					transition: [],
					chapters: [
						{
							findingId: null,
							chapterKind: "architecture",
							title: "Long",
							turns: [longTurn, longTurn],
							parts: [{ turnCount: 2 }],
						},
					],
				},
			],
			signOff: [],
		}
		expect(toChapterClips(longScript, 0).map((clip) => clip.partIndex)).toEqual([0, 0])
	})

	test("a recorded script without its last chapter keeps the first chapter and the cold open, and no sign-off", () => {
		const recordedScript = toRecordedPodcastEpisodeScript(inspectionScript, [0])
		const recordedChapters = recordedScript.segments.flatMap((segment) => segment.chapters)
		expect(recordedChapters.map((chapter) => chapter.inspectionFindingId)).toEqual(["inspection-finding-1"])
		expect(recordedScript.coldOpen).toHaveLength(1)
		expect(recordedScript.signOff).toEqual([])
	})

	test("the script's minutes count every turn", () => {
		expect(toScriptMinutes(inspectionScript)).toBeGreaterThan(0)
	})

	test("the parts take their times in the chapters' order", () => {
		const partTimes = [
			[
				{ startSeconds: 6, endSeconds: 30 },
				{ startSeconds: 30, endSeconds: 45 },
				{ startSeconds: 45, endSeconds: 60 },
			],
			[
				{ startSeconds: 61.5, endSeconds: 100 },
				{ startSeconds: 100, endSeconds: 180 },
				{ startSeconds: 180, endSeconds: 240 },
			],
		]
		const timedChapters = toTimedPartsScript(inspectionScript, partTimes).segments.flatMap(
			(segment) => segment.chapters,
		)
		expect(timedChapters[1]?.parts).toEqual([
			{ turnCount: 1, startSeconds: 61.5, endSeconds: 100 },
			{ turnCount: 1, startSeconds: 100, endSeconds: 180 },
			{ turnCount: 1, startSeconds: 180, endSeconds: 240 },
		])
		expect(toTimedPartsScript(inspectionScript, undefined)).toBe(inspectionScript)
	})

	test("the film's captions read each chapter's turns by position", () => {
		const captionChapters = toVideoCaptionChapters(inspectionScript, [
			{
				position: 1,
				title: "The search sort",
				sourceUrl: "",
				startSeconds: 61.5,
				endSeconds: 241.5,
				resourceId: "",
				isUnsafe: false,
			},
		])
		expect(captionChapters[0]?.turns.map((turn) => turn.text)).toEqual([
			"Search.",
			"It sorts.",
			"Sort in the query.",
			"Sign-off.",
			"Goodbye.",
		])
	})
})

test("an inspection chapter's row names its Inspection Finding and its GitHub url and no Finding or Resource", async () => {
	// the chapter rows of the two chapters, with no planned Finding, so no Finding is locked
	const chapterTime = { startSeconds: 6, endSeconds: 60 }
	const findingUrls = {
		"inspection-finding-1": "https://github.com/acme/shop/blob/abc123/src/orders.ts#L120-L134",
		"inspection-finding-2": "https://github.com/acme/shop/blob/abc123/src/search.ts#L8-L20",
	}
	const chapterRows = await toPodcastEpisodeChapterRows({
		transaction: {} as DbTransaction,
		podcastEpisodeId: "podcast-episode-1",
		podcastEpisodeScript: inspectionScript,
		plannedFindings: [],
		encodedPodcastEpisode: {
			audioKey: "audio",
			audioByteSize: 1,
			durationSeconds: 300,
			chapterTimes: [chapterTime, chapterTime],
		},
		inspectionChapterSources: { findingUrls },
	})
	expect(
		chapterRows.map(({ inspectionFindingId, sourceUrl, resourceId, findingId }) => ({
			inspectionFindingId,
			sourceUrl,
			resourceId,
			findingId,
		})),
	).toEqual(
		Object.entries(findingUrls).map(([inspectionFindingId, sourceUrl]) => ({
			inspectionFindingId,
			sourceUrl,
			resourceId: undefined,
			findingId: undefined,
		})),
	)
})
