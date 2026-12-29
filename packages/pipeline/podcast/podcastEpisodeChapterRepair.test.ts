import { expect, test } from "bun:test"
import type { GeneratePodcastEpisodeSegmentOptions } from "./generatePodcastEpisodeScript"
import { toChapterRejection, toRemainingChapter } from "./podcastEpisodeChapterChecks"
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
			{ ...host, text: "Before dawn. " + passage + " The light helped." },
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
	const text =
		"Some farmers shone a light. " + passage + " On the fruit before picking it at sunrise. Listen for the bell."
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
	const partlyCopiedChapter = { ...copiedChapter, turns: [{ ...host, text: host.text + " " + passage }] }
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
