import { expect, test } from "bun:test"
import type { GeneratePodcastEpisodeSegmentOptions } from "./generatePodcastEpisodeScript"
import { checkSegmentDurations, toChapterRejection, toRemainingChapter } from "./podcastEpisodeChapterChecks"
import { toShortenedEpisodeSummary, writeCheckedPodcastEpisodeSegment } from "./podcastEpisodeChapterRepair"
import { type PodcastEpisodeSegment, RejectedScriptError, toPodcastEpisodeScript } from "./podcastEpisodeScript"
import { outline } from "./podcastEpisodeScriptFixtures"

const passage = "Some farmers shone a light on the fruit before picking it at sunrise."
const finding = {
	findingId: "finding-1",
	title: "Orchard news",
	sourceHost: "fruit.example",
	content: passage,
	snippet: "",
	relevanceExplanation: "",
}
const segmentRequest: GeneratePodcastEpisodeSegmentOptions = {
	topicName: "Orchards",
	topicPrompt: "Harvests",
	maxMinutes: 6,
	outline,
	segmentIndex: 0,
	podcastEpisodeFindings: [finding, { ...finding, findingId: "finding-2", content: "The pears are ripe." }],
}
const host = { speaker: "host" as const, text: "The apples are ready." }
const copiedChapter = { findingId: "finding-1", title: "Apple light", turns: [{ ...host, text: passage }] }
const otherChapter = {
	findingId: "finding-2",
	title: "Ripe pears",
	turns: [{ ...host, text: "The pears are ready, too." }],
}
const segment: PodcastEpisodeSegment = {
	coldOpen: [host],
	transition: [],
	chapters: [copiedChapter, otherChapter],
	signOff: [host],
	goodbye: [host],
}

test("only the copied chapter goes back to the writer with its matching passage", async () => {
	const draftRequests: GeneratePodcastEpisodeSegmentOptions[] = []
	const rewrittenChapter = { ...copiedChapter, turns: [host] }
	const checkedSegment = await writeCheckedPodcastEpisodeSegment(segmentRequest, async (draftRequest) => {
		draftRequests.push(draftRequest)
		return draftRequest.isChapterRewrite ? { transition: [], chapters: [rewrittenChapter] } : segment
	})
	// check the three normal drafts followed by one single-Finding request
	expect(draftRequests).toHaveLength(4)
	expect(draftRequests[3]?.podcastEpisodeFindings).toEqual([finding])
	expect(draftRequests[3]?.outline.segments[0]?.chapters).toHaveLength(1)
	expect(draftRequests[3]?.copiedPassage).toBe("some farmers shone a light on the fruit before picking it at")
	expect(draftRequests[2]?.rejectionReason).not.toContain(passage)
	expect(checkedSegment.chapters).toEqual([rewrittenChapter, otherChapter])
	expect(checkedSegment.coldOpen).toEqual(segment.coldOpen)
})

test("a failed rewrite removes just the copied sentence and keeps the surrounding exchange", async () => {
	const partlyCopiedChapter = {
		...copiedChapter,
		turns: [
			{ ...host, text: `Before dawn. ${passage} The light helped.` },
			{ speaker: "cohost" as const, text: "I see." },
		],
	}
	const draft = { ...segment, chapters: [partlyCopiedChapter, otherChapter] }
	const checkedSegment = await writeCheckedPodcastEpisodeSegment(segmentRequest, async (draftRequest) =>
		draftRequest.isChapterRewrite ? { transition: [], chapters: [copiedChapter] } : draft,
	)
	expect(checkedSegment.chapters[0]?.turns.map((turn) => turn.text)).toEqual([
		"Before dawn. The light helped.",
		"I see.",
	])
	expect(checkedSegment.chapters[1]).toEqual(otherChapter)
	expect(checkedSegment.leftOutChapterCount).toBeUndefined()
})

test("a wrong Finding or invalid rewrite cannot replace a copied chapter", async () => {
	for (const invalidReply of ["other Finding", "invalid schema"]) {
		const checkedSegment = await writeCheckedPodcastEpisodeSegment(segmentRequest, async (draftRequest) => {
			if (!draftRequest.isChapterRewrite) {
				return segment
			}
			// reject both malformed replies and valid replies about a different Finding
			if (invalidReply === "invalid schema") {
				throw new RejectedScriptError("invalid")
			}
			return { transition: [], chapters: [otherChapter] }
		})
		// keep the final summary about the only audible chapter
		expect(checkedSegment.leftOutChapterCount).toBe(1)
		const episodeSummary = toShortenedEpisodeSummary(toPodcastEpisodeScript([checkedSegment]))
		expect(episodeSummary).toEqual({ title: "Ripe pears", description: "Carl and Vienna talk about Ripe pears." })
	}
})

test("a copy across speakers removes just their affected sentences", () => {
	const turns = [
		{ ...host, text: "A new harvest. Some farmers shone a light on" },
		{ speaker: "cohost" as const, text: "the fruit before picking it at sunrise. We saw pears." },
	]
	const chapter = toRemainingChapter({ ...copiedChapter, turns }, finding)
	expect(chapter?.turns.map((turn) => turn.text)).toEqual(["A new harvest.", "We saw pears."])
})

test("removing a sentence cannot join two fragments into a new copy", () => {
	const text = `Some farmers shone a light. ${passage} On the fruit before picking it at sunrise. Listen for the bell.`
	const remainingChapter = toRemainingChapter({ ...copiedChapter, turns: [{ ...host, text }] }, finding)
	// check the new sentence boundary after the first deletion
	if (!remainingChapter) {
		throw Error("Lost clean sentence")
	}
	expect(remainingChapter.turns[0]?.text).toBe("Listen for the bell.")
	expect(toChapterRejection(remainingChapter, finding)).toBeUndefined()
})

test("keep an earlier clean sentence even if every draft copies", async () => {
	let attempt = 0
	const checkedSegment = await writeCheckedPodcastEpisodeSegment(segmentRequest, async (draftRequest) => {
		attempt++
		if (draftRequest.isChapterRewrite) {
			return { transition: [], chapters: [copiedChapter] }
		}
		// include independent speech only in the first rejected draft
		const firstChapter = attempt === 1 ? { ...copiedChapter, turns: [host, ...copiedChapter.turns] } : copiedChapter
		return { ...segment, chapters: [firstChapter, otherChapter] }
	})
	expect(attempt).toBe(4)
	expect(checkedSegment.chapters).toEqual([{ ...copiedChapter, turns: [host] }, otherChapter])
})

test("prefer the final exchange when earlier drafts and the rewrite also copy", async () => {
	let draftCount = 0
	const checkedSegment = await writeCheckedPodcastEpisodeSegment(segmentRequest, async (draftRequest) => {
		draftCount++
		// distinguish the final segment from the earlier drafts and the single rewrite
		const speech = draftCount === 3 ? host : { ...host, text: "The other version." }
		const partlyCopiedChapter = { ...copiedChapter, turns: [speech, ...copiedChapter.turns] }
		return {
			...segment,
			chapters: draftRequest.isChapterRewrite ? [partlyCopiedChapter] : [partlyCopiedChapter, otherChapter],
		}
	})
	expect(checkedSegment.chapters).toEqual([{ ...copiedChapter, turns: [host] }, otherChapter])
})

test("a failed privacy check still stops recording", async () => {
	await expect(
		writeCheckedPodcastEpisodeSegment(segmentRequest, async (draftRequest) => {
			if (draftRequest.isChapterRewrite) {
				throw Error("permission revoked")
			}
			return segment
		}),
	).rejects.toThrow("permission revoked")
})

test.each([true, false])("the shared deadline limits new and in-flight rewrites • expired %s", async (hasExpired) => {
	const deadlineController = new AbortController()
	if (hasExpired) {
		deadlineController.abort()
	}
	let rewriteCount = 0
	// keep a clean sentence in the affected chapter
	const partlyCopiedChapter = { ...copiedChapter, turns: [{ ...host, text: `${host.text} ${passage}` }] }
	const checkedSegment = await writeCheckedPodcastEpisodeSegment(
		{ ...segmentRequest, rewriteSignal: deadlineController.signal },
		async (draftRequest) => {
			if (!draftRequest.isChapterRewrite) {
				return { ...segment, chapters: [partlyCopiedChapter, otherChapter] }
			}
			rewriteCount++
			deadlineController.abort()
			throw deadlineController.signal.reason
		},
	)
	// keep both stories without starting another rewrite
	expect(rewriteCount).toBe(hasExpired ? 0 : 1)
	expect(checkedSegment.chapters).toEqual([{ ...copiedChapter, turns: [host] }, otherChapter])
})

test("a spoken duration needs the same number and unit in this Finding", () => {
	const turns = [{ ...host, text: "Pick the apples twenty-four minutes before packing. The baskets are ready." }]
	const chapter = { ...copiedChapter, turns }
	const otherUnit = { ...finding, content: "Pack the fruit within 24 hours." }
	expect(toChapterRejection(chapter, otherUnit)).toContain("twenty-four minutes")
	expect(toRemainingChapter(chapter, otherUnit)?.turns[0]?.text).toBe("The baskets are ready.")
	// Accept a change in spelling alone.
	expect(toChapterRejection(chapter, { ...finding, content: "Start picking 24 min before packing." })).toBeUndefined()
	expect(toChapterRejection({ ...chapter, turns: [{ ...host, text: "It took one afternoon." }] }, finding)).toContain(
		"one afternoon",
	)
})

test("a made-up duration goes through chapter repair without losing either story", async () => {
	const invented = { ...copiedChapter, turns: [{ ...host, text: "Wait 40 minutes." }, host] }
	const draft = { ...segment, chapters: [invented, otherChapter] }
	// Check the fallback when even the single chapter rewrite repeats the invented time.
	const checkedSegment = await writeCheckedPodcastEpisodeSegment(segmentRequest, async (request) => {
		if (!request.isChapterRewrite) {
			return draft
		}
		expect(request.rejectionReason).toContain("40 minutes")
		return { ...draft, chapters: [invented] }
	})
	// Keep every supported sentence and the other chapter.
	expect(checkedSegment.chapters).toEqual([{ ...invented, turns: [host] }, otherChapter])
})

test("a claim about age in the opening needs evidence even when no chapter repeats it", () => {
	const draft = {
		...segment,
		coldOpen: [{ ...host, text: "The apples are ready. Look at the hundred-year-old apple tree." }],
	}
	expect(checkSegmentDurations(draft, [finding], false).rejection).toContain("hundred-year")
	expect(checkSegmentDurations(draft, [finding], true).segment.coldOpen).toEqual([host])
	// Keep a supported age inside an opening or a closing line.
	const record = { ...finding, content: "The tree is a hundred years old." }
	expect(checkSegmentDurations(draft, [record], false).rejection).toBeUndefined()
})
