import type { PodcastEpisodeTurn } from "@carlnotes/contracts/payloads"
import { toTranscriptText } from "@carlnotes/contracts/podcastEpisodes"
import type { PodcastEpisodeFinding, PodcastEpisodeSegment } from "./podcastEpisodeScript"

// the fewest and the most words in a quote, and the most quotes in a chapter.
// shorter quoted text, such as a title or a single word, is not counted as a quote
const MIN_QUOTE_WORDS = 6
const MAX_QUOTE_WORDS = 30
const MAX_CHAPTER_QUOTES = 3

// the text inside straight or curly double quotation marks
const QUOTED_TEXT_PATTERN = /["“]([^"“”]+)["”]/g

// allow shared facts and short phrases while catching sentence-length copies
const COPIED_WORD_COUNT = 12

/**
 * Returns retry feedback for a chapter that invents an amount, overquotes or copies.
 */
export function toChapterRejection(
	chapter: PodcastEpisodeSegment["chapters"][number],
	finding: PodcastEpisodeFinding | undefined,
): string | undefined {
	// keep the quotation limits independent of source availability
	const quoteWordCounts = toQuoteWordCounts(chapter.turns)
	if (exceedsQuoteLimits(quoteWordCounts)) {
		const quoteCountText = `quotes: ${quoteWordCounts.length}, longest quote: ${Math.max(...quoteWordCounts)} words`
		const quoteLimitText = `a chapter may have ${MAX_CHAPTER_QUOTES} quotes of up to ${MAX_QUOTE_WORDS} words`
		return `the chapter "${chapter.title}" quotes its source too much. ${quoteCountText}. ${quoteLimitText}`
	}
	// check the speech around names and explicit quotations
	if (finding && toCopiedPassage(chapter.turns, finding)) {
		return `the chapter "${chapter.title}" repeats ${COPIED_WORD_COUNT} or more words of the source. Paraphrase the passage in the hosts' own words.`
	}
	// Return the unsupported detail as feedback only to this chapter's writer.
	if (finding) {
		const missingAmount = unsupportedAmounts(chapter.turns, [finding]).values().next().value
		if (missingAmount) {
			return `the chapter "${chapter.title}" gives an amount (${missingAmount}) absent from its finding. Omit that detail.`
		}
	}
	return undefined
}

// Recognize ordinary spoken counts and their written equivalents without converting units.
const SMALL_NUMBERS =
	"zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(
		" ",
	)
const TENS_WORDS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ")
const NUMBER_WORDS = [...SMALL_NUMBERS, ...TENS_WORDS, "hundred", "thousand", "million"].join("|")
const SPOKEN_AMOUNT_PATTERN = new RegExp(
	`\\b(\\d+(?:[.,]\\d+)*|(?:a[ -])?half(?:[ -]an?)?|an?(?= )|(?:${NUMBER_WORDS})(?:[ -](?:${NUMBER_WORDS})){0,5})[ -]?` +
		"(millisecond|second|minute|hour|day|morning|afternoon|evening|night|week|month|year|ms|sec|min|hr|dollar|euro|cent)s?\\b",
	"gi",
)
const TIME_UNITS: Record<string, string> = { ms: "millisecond", sec: "second", min: "minute", hr: "hour" }

// Keep the unit with the number so a price or a count cannot become a duration.
function amountKey(amount: string, unit: string): string {
	// Treat “a half hour”, “half an hour” and “half-hour” as the same duration.
	if (amount.includes("half")) {
		return `0.5 ${TIME_UNITS[unit] ?? unit}`
	}
	// Count an hour as one hour.
	const words = amount.replace(/^an?$/, "one").split(/[ -]/)
	const first = words[0] ?? ""
	const tens = TENS_WORDS.indexOf(first)
	const ones = SMALL_NUMBERS.indexOf(words[1] ?? "zero")
	let count = amount.replaceAll(",", "").replace(/\.0+$/, "")
	// Read 24, twenty-four and twenty four alike.
	if (words.length === 1 && SMALL_NUMBERS.includes(first)) {
		count = String(SMALL_NUMBERS.indexOf(first))
	} else if (tens >= 0 && words.length <= 2 && ones >= 0 && ones < 10) {
		count = String((tens + 2) * 10 + ones)
	}
	return `${count} ${TIME_UNITS[unit] ?? unit}`
}

// Require a time expression so an ordinal or a description such as a morning paper stays intact.
function describesDuration(unit: string, before: string, after: string): boolean {
	// Accept explicit time phrases regardless of the verb before them.
	if (/^(?:[’']s\s+worth|\s+(?:later|earlier|before|after|ago|apart|long|of|per)\b|[.!?,]|$)/.test(after)) {
		return true
	}
	// Avoid mistaking a second item or a morning paper for time spent.
	return (
		!/^(?:second|morning|afternoon|evening|night)$/.test(unit) &&
		/\b(?:took|takes|lasts?|lasted|spend|spent|need|needed|within|over|for|in|after)\s+$/.test(before)
	)
}

function* spokenAmounts(text: string) {
	// Read a price with a currency sign the same way a host says it.
	const lowerText = text
		.toLowerCase()
		.replace(
			/([$€])\s*(\d+(?:[.,]\d+)*)/g,
			(_, currency: string, price: string) => `${price} ${currency === "$" ? "dollars" : "euros"}`,
		)
	// Compare amounts and units together, including those in casual remarks.
	for (const match of lowerText.matchAll(SPOKEN_AMOUNT_PATTERN)) {
		const [phrase, amount, unit] = match
		if (!amount || !unit) {
			continue
		}
		// Check the local wording only for indefinite quantities.
		if (amount === "a" || amount === "an") {
			const before = lowerText.slice(Math.max(0, match.index - 24), match.index)
			const after = lowerText.slice(match.index + phrase.length)
			if (!describesDuration(unit, before, after)) {
				continue
			}
		}
		// Preserve the spoken words for feedback and compare the amount in a common form.
		yield { phrase, key: amountKey(amount, unit) }
	}
}

// Read only the available evidence, keeping field boundaries intact.
function unsupportedAmounts(turns: PodcastEpisodeTurn[], findings: PodcastEpisodeFinding[]): Map<number, string> {
	const spoken = turns.flatMap(({ text }, turnIndex) =>
		Array.from(spokenAmounts(toTranscriptText(text)), (amount) => ({ ...amount, turnIndex })),
	)
	const missing = new Map<number, string>()
	if (!spoken.length) {
		return missing
	}
	// Accept the same quantity written with digits or in words.
	const evidence = findings.flatMap((finding) => [finding.title, finding.content, finding.snippet]).join("\n")
	const supported = new Set(Array.from(spokenAmounts(evidence), (amount) => amount.key))
	// Keep the matching sentence index for the final repair.
	for (const { key, turnIndex, phrase } of spoken) {
		if (!supported.has(key)) {
			missing.set(turnIndex, phrase)
		}
	}
	return missing
}

// keep enough position information to remove a match across speakers
type SpokenWord = { word: string; partIndex: number }
type SpokenPassage = { words: string; firstPartIndex: number; lastPartIndex: number }

/**
 * Returns the first matching twelve words for the writer's private feedback.
 */
export function toCopiedPassage(turns: PodcastEpisodeTurn[], finding: PodcastEpisodeFinding): string | undefined {
	return copiedPassages(turns, finding).next().value?.words
}

function* copiedPassages(turns: PodcastEpisodeTurn[], finding: PodcastEpisodeFinding): Generator<SpokenPassage> {
	// break runs at quotations but keep consecutive speakers together
	const spokenTurns = turns.map((turn) => toTranscriptText(turn.text).replace(QUOTED_TEXT_PATTERN, "\n"))
	const spokenPassages = new Map<string, SpokenPassage[]>()
	for (const passage of wordSequences(spokenTurns)) {
		const matches = spokenPassages.get(passage.words) ?? []
		matches.push(passage)
		spokenPassages.set(passage.words, matches)
	}

	// allow the exact name of a work or publisher
	for (const name of [finding.title, finding.sourceHost]) {
		for (const { words } of wordSequences([name])) {
			spokenPassages.delete(words)
		}
	}
	if (!spokenPassages.size) {
		return
	}

	// scan each source field separately without keeping a copy of the page
	for (const source of [finding.content, finding.snippet]) {
		for (const { words } of wordSequences([source.replaceAll("\n", " ")])) {
			const matches = spokenPassages.get(words)
			// report each spoken occurrence once, even if the source repeats it
			if (!matches) {
				continue
			}
			yield* matches
			spokenPassages.delete(words)
		}
	}
}

// Match one- and two-digit counts to the words a host would speak.
function toSpokenCount(digits: string): string {
	const count = Number(digits)
	const tens = TENS_WORDS[Math.floor(count / 10) - 2]
	if (!tens) {
		return SMALL_NUMBERS[count] ?? digits
	}
	// Leave off the ones place for exact tens.
	const ones = count % 10
	return ones ? `${tens} ${SMALL_NUMBERS[ones]}` : tens
}

function* wordSequences(parts: string[]): Generator<SpokenPassage> {
	const recentWords: SpokenWord[] = []
	for (const [partIndex, part] of parts.entries()) {
		// Compare the spoken words even when the source uses digits.
		const text = part
			.normalize("NFKC")
			.toLowerCase()
			.replace(/\b(?:0|[1-9]\d?)\b/g, toSpokenCount)
		// Break the run at a quote while ignoring other punctuation.
		for (const [word] of text.matchAll(/[\p{L}\p{M}\p{N}]+|\n/gu)) {
			if (word === "\n") {
				recentWords.length = 0
				continue
			}
			// wait for a full run before comparing it with the source
			recentWords.push({ word, partIndex })
			if (recentWords.length < COPIED_WORD_COUNT) {
				continue
			}
			// keep the beginning and end of the matching phrase
			const words = recentWords.map((entry) => entry.word).join(" ")
			const firstPartIndex = recentWords.shift()?.partIndex ?? partIndex
			yield { words, firstPartIndex, lastPartIndex: partIndex }
		}
	}
}

const sentenceSplitter = new Intl.Segmenter("en", { granularity: "sentence" })

/**
 * Check the hosts' introductions and closing lines against the segment's Findings together.
 * On the last draft keep the supported sentences, including those in the same turn.
 */
export function checkSegmentAmounts(
	segment: PodcastEpisodeSegment,
	findings: PodcastEpisodeFinding[],
	isLastDraft: boolean,
) {
	const checkedSegment = { ...segment }
	for (const section of ["coldOpen", "transition", "closingSharedComments", "signOff", "goodbye"] as const) {
		const turns = segment[section]
		if (!turns?.length) {
			continue
		}
		// Inspect each sentence separately so a repair preserves nearby dialogue.
		const sentences = splitTurns(turns)
		const unsupported = unsupportedAmounts(sentences, findings)
		if (!unsupported.size) {
			continue
		}
		// Send a precise reason while another draft remains.
		if (!isLastDraft) {
			return {
				rejection: `The ${section} adds an amount (${unsupported.values().next().value}) missing from the findings. Remove that detail.`,
				segment,
			}
		}
		// Leave every other section alone.
		checkedSegment[section] = joinTurns(
			turns,
			sentences.filter((_, index) => !unsupported.has(index)),
		)
	}
	return { segment: checkedSegment }
}

function splitTurns(turns: PodcastEpisodeTurn[]) {
	return turns.flatMap((turn, turnIndex) =>
		Array.from(sentenceSplitter.segment(turn.text), ({ segment }) => ({ ...turn, text: segment.trim(), turnIndex })),
	)
}

function joinTurns(
	turns: PodcastEpisodeTurn[],
	remainingSentences: ReturnType<typeof splitTurns>,
): PodcastEpisodeTurn[] {
	const sentencesByTurn = new Map<number, string[]>()
	for (const sentence of remainingSentences) {
		const turnSentences = sentencesByTurn.get(sentence.turnIndex) ?? []
		turnSentences.push(sentence.text)
		sentencesByTurn.set(sentence.turnIndex, turnSentences)
	}
	// drop turns made up entirely of directions
	return turns.flatMap((turn, turnIndex) => {
		const text = sentencesByTurn.get(turnIndex)?.join(" ") ?? ""
		return /[\p{L}\p{N}]/u.test(toTranscriptText(text)) ? [{ ...turn, text }] : []
	})
}

/**
 * Keeps complete sentences outside copied passages and checks every new join.
 */
export function toRemainingChapter(
	chapter: PodcastEpisodeSegment["chapters"][number],
	finding: PodcastEpisodeFinding,
): PodcastEpisodeSegment["chapters"][number] | undefined {
	// retain each speaker and direction when two sentences share a turn
	let remainingSentences = splitTurns(chapter.turns)
	while (remainingSentences.length) {
		const excludedSentenceIndexes = rejectedSentenceIndexes(remainingSentences, finding)
		// repeat after deletions bring two formerly separate passages together
		if (!excludedSentenceIndexes.size) {
			break
		}
		remainingSentences = remainingSentences.filter((_, sentenceIndex) => !excludedSentenceIndexes.has(sentenceIndex))
	}
	// restore turn boundaries and check the exact speech that would be recorded
	const turns = joinTurns(chapter.turns, remainingSentences)
	const repairedChapter = { ...chapter, turns }
	return turns.length && !toChapterRejection(repairedChapter, finding) ? repairedChapter : undefined
}

// locate every sentence that invents an amount, copies a passage or goes past the quote limit
function rejectedSentenceIndexes(
	remainingSentences: PodcastEpisodeTurn[],
	finding: PodcastEpisodeFinding,
): Set<number> {
	const excludedSentenceIndexes = new Set(unsupportedAmounts(remainingSentences, [finding]).keys())
	for (const { firstPartIndex, lastPartIndex } of copiedPassages(remainingSentences, finding)) {
		for (let sentenceIndex = firstPartIndex; sentenceIndex <= lastPartIndex; sentenceIndex++) {
			excludedSentenceIndexes.add(sentenceIndex)
		}
	}
	// keep the allowed quotes in speech order
	let keptQuoteCount = 0
	for (const [sentenceIndex, sentence] of remainingSentences.entries()) {
		if (excludedSentenceIndexes.has(sentenceIndex)) {
			continue
		}
		// exclude the sentence that would take this chapter over either limit
		const quoteWordCounts = toQuoteWordCounts([sentence])
		if (exceedsQuoteLimits(quoteWordCounts, keptQuoteCount)) {
			excludedSentenceIndexes.add(sentenceIndex)
		} else {
			keptQuoteCount += quoteWordCounts.length
		}
	}

	return excludedSentenceIndexes
}

// apply the same quote limits before and after a sentence is removed
function exceedsQuoteLimits(quoteWordCounts: number[], keptQuoteCount = 0): boolean {
	return (
		keptQuoteCount + quoteWordCounts.length > MAX_CHAPTER_QUOTES ||
		quoteWordCounts.some((count) => count > MAX_QUOTE_WORDS)
	)
}

// the word count of each quote in the turns
function toQuoteWordCounts(turns: PodcastEpisodeTurn[]): number[] {
	const quotedTextWordCounts = turns
		.flatMap((turn) => [...turn.text.matchAll(QUOTED_TEXT_PATTERN)])
		.map((quotedMatch) => toWordCount(quotedMatch[1] ?? ""))
	return quotedTextWordCounts.filter((wordCount) => wordCount >= MIN_QUOTE_WORDS)
}

/**
 * Counts the words in a spoken line or quotation.
 */
export function toWordCount(text: string): number {
	return text.split(/\s+/).filter(Boolean).length
}
