// the check that text Carl wrote about a shared article never reads its page aloud: no run of 10 words in a row from
// the page's text outside its title, and no sentence of the page repeated with only a word or two changed. both are
// compared lowercased with the punctuation stripped

// how many words in a row of the page's text a summary or a Topic Post Discussion may not repeat
const PAGE_TEXT_RUN_WORD_COUNT = 10

// a sentence Carl wrote repeats a page sentence if it keeps at least 8 of its words and 3 of every 4, in order
const NEAR_COPY_MIN_WORD_COUNT = 8
const NEAR_COPY_WORD_SHARE = 0.75

// a page's text and the title whose own words are allowed
type ToPageTextIndexOptions = { pageText: string; title: string }

// what the check reads of a page's text: its runs of 10 words in a row outside its title, its sentences with the
// title's words taken out, each of at least 8 words, and the title's words, which a sentence Carl wrote may say
export type PageTextIndex = { pageTextRuns: Set<string>; pageSentences: string[][]; titleWords: string[] }

/**
 * Returns the index of a page's text that the check reads, built once for every text checked against the page: its
 * runs of 10 words in a row and its long sentences, each outside its title.
 */
export function toPageTextIndex({ pageText, title }: ToPageTextIndexOptions): PageTextIndex {
	// every run of 10 words in a row that the title does not hold
	const titleWordRuns = new Set(toWordRuns(title))
	const pageTextRuns = new Set(toWordRuns(pageText).filter((wordRun) => !titleWordRuns.has(wordRun)))

	// every page sentence other than a part of the title, with the title's words taken out as they are from Carl's
	const titleWords = toWords(title)
	const titleText = titleWords.join(" ")
	const pageSentencesOutsideTitle = toSentenceWords(pageText).filter(
		(pageSentence) => !titleText.includes(pageSentence.join(" ")),
	)
	const pageSentencesWithoutTitle = pageSentencesOutsideTitle.map((pageSentence) =>
		toWordsWithoutTitle(pageSentence, titleWords),
	)

	// only a sentence long enough to repeat
	const pageSentences = pageSentencesWithoutTitle.filter(
		(pageSentence) => pageSentence.length >= NEAR_COPY_MIN_WORD_COUNT,
	)
	return { pageTextRuns, pageSentences, titleWords }
}

/**
 * Returns the words Carl's text repeats from a page's text outside its title: the first run of 10 words in a row, else
 * the first page sentence it repeats with only a word or two changed, or null if it repeats neither.
 */
export function findRepeatedPageText(
	carlText: string,
	{ pageTextRuns, pageSentences, titleWords }: PageTextIndex,
): string | null {
	// a run of 10 words in a row
	const repeatedWordRun = toWordRuns(carlText).find((wordRun) => pageTextRuns.has(wordRun))
	if (repeatedWordRun) {
		return repeatedWordRun
	}

	// a page sentence that a sentence Carl wrote keeps most of in order, with the title's words it says left out
	const carlSentences = toSentenceWords(carlText).map((carlSentence) => toWordsWithoutTitle(carlSentence, titleWords))
	const nearCopiedPageSentence = pageSentences.find((pageSentence) =>
		carlSentences.some((carlSentence) => isNearCopy(carlSentence, pageSentence)),
	)
	return nearCopiedPageSentence ? nearCopiedPageSentence.join(" ") : null
}

// a text's words, lowercased with the punctuation stripped, as every run of 10 words in a row
function toWordRuns(text: string): string[] {
	const words = toWords(text)
	const wordRunCount = Math.max(0, words.length - PAGE_TEXT_RUN_WORD_COUNT + 1)
	return Array.from({ length: wordRunCount }, (_, i) => words.slice(i, i + PAGE_TEXT_RUN_WORD_COUNT).join(" "))
}

// a text's words, lowercased with the punctuation stripped
function toWords(text: string): string[] {
	return text
		.toLowerCase()
		.replace(/[^\p{L}\p{N}\s]/gu, " ")
		.split(/\s+/)
		.filter(Boolean)
}

// a text's sentences and lines, each as its words
function toSentenceWords(text: string): string[][] {
	return text
		.split(/[.!?\n]+/)
		.map(toWords)
		.filter((sentenceWords) => sentenceWords.length > 0)
}

// a sentence's words with the title's words taken out where the sentence says the whole title in a row
function toWordsWithoutTitle(sentenceWords: string[], titleWords: string[]): string[] {
	// a sentence that does not say the whole title keeps every word
	const titleIndex = sentenceWords.findIndex((_, i) =>
		titleWords.every((titleWord, titleWordIndex) => sentenceWords[i + titleWordIndex] === titleWord),
	)
	if (titleWords.length === 0 || titleIndex === -1) {
		return sentenceWords
	}
	return [...sentenceWords.slice(0, titleIndex), ...sentenceWords.slice(titleIndex + titleWords.length)]
}

// whether a sentence keeps enough of a page sentence's words in order to read it aloud with a word or two changed
function isNearCopy(carlSentence: string[], pageSentence: string[]): boolean {
	// sentences that share too few words skip the slower in-order count
	const carlWords = new Set(carlSentence)
	const sharedWordCount = pageSentence.filter((pageWord) => carlWords.has(pageWord)).length
	const minKeptWordCount = Math.max(NEAR_COPY_MIN_WORD_COUNT, Math.ceil(pageSentence.length * NEAR_COPY_WORD_SHARE))
	if (sharedWordCount < minKeptWordCount) {
		return false
	}
	return toInOrderWordCount(carlSentence, pageSentence) >= minKeptWordCount
}

// how many words a sentence Carl wrote shares with a page sentence in the same order, as the longest common
// subsequence of their words
function toInOrderWordCount(carlSentence: string[], pageSentence: string[]): number {
	// add Carl's words one at a time. each count is the in-order word count up to that page word
	let previousInOrderWordCounts = new Array<number>(pageSentence.length + 1).fill(0)
	for (const carlWord of carlSentence) {
		const currentInOrderWordCounts = [0]
		for (let i = 0; i < pageSentence.length; i++) {
			currentInOrderWordCounts.push(
				carlWord === pageSentence[i]
					? (previousInOrderWordCounts[i] ?? 0) + 1
					: Math.max(previousInOrderWordCounts[i + 1] ?? 0, currentInOrderWordCounts[i] ?? 0),
			)
		}
		previousInOrderWordCounts = currentInOrderWordCounts
	}
	return previousInOrderWordCounts[pageSentence.length] ?? 0
}
