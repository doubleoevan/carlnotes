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
	if (quoteWordCounts.length > MAX_CHAPTER_QUOTES || quoteWordCounts.some((count) => count > MAX_QUOTE_WORDS)) {
		const quoteCountText = `quotes: ${quoteWordCounts.length}, longest quote: ${Math.max(...quoteWordCounts)} words`
		const quoteLimitText = `a chapter may have ${MAX_CHAPTER_QUOTES} quotes of up to ${MAX_QUOTE_WORDS} words`
		return `the chapter "${chapter.title}" quotes its source too much. ${quoteCountText}. ${quoteLimitText}`
	}
	// check the speech around names and explicit quotations
	if (finding && copiesSourceText(chapter.turns, finding)) {
		return `the chapter "${chapter.title}" repeats ${COPIED_WORD_COUNT} or more words of the source. Paraphrase the passage in the hosts' own words.`
	}
	return undefined
}

function copiesSourceText(turns: PodcastEpisodeTurn[], finding: PodcastEpisodeFinding): boolean {
	// let a run span speakers, but stop it at a quoted passage
	const unquotedSpeech = turns.map((turn) => toTranscriptText(turn.text).replace(QUOTED_TEXT_PATTERN, "\n")).join(" ")
	const unquotedSequences = new Set(unquotedSpeech.split("\n").flatMap((line) => Array.from(wordSequences(line))))
	if (!unquotedSequences.size) {
		return false
	}

	// omit only the exact words of a named work or publisher
	for (const workOrPublisher of [finding.title, finding.sourceHost]) {
		for (const wordSequence of wordSequences(workOrPublisher)) {
			unquotedSequences.delete(wordSequence)
		}
	}
	// scan long pages with a fixed window and stop on the first match
	for (const sourceText of [finding.content, finding.snippet]) {
		// compare the chapter with each supplied field separately
		for (const wordSequence of wordSequences(sourceText)) {
			if (unquotedSequences.has(wordSequence)) {
				return true
			}
		}
	}
	return false
}

function* wordSequences(text: string): Generator<string> {
	// compare whole words despite punctuation, directions and capitalization
	const recentWords: string[] = []
	for (const [word] of text
		.normalize("NFKC")
		.toLowerCase()
		.matchAll(/[\p{L}\p{M}\p{N}]+/gu)) {
		// slide the window by a word without retaining earlier runs
		recentWords.push(word)
		if (recentWords.length === COPIED_WORD_COUNT) {
			yield recentWords.join(" ")
			recentWords.shift()
		}
	}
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
