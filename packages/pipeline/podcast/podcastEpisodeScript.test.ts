// podcast episode script tests: the segment checks, the repairs that keep a last segment draft, the whole script,
// and each chapter's turns
import { expect, test } from "bun:test"
import type { PodcastEpisodeChapterScript, PodcastEpisodeTurn } from "@carlnotes/contracts/payloads"
import { writeCheckedScriptDraft } from "./generatePodcastEpisodeScript"
import { toRecordedPodcastEpisodeScript } from "./podcastEpisodeRecording"
import {
	createPodcastEpisodeSegmentCheck,
	type PodcastEpisodeSegment,
	toChapterTurns,
	toCheckedPodcastEpisodeSegment,
	toPodcastEpisodeScript,
	toScriptMinutes,
} from "./podcastEpisodeScript"
import { outline, toOutline, toWords } from "./podcastEpisodeScriptFixtures"

const passage = "Rain on shallow trays left the selected seeds far too wet to store indoors."
const podcastEpisodeFindings = [
	{
		findingId: "finding-1",
		title: "Winter planting",
		sourceHost: "garden.example",
		snippet: "",
		content: passage,
		relevanceExplanation: "",
	},
]
const draft = { outline, segmentIndex: 0, podcastEpisodeFindings }

// one host turn of the given text
function toHostTurn(text: string): PodcastEpisodeTurn {
	return { speaker: "host", text }
}

// a segment with one chapter for each Finding, a cold open, and a sign-off. the first chapter has the given text
function toSegment(firstChapterText = "The grinder is quieter now."): PodcastEpisodeSegment {
	return {
		coldOpen: [toHostTurn("Your grinder just got quieter.")],
		transition: [],
		chapters: [
			{ findingId: "finding-1", title: "A quieter grinder", turns: [toHostTurn(firstChapterText)] },
			{ findingId: "finding-2", title: "Hard water", turns: [toHostTurn("Hard water sours the shot.")] },
		],
		signOff: [toHostTurn("That is the lot.")],
		goodbye: [toHostTurn("Same time next brew.")],
	}
}

test("toCheckedPodcastEpisodeSegment passes a segment with one chapter for each of its Findings", () => {
	expect(() => toCheckedPodcastEpisodeSegment({ segment: toSegment(), ...draft })).not.toThrow()
})

test("toCheckedPodcastEpisodeSegment rejects an unknown Finding and a missing one", () => {
	// a chapter for a Finding outside the segment
	expect(() =>
		toCheckedPodcastEpisodeSegment({
			segment: toSegment(),
			podcastEpisodeFindings,
			outline: toOutline(["finding-1"]),
			segmentIndex: 0,
		}),
	).toThrow("not in its input")

	// no chapter for a Finding that the outline gave the segment
	const longerOutline = toOutline(["finding-1", "finding-2", "finding-3"])
	expect(() =>
		toCheckedPodcastEpisodeSegment({
			segment: toSegment(),
			podcastEpisodeFindings,
			outline: longerOutline,
			segmentIndex: 0,
		}),
	).toThrow("one chapter for each")
})

test("toCheckedPodcastEpisodeSegment keeps a chapter past three minutes", () => {
	// 451 words run past three minutes at 150 words a minute, and both chapters stay
	const checkedSegment = toCheckedPodcastEpisodeSegment({ segment: toSegment(toWords(451)), ...draft })
	expect(checkedSegment.chapters).toHaveLength(2)
})

test("toScriptMinutes counts no inline tag as a word", () => {
	// the same chapter with and without a tag runs the same length
	const taggedMinutes = toScriptMinutes(toPodcastEpisodeScript([toSegment(`${toWords(150)} <short pause>`)]))
	const plainMinutes = toScriptMinutes(toPodcastEpisodeScript([toSegment(toWords(150))]))
	expect(taggedMinutes).toBe(plainMinutes)
})

test("toCheckedPodcastEpisodeSegment allows three short quotes and rejects a fourth or a long one", () => {
	// three attributed sentences, and a quoted title beside them
	const oneQuote = 'The maker said "this burr set is the quietest we have built" in a post called "Quiet Burrs".'
	const threeQuotes = `${oneQuote} They added “it took us three years to get here” and "we threw the first two designs away".`
	// Supply the attributed duration for this quotation test.
	const quotedDraft = {
		...draft,
		podcastEpisodeFindings: podcastEpisodeFindings.map((finding) => ({ ...finding, content: threeQuotes })),
	}
	expect(() => toCheckedPodcastEpisodeSegment({ segment: toSegment(threeQuotes), ...quotedDraft })).not.toThrow()

	// four quoted sentences in one chapter, and the rejection names the quote count, the longest quote, and the limits
	const fourQuotes = `${threeQuotes} A reviewer wrote "it is the first grinder I can run at dawn".`
	expect(() => toCheckedPodcastEpisodeSegment({ segment: toSegment(fourQuotes), ...quotedDraft })).toThrow(
		"quotes its source too much. quotes: 4, longest quote: 10 words. a chapter may have 3 quotes of up to 30 words",
	)

	// one quote of 31 words
	const longQuote = `The maker said "${toWords(31)}" in the post.`
	expect(() => toCheckedPodcastEpisodeSegment({ segment: toSegment(longQuote), ...draft })).toThrow(
		"quotes its source too much. quotes: 1, longest quote: 31 words",
	)
})

test("the last segment draft leaves out a chapter that quotes too much, and a script needs a chapter", () => {
	// the first chapter has a quote of 31 words, which an earlier draft is rejected for
	const overQuotedSegment = toSegment(`The maker said "${toWords(31)}" in the post.`)

	// check the segment as the last draft
	const checkedSegment = toCheckedPodcastEpisodeSegment({
		segment: overQuotedSegment,
		outline,
		podcastEpisodeFindings,
		segmentIndex: 0,
		isLastScriptDraft: true,
	})

	// the last draft keeps the other chapter, the cold open, and the sign-off
	expect(checkedSegment.chapters.map((chapter) => chapter.findingId)).toEqual(["finding-2"])
	expect(checkedSegment.coldOpen).toHaveLength(1)
	expect(toPodcastEpisodeScript([checkedSegment]).segments[0]?.chapters).toHaveLength(1)

	// a segment with no chapter left is not in the script, and a script with no chapter at all is rejected
	const emptySegment = { ...toSegment(), chapters: [] }
	expect(toPodcastEpisodeScript([emptySegment, toSegment()]).segments).toHaveLength(1)
	expect(() => toPodcastEpisodeScript([emptySegment])).toThrow("the script has no chapter")
})

test("the last segment draft is repaired instead of rejected", () => {
	// a chapter for a Finding outside the segment and a second chapter for one Finding are left out
	const outsideFindingSegment = toSegment()
	const repairedChapters = toCheckedPodcastEpisodeSegment({
		segment: outsideFindingSegment,
		outline: toOutline(["finding-1"]),
		podcastEpisodeFindings,
		segmentIndex: 0,
		isLastScriptDraft: true,
	}).chapters
	expect(repairedChapters.map((chapter) => chapter.findingId)).toEqual(["finding-1"])
	const [firstChapter] = outsideFindingSegment.chapters
	const repeatedSegment = { ...outsideFindingSegment, chapters: firstChapter ? [firstChapter, firstChapter] : [] }
	const repeatedSegmentOptions = {
		segment: repeatedSegment,
		outline,
		podcastEpisodeFindings,
		segmentIndex: 0,
		isLastScriptDraft: true,
	}
	expect(toCheckedPodcastEpisodeSegment(repeatedSegmentOptions).chapters).toHaveLength(1)

	// a missing chapter, a missing cold open, and a missing sign-off are accepted
	const longerOutline = toOutline(["finding-1", "finding-2", "finding-3"])
	const bareSegment = { ...toSegment(), coldOpen: undefined, signOff: undefined }
	const bareSegmentOptions = {
		segment: bareSegment,
		outline: longerOutline,
		podcastEpisodeFindings,
		segmentIndex: 0,
		isLastScriptDraft: true,
	}
	expect(toCheckedPodcastEpisodeSegment(bareSegmentOptions).chapters).toHaveLength(2)
})

test("every segment draft has its long chapter titles cut, with no rejection", () => {
	// a chapter title past 80 characters, on an earlier draft
	const longTitleSegment = toSegment()
	const [firstChapter, secondChapter] = longTitleSegment.chapters
	const longTitleChapters =
		firstChapter && secondChapter ? [{ ...firstChapter, title: toWords(20) }, secondChapter] : []
	const checkedSegment = toCheckedPodcastEpisodeSegment({
		segment: { ...longTitleSegment, chapters: longTitleChapters },
		outline,
		podcastEpisodeFindings,
		segmentIndex: 0,
	})
	expect(checkedSegment.chapters[0]?.title.length).toBeLessThanOrEqual(80)
})

test("toCheckedPodcastEpisodeSegment rejects a first segment with no cold open and a last with no sign-off or goodbye", () => {
	// the cold open belongs to the first segment
	expect(() => toCheckedPodcastEpisodeSegment({ segment: { ...toSegment(), coldOpen: [] }, ...draft })).toThrow(
		"the first segment has no cold open",
	)
	expect(() => toCheckedPodcastEpisodeSegment({ segment: { ...toSegment(), signOff: undefined }, ...draft })).toThrow(
		"the last segment has no sign-off",
	)
	expect(() => toCheckedPodcastEpisodeSegment({ segment: { ...toSegment(), goodbye: undefined }, ...draft })).toThrow(
		"the last segment has no goodbye",
	)

	// a middle segment needs no cold open, no sign-off, and no goodbye
	const [segment] = outline.segments
	const threeSegmentOutline = { ...outline, segments: segment ? [segment, segment, segment] : [] }
	const middleSegment = { ...toSegment(), coldOpen: undefined, signOff: undefined, goodbye: undefined }
	expect(() =>
		toCheckedPodcastEpisodeSegment({
			segment: middleSegment,
			podcastEpisodeFindings,
			outline: threeSegmentOutline,
			segmentIndex: 1,
		}),
	).not.toThrow()
})

test("a last segment that repeats a goodbye opening turn is rejected, and the last draft's repair drops the turn", () => {
	// an earlier draft whose goodbye repeats a goodbye opening turn, in any case and punctuation and without its
	// leading "well", is rejected
	const goodbye = [toHostTurn("I've got MORE reading to do!"), toHostTurn("Bye now.")]
	const repeatingSegment = { ...toSegment(), goodbye }
	expect(() => toCheckedPodcastEpisodeSegment({ segment: repeatingSegment, ...draft })).toThrow(
		"which the show adds itself",
	)

	// the last draft keeps every other closing turn and drops the repeated one
	const repairedSegment = toCheckedPodcastEpisodeSegment({
		segment: repeatingSegment,
		outline,
		podcastEpisodeFindings,
		segmentIndex: 0,
		isLastScriptDraft: true,
	})
	expect(repairedSegment.goodbye?.map((turn) => turn.text)).toEqual(["Bye now."])
	expect(repairedSegment.signOff?.map((turn) => turn.text)).toEqual(["That is the lot."])
})

test("toPodcastEpisodeScript ends on the sign-off, the goodbye's opening turns, then the last segment's goodbye", () => {
	// the script's sign-off is the last segment's sign-off, the goodbye's opening turns, then the last segment's goodbye
	const segment = toSegment()
	const podcastEpisodeScript = toPodcastEpisodeScript([segment])
	expect(podcastEpisodeScript.signOff.map((turn) => `${turn.speaker}: ${turn.text}`)).toEqual([
		"host: That is the lot.",
		"host: Well, I've got more reading to do.",
		"cohost: You always do.",
		"host: Same time next brew.",
	])

	// the cold open and the chapters are the segment's own
	expect(podcastEpisodeScript.coldOpen).toHaveLength(1)
	expect(podcastEpisodeScript.segments[0]?.chapters).toHaveLength(2)

	// a script with no cold open, no sign-off, and no goodbye still ends on the goodbye's opening turns
	const bareScript = toPodcastEpisodeScript([
		{ ...toSegment(), coldOpen: undefined, signOff: undefined, goodbye: undefined },
	])
	expect(bareScript.coldOpen).toHaveLength(0)
	expect(bareScript.signOff.map((turn) => turn.text)).toEqual(["Well, I've got more reading to do.", "You always do."])
})

test("toPodcastEpisodeScript keeps a script past thirty minutes", () => {
	// eleven segments of about 450 words each run about 33 minutes, and every segment stays
	const longSegments = Array.from({ length: 11 }, () => toSegment(toWords(445)))
	const longScript = toPodcastEpisodeScript(longSegments)
	expect(longScript.segments).toHaveLength(11)
	expect(toScriptMinutes(longScript)).toBeGreaterThan(30)
	expect(toScriptMinutes(toPodcastEpisodeScript([toSegment()]))).toBeLessThan(1)
})

test("toRecordedPodcastEpisodeScript leaves out each chapter that was not recorded, with the turns recorded with it", () => {
	// two segments of two and one chapters, each turn named for where it sits
	const toChapter = (name: string): PodcastEpisodeChapterScript => ({
		findingId: name,
		title: name,
		turns: [toHostTurn(name)],
	})
	const podcastEpisodeScript = {
		coldOpen: [toHostTurn("cold open")],
		segments: [
			{ transition: [toHostTurn("first transition")], chapters: [toChapter("first"), toChapter("middle")] },
			{ transition: [toHostTurn("last transition")], chapters: [toChapter("last")] },
		],
		signOff: [toHostTurn("sign-off")],
	}

	// every chapter was recorded, so the script is kept whole
	expect(toRecordedPodcastEpisodeScript(podcastEpisodeScript, [0, 1, 2])).toEqual(podcastEpisodeScript)

	// the first chapter is left out with the cold open and its segment's transition, and the rest is recorded as before
	const withoutFirstChapterScript = toRecordedPodcastEpisodeScript(podcastEpisodeScript, [1, 2])
	const withoutFirstChapterTexts = toChapterTurns(withoutFirstChapterScript).map((turns) =>
		turns.map((turn) => turn.text),
	)
	expect(withoutFirstChapterTexts).toEqual([["middle"], ["last transition", "last", "sign-off"]])

	// the last chapter is left out with its segment and the sign-off
	const withoutLastChapterScript = toRecordedPodcastEpisodeScript(podcastEpisodeScript, [0, 1])
	expect(withoutLastChapterScript.segments).toHaveLength(1)
	expect(withoutLastChapterScript.signOff).toHaveLength(0)
	expect(withoutLastChapterScript.coldOpen).toHaveLength(1)
})

test("toChapterTurns joins the cold open, each transition, and the sign-off to the chapter beside each", () => {
	// two segments of two and one chapters, each turn named for where it sits
	const toChapter = (name: string): PodcastEpisodeChapterScript => ({
		findingId: name,
		title: name,
		turns: [toHostTurn(name)],
	})
	const chapterTurns = toChapterTurns({
		coldOpen: [toHostTurn("cold open")],
		segments: [
			{ transition: [], chapters: [toChapter("first"), toChapter("middle")] },
			{ transition: [toHostTurn("transition")], chapters: [toChapter("last")] },
		],
		signOff: [toHostTurn("sign-off")],
	})

	// every turn of the script is in exactly one chapter, in order
	const chapterTexts = chapterTurns.map((turns) => turns.map((turn) => turn.text))
	expect(chapterTexts).toEqual([["cold open", "first"], ["middle"], ["transition", "last", "sign-off"]])
})

test("a segment's closing turns run only if shared comments are placed there, and each author is credited", () => {
	const closingTurns: PodcastEpisodeTurn[] = [{ speaker: "cohost", text: "Carl, roastfan says the grinder is loud." }]
	const toChecked = (
		closingSharedComments: typeof closingTurns | undefined,
		isLastScriptDraft = false,
	): PodcastEpisodeSegment =>
		toCheckedPodcastEpisodeSegment({
			segment: { ...toSegment(), closingSharedComments },
			outline,
			podcastEpisodeFindings,
			segmentIndex: 0,
			segmentSharedComments: {
				usernames: closingSharedComments ? ["roastfan"] : [],
				hasClosingSharedComments: Boolean(closingSharedComments),
			},
			isLastScriptDraft,
		})

	// closing turns with a closing Comment pass
	expect(() => toChecked(closingTurns)).not.toThrow()

	// a credited username is required, and missing closing turns are rejected
	const segmentSharedComments = { usernames: ["roastfan"], hasClosingSharedComments: true }
	const toCheckedDraft = (segment: PodcastEpisodeSegment): PodcastEpisodeSegment =>
		toCheckedPodcastEpisodeSegment({ segment, ...draft, segmentSharedComments })
	expect(() => toCheckedDraft(toSegment())).toThrow("no closingSharedComments")
	const uncreditedSegment = { ...toSegment(), closingSharedComments: [toHostTurn("Someone says it is loud.")] }
	expect(() => toCheckedDraft(uncreditedSegment)).toThrow("does not credit the hot take by roastfan")

	// a username inside a longer word credits nobody, and any case or punctuation around the name does
	const toCheckedAnn = (text: string): PodcastEpisodeSegment =>
		toCheckedPodcastEpisodeSegment({
			segment: { ...toSegment(), closingSharedComments: [{ speaker: "cohost", text }] },
			outline,
			podcastEpisodeFindings,
			segmentIndex: 0,
			segmentSharedComments: { usernames: ["ann"], hasClosingSharedComments: true },
		})
	expect(() => toCheckedAnn("Carl, the planning team says it is loud.")).toThrow("does not credit the hot take by ann")
	expect(() => toCheckedAnn("Carl, ANN, says it is loud.")).not.toThrow()

	// Carl never raises a closing Comment, and Vienna does
	const carlRaisedSegment = { ...toSegment(), closingSharedComments: [toHostTurn("roastfan says it is loud.")] }
	expect(() => toCheckedDraft(carlRaisedSegment)).toThrow("Carl raises the closing hot take by roastfan")

	// closing turns with nothing to close on are rejected, and the last draft drops them
	const fillerSegment = { ...toSegment(), closingSharedComments: closingTurns }
	expect(() => toCheckedPodcastEpisodeSegment({ segment: fillerSegment, ...draft })).toThrow("no hot takes to close on")
	const repairedSegment = toCheckedPodcastEpisodeSegment({
		segment: fillerSegment,
		outline,
		podcastEpisodeFindings,
		segmentIndex: 0,
		isLastScriptDraft: true,
	})
	expect(repairedSegment.closingSharedComments).toBeUndefined()
})

test("the script puts the closing turns before the sign-off", () => {
	const closingTurn = toHostTurn("Vienna, roastfan says the grinder is loud.")
	const { signOff } = toPodcastEpisodeScript([{ ...toSegment(), closingSharedComments: [closingTurn] }])
	expect(signOff[0]).toEqual(closingTurn)
	expect(signOff[1]?.text).toBe("That is the lot.")
})

test("an unquoted passage across speakers triggers a rewrite and cannot survive final repair", async () => {
	// match words around a change of speaker, a pause and punctuation
	const segment = toSegment("Rain on shallow trays, left the")
	segment.chapters[0]?.turns.push({
		speaker: "cohost",
		text: "selected seeds <short pause> FAR too wet to store indoors!",
	})
	const feedback: (string | undefined)[] = []
	const result = await writeCheckedScriptDraft(async ({ rejectionReason, isLastScriptDraft }) => {
		feedback.push(rejectionReason)
		return toCheckedPodcastEpisodeSegment({
			...draft,
			segment: rejectionReason ? toSegment() : segment,
			isLastScriptDraft,
		})
	})
	// verify both paths through the existing retry limit
	expect(feedback).toEqual([undefined, expect.stringContaining("Paraphrase")])
	expect(result.chapters).toHaveLength(2)
	const last = toCheckedPodcastEpisodeSegment({ ...draft, segment, isLastScriptDraft: true })
	expect(last.chapters.map((chapter) => chapter.findingId)).toEqual(["finding-2"])
})

test("a named work, attributed quotation or short match is allowed without exempting a whole turn", () => {
	const credit = `Garden wrote “${passage}”`
	for (const speech of [
		credit,
		`Garden wrote "${passage}"`,
		"Rain on shallow trays left the selected seeds far too wet.",
	]) {
		expect(() => toCheckedPodcastEpisodeSegment({ ...draft, segment: toSegment(speech) })).not.toThrow()
	}
	// reject the first full twelve-word match
	expect(() =>
		toCheckedPodcastEpisodeSegment({
			...draft,
			segment: toSegment("Rain on shallow trays left the selected seeds far too wet to."),
		}),
	).toThrow("Paraphrase")
	// separate a title from words copied from a snippet
	const titleOnly = podcastEpisodeFindings.map((finding) => ({ ...finding, title: passage }))
	expect(() =>
		toCheckedPodcastEpisodeSegment({ ...draft, podcastEpisodeFindings: titleOnly, segment: toSegment(passage) }),
	).not.toThrow()
	const snippetOnly = podcastEpisodeFindings.map((finding) => ({ ...finding, content: "", snippet: passage }))
	expect(() =>
		toCheckedPodcastEpisodeSegment({
			...draft,
			podcastEpisodeFindings: snippetOnly,
			segment: toSegment(`${credit} ${passage}`),
		}),
	).toThrow("Paraphrase")
})

test("one rewrite request identifies every copied chapter without echoing source text", () => {
	const segment = toSegment(passage)
	const second = segment.chapters[1]
	if (!second) {
		throw Error("Missing second chapter")
	}
	second.turns = [toHostTurn(passage)]
	const findings = [
		...podcastEpisodeFindings,
		...podcastEpisodeFindings.map((finding) => ({ ...finding, findingId: second.findingId })),
	]
	// keep each chapter's rejection in the same attempt
	const check = (): PodcastEpisodeSegment =>
		toCheckedPodcastEpisodeSegment({ ...draft, podcastEpisodeFindings: findings, segment })
	expect(check).toThrow(/A quieter grinder[\s\S]+Hard water/)
	// keep an oversized title out of the next request
	second.title = `Hard water ${"x".repeat(150)}extra text`
	expect(check).toThrow(/Hard water.{0,80} repeats/)
	expect(() =>
		toCheckedPodcastEpisodeSegment({ ...draft, podcastEpisodeFindings: findings, segment, isLastScriptDraft: true }),
	).not.toThrow()
})

test("a copied last draft can only reuse an earlier clean chapter for the same Finding", () => {
	const check = createPodcastEpisodeSegmentCheck()
	const first = toSegment()
	const second = first.chapters[1]
	if (!second) {
		throw Error("Missing second chapter")
	}
	// reject the second chapter, keeping the first for the same rewrite loop
	second.turns = [toHostTurn(passage)]
	const findings = [
		...podcastEpisodeFindings,
		...podcastEpisodeFindings.map((finding) => ({ ...finding, findingId: second.findingId })),
	]
	const input = { ...draft, segment: first, podcastEpisodeFindings: findings }
	expect(() => check(input)).toThrow("Hard water")
	// reject both copies and check that only the same episode can use the earlier draft
	const last = {
		...input,
		isLastScriptDraft: true,
		segment: { ...first, chapters: first.chapters.map((chapter) => ({ ...chapter, turns: [toHostTurn(passage)] })) },
	}
	expect(check(last).chapters).toEqual(first.chapters.slice(0, 1))
	expect(createPodcastEpisodeSegmentCheck()(last).chapters).toEqual([])
})
