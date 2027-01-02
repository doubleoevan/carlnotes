import { expect, test } from "bun:test"
import type { GeneratePodcastEpisodeSegmentOptions } from "./generatePodcastEpisodeScript"
import { checkSegmentAmounts, toChapterRejection, toRemainingChapter } from "./podcastEpisodeChapterChecks"
import { toShortenedEpisodeSummary, writeCheckedPodcastEpisodeSegment } from "./podcastEpisodeChapterRepair"
import { type PodcastEpisodeSegment, RejectedScriptError, toPodcastEpisodeScript } from "./podcastEpisodeScript"
import { outline } from "./podcastEpisodeScriptFixtures"
import type { PodcastSegmentProgress } from "./podcastSegmentDraft"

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

test("retry the interrupted chapter without repeating drafts or a completed rewrite", async () => {
	let saved: PodcastSegmentProgress["draft"]
	const progress = (): PodcastSegmentProgress => ({
		draft: saved,
		save: async (draft) => {
			saved = structuredClone(draft)
		},
	})
	const requests: string[] = []
	// Return a copied first chapter and omit the second from all three drafts.
	const write = async (request: GeneratePodcastEpisodeSegmentOptions): Promise<PodcastEpisodeSegment> => {
		if (!request.isChapterRewrite) {
			requests.push("draft")
			return { ...segment, chapters: [copiedChapter] }
		}
		// Interrupt the second rewrite once.
		const id = request.podcastEpisodeFindings[0]!.findingId
		requests.push(id)
		if (requests.length === 5) {
			throw new Error("interrupted")
		}
		return { transition: [], chapters: [id === finding.findingId ? { ...copiedChapter, turns: [host] } : otherChapter] }
	}
	// Start each attempt from an independent copy of durable progress.
	const run = () => writeCheckedPodcastEpisodeSegment(segmentRequest, write, undefined, progress())
	await expect(run()).rejects.toThrow("interrupted")
	// The saved draft and first rewrite survive a new activity invocation.
	const repaired = await run()
	expect(repaired.chapters).toEqual([{ ...copiedChapter, turns: [host] }, otherChapter])
	expect(requests).toEqual(["draft", "draft", "draft", "finding-1", "finding-2", "finding-2"])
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

test("half units need support even in a casual aside", () => {
	// Check the amount against this chapter, including different ways to say the same thing.
	const supported = { ...finding, content: "The pickers spent half an hour at the orchard." }
	for (const duration of ["a half hour", "a half-hour", "half an hour", "half-hour"]) {
		const text = `It was a basket and ${duration}. The fruit is ripe.`
		const chapter = { ...copiedChapter, turns: [{ ...host, text }] }
		expect(toChapterRejection(chapter, finding)).toContain(duration)
		expect(toRemainingChapter(chapter, finding)?.turns[0]?.text).toBe("The fruit is ripe.")
		expect(toChapterRejection(chapter, supported)).toBeUndefined()
	}
	// Keep the fraction distinct from a whole unit.
	const wholeHour = { ...copiedChapter, turns: [{ ...host, text: "They picked for an hour." }] }
	expect(toChapterRejection(wholeHour, supported)).toContain("an hour")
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
	expect(checkSegmentAmounts(draft, [finding], false).rejection).toContain("hundred-year")
	expect(checkSegmentAmounts(draft, [finding], true).segment.coldOpen).toEqual([host])
	// Keep a supported age inside an opening or a closing line.
	const findingWithAge = { ...finding, content: "The tree is a hundred years old." }
	expect(checkSegmentAmounts(draft, [findingWithAge], false).rejection).toBeUndefined()
})

test("an indefinite duration needs evidence, while a second item is an ordinal", () => {
	const segmentWithOpening = (text: string) => ({ ...segment, coldOpen: [{ ...host, text }] })
	const episodeDraft = segmentWithOpening("The apples are ready. Packing took an evening’s worth of work.")
	expect(checkSegmentAmounts(episodeDraft, [finding], false).rejection).toContain("an evening")
	expect(checkSegmentAmounts(episodeDraft, [finding], true).segment.coldOpen).toEqual([host])
	// Keep the same unit and allow an article in place of the number one.
	const findingWithDuration = { ...finding, content: "Packing took one evening." }
	expect(checkSegmentAmounts(episodeDraft, [findingWithDuration], false).rejection).toBeUndefined()
	// Allow ordinary descriptions even right after a preposition.
	for (const text of ["We saw a second basket.", "We put them in a second basket.", "It was in a morning paper."]) {
		expect(checkSegmentAmounts(segmentWithOpening(text), [finding], false).rejection).toBeUndefined()
	}
	expect(checkSegmentAmounts(segmentWithOpening("That took a week."), [finding], false).rejection).toContain("a week")
})

test("reading a source sentence aloud with the numbers spelled out still copies it", () => {
	// Keep the count in the middle of a twelve-word sentence.
	const findingWithCount = { ...finding, content: "She picked 18 apples from the top branches before the sun rose." }
	const asSpoken = "She picked eighteen apples from the top branches before the sun rose."
	const chapterWithCount = { ...copiedChapter, turns: [{ ...host, text: asSpoken }, host] }
	expect(toChapterRejection(chapterWithCount, findingWithCount)).toContain("repeats")
	expect(toRemainingChapter(chapterWithCount, findingWithCount)?.turns).toEqual([host])
	// Cover a round ten and a hyphenated number.
	for (const [digits, spoken] of [
		["30", "thirty"],
		["43", "forty-three"],
	] as const) {
		const countedTurn = { ...host, text: asSpoken.replace("eighteen", spoken) }
		const countedFinding = { ...finding, content: findingWithCount.content.replace("18", digits) }
		expect(toChapterRejection({ ...copiedChapter, turns: [countedTurn] }, countedFinding)).toContain("repeats")
	}
	// Keep an attributed quote and a different sentence with the same count.
	const quoted = { ...host, text: `Orchard News said, “${asSpoken}”` }
	const retold = { ...host, text: "Before sunrise she had eighteen apples, all from the high branches." }
	expect(toChapterRejection({ ...copiedChapter, turns: [quoted, retold] }, findingWithCount)).toBeUndefined()
})

test("keep a reported price and reject a different amount even inside a joke", () => {
	const ticketFinding = { ...finding, content: "Tickets cost $36 at the gate." }
	const joke = { ...host, text: "Here is the six-dollar question." }
	const unsupportedChapter = { ...copiedChapter, turns: [joke, host] }
	expect(toChapterRejection(unsupportedChapter, ticketFinding)).toContain("six-dollar")
	expect(toRemainingChapter(unsupportedChapter, ticketFinding)?.turns).toEqual([host])
	// Keep a matching amount in words and require its currency.
	const priceLine = { ...host, text: "They charge thirty-six dollars at the gate." }
	expect(toChapterRejection({ ...copiedChapter, turns: [priceLine] }, ticketFinding)).toBeUndefined()
	const wrongCurrency = { ...segment, signOff: [{ ...host, text: "That will be €36." }, host] }
	expect(checkSegmentAmounts(wrongCurrency, [ticketFinding], true).segment.signOff).toEqual([host])
})
