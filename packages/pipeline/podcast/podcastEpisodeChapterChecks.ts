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
 * Returns retry feedback for a chapter with excessive quotations or unquoted source text.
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
	return undefined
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

function* wordSequences(parts: string[]): Generator<SpokenPassage> {
	const recentWords: SpokenWord[] = []
	for (const [partIndex, part] of parts.entries()) {
		// ignore punctuation and case, keeping a boundary at each quotation
		const text = part.normalize("NFKC").toLowerCase()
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
 * Keeps complete sentences outside copied passages and checks every new join.
 */
export function toRemainingChapter(
	chapter: PodcastEpisodeSegment["chapters"][number],
	finding: PodcastEpisodeFinding,
): PodcastEpisodeSegment["chapters"][number] | undefined {
	// retain each speaker and direction when two sentences share a turn
	const sentences = chapter.turns.flatMap((turn, turnIndex) =>
		Array.from(sentenceSplitter.segment(turn.text), ({ segment }) => ({ ...turn, text: segment.trim(), turnIndex })),
	)
	let remainingSentences = sentences
	while (remainingSentences.length) {
		const excludedSentenceIndexes = rejectedSentenceIndexes(remainingSentences, finding)
		// repeat after deletions bring two formerly separate passages together
		if (!excludedSentenceIndexes.size) {
			break
		}
		remainingSentences = remainingSentences.filter((_, sentenceIndex) => !excludedSentenceIndexes.has(sentenceIndex))
	}
	// restore turn boundaries and check the exact speech that would be recorded
	const sentencesByTurn = new Map<number, string[]>()
	for (const sentence of remainingSentences) {
		const turnSentences = sentencesByTurn.get(sentence.turnIndex) ?? []
		turnSentences.push(sentence.text)
		sentencesByTurn.set(sentence.turnIndex, turnSentences)
	}
	// drop turns made up entirely of directions
	const turns = chapter.turns.flatMap((turn, turnIndex) => {
		const text = sentencesByTurn.get(turnIndex)?.join(" ") ?? ""
		return /[\p{L}\p{N}]/u.test(toTranscriptText(text)) ? [{ ...turn, text }] : []
	})
	const repairedChapter = { ...chapter, turns }
	return turns.length && !toChapterRejection(repairedChapter, finding) ? repairedChapter : undefined
}

// locate every sentence that contributes to a copy or goes past the quote limit
function rejectedSentenceIndexes(
	remainingSentences: PodcastEpisodeTurn[],
	finding: PodcastEpisodeFinding,
): Set<number> {
	const excludedSentenceIndexes = new Set<number>()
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
