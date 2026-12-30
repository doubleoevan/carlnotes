// share the grammars, language guesses and token boundaries across the web and native readers
import { type CodeBlockLanguage, isCodeBlockLanguage } from "@carlnotes/contracts/codeBlockLanguages"
import type { ColorName } from "@carlnotes/nightshift/colors"
import highlightJs from "highlight.js/lib/core"
import bash from "highlight.js/lib/languages/bash"
import css from "highlight.js/lib/languages/css"
import go from "highlight.js/lib/languages/go"
import java from "highlight.js/lib/languages/java"
import javascript from "highlight.js/lib/languages/javascript"
import json from "highlight.js/lib/languages/json"
import markdown from "highlight.js/lib/languages/markdown"
import python from "highlight.js/lib/languages/python"
import rust from "highlight.js/lib/languages/rust"
import sql from "highlight.js/lib/languages/sql"
import typescript from "highlight.js/lib/languages/typescript"
import xml from "highlight.js/lib/languages/xml"
import yaml from "highlight.js/lib/languages/yaml"

// each language a code block may store, by its grammar. highlight.js names html's grammar xml
const LANGUAGE_GRAMMARS: Record<CodeBlockLanguage, Parameters<typeof highlightJs.registerLanguage>[1]> = {
	bash,
	css,
	go,
	html: xml,
	java,
	javascript,
	json,
	markdown,
	python,
	rust,
	sql,
	typescript,
	yaml,
}
for (const [language, languageGrammar] of Object.entries(LANGUAGE_GRAMMARS)) {
	highlightJs.registerLanguage(language, languageGrammar)
}

// the languages a guess picks from, the more common in posts first, because a tie goes to the earlier one. TypeScript
// and JavaScript color the same code alike
const GUESSED_LANGUAGES: CodeBlockLanguage[] = [
	"javascript",
	"typescript",
	"python",
	"bash",
	"sql",
	"json",
	"html",
	"css",
	"yaml",
	"go",
	"java",
	"rust",
	"markdown",
]

// the least relevance a guess needs to color a block, which a line of SQL reaches and a sentence of prose does not
const GUESS_MIN_RELEVANCE = 3

// the most characters of a block a guess reads, from its start, so typing in a long block guesses once, and the
// guesses made so far by the code they read
const GUESS_SAMPLE_CHARS = 2000
const languageBySample = new Map<string, CodeBlockLanguage | null>()

/**
 * Returns the language a code block is colored in: the language it names, a guess from the start of its code if it
 * names none, or null for Plain text, a language off the list, or code that no guess fits well.
 */
export function toCodeBlockColorLanguage(code: string, language: string | null): CodeBlockLanguage | null {
	// a named language colors in it, and Plain text or a language off the list colors in none
	if (language !== null) {
		return isCodeBlockLanguage(language) ? language : null
	}

	// a guess is made once per sample of the code, and the guesses are cleared all at once past 500
	const codeSample = code.slice(0, GUESS_SAMPLE_CHARS)
	const cachedLanguage = languageBySample.get(codeSample)
	if (cachedLanguage !== undefined) {
		return cachedLanguage
	}
	if (languageBySample.size > 500) {
		languageBySample.clear()
	}

	// the guess counts only if its grammar matched enough of the sample
	const languageGuess = highlightJs.highlightAuto(codeSample, GUESSED_LANGUAGES)
	const guessedLanguage =
		languageGuess.language &&
		languageGuess.relevance >= GUESS_MIN_RELEVANCE &&
		isCodeBlockLanguage(languageGuess.language)
			? languageGuess.language
			: null
	// Cache unsuccessful guesses too so ordinary prose stays cheap to render.
	languageBySample.set(codeSample, guessedLanguage)
	return guessedLanguage
}

// an opening span, a closing span, or the text between them in highlight.js's html
const HIGHLIGHT_TOKEN_PATTERN = /(<span [^>]*>)|(<\/span>)|([^<]+)/g

/**
 * Returns a code block's code as highlighted html, one entry per line. highlight.js escapes the code, and each line
 * closes the spans still open at its end and opens them again at the next line's start.
 */
export function toColoredCodeLines(code: string, language: CodeBlockLanguage): string[] {
	// the highlighted html, the lines it splits into, and the spans open at the current point
	const { value: highlightedHtml } = highlightJs.highlight(code, { language, ignoreIllegals: true })
	const coloredLines: string[] = []
	const openSpans: string[] = []
	let coloredLine = ""
	for (const [, openSpan, closeSpan, escapedCode = ""] of highlightedHtml.matchAll(HIGHLIGHT_TOKEN_PATTERN)) {
		// an opening span starts on the current line
		if (openSpan) {
			openSpans.push(openSpan)
			coloredLine += openSpan
			continue
		}

		// a closing span ends the innermost open one
		if (closeSpan) {
			openSpans.pop()
			coloredLine += closeSpan
			continue
		}

		// each newline in the text ends a line inside the spans open at it
		const [firstLineText = "", ...remainingLines] = escapedCode.split("\n")
		coloredLine += firstLineText
		for (const nextLineText of remainingLines) {
			coloredLines.push(coloredLine + "</span>".repeat(openSpans.length))
			coloredLine = openSpans.join("") + nextLineText
		}
	}

	// the last line ends with the code
	return [...coloredLines, coloredLine]
}

// the escaped characters in highlight.js's html, by the character each one stands for
const HTML_ENTITY_PATTERN = /&(amp|lt|gt|quot|#x27);/g

/**
 * Returns the editor's coloring of a code block's code in its language or a guessed one: each highlighted run's class
 * names over its offsets in the code, or null for a block that keeps its plain text.
 */
export function toCodeBlockClassRanges(
	code: string,
	language: string | null,
): { from: number; to: number; className: string }[] | null {
	const colorLanguage = toCodeBlockColorLanguage(code, language)
	if (!colorLanguage) {
		return null
	}

	// the highlighted html, walked with the classes open at the current offset in the code
	const { value: highlightedHtml } = highlightJs.highlight(code, { language: colorLanguage, ignoreIllegals: true })
	const classRanges: { from: number; to: number; className: string }[] = []
	const openClassNames: string[] = []
	let codeOffset = 0
	for (const [, openSpan, closeSpan, escapedCode = ""] of highlightedHtml.matchAll(HIGHLIGHT_TOKEN_PATTERN)) {
		// a span opens or closes its classes
		if (openSpan) {
			openClassNames.push(/class="([^"]*)"/.exec(openSpan)?.[1] ?? "")
			continue
		}
		if (closeSpan) {
			openClassNames.pop()
			continue
		}

		// a run of text inside any span takes every class open at it
		const textLength = escapedCode.replace(HTML_ENTITY_PATTERN, "_").length
		if (openClassNames.length > 0) {
			classRanges.push({ from: codeOffset, to: codeOffset + textLength, className: openClassNames.join(" ") })
		}
		codeOffset += textLength
	}
	return classRanges
}

// a run of a code block's code, with the highlight.js classes open over it if any
type CodeBlockToken = { content: string; className?: string }

/**
 * Returns the original text in runs, including uncolored gaps and all line breaks.
 */
export function toCodeBlockTokens(code: string, language: string | null): CodeBlockToken[] {
	// split at the start and end of each highlighted range
	const codeTokens: CodeBlockToken[] = []
	let codeOffset = 0
	for (const { from, to, className } of toCodeBlockClassRanges(code, language) ?? []) {
		// the text before the run, then the run with its classes
		if (from > codeOffset) {
			codeTokens.push({ content: code.slice(codeOffset, from) })
		}
		codeTokens.push({ content: code.slice(from, to), className })
		codeOffset = to
	}

	// the text after the last run
	if (codeOffset < code.length) {
		codeTokens.push({ content: code.slice(codeOffset) })
	}
	return codeTokens
}

/**
 * Splits tokens into lines for chat, retaining the classes on multiline comments and strings.
 */
export function toCodeBlockTokenLines(code: string, language: CodeBlockLanguage): CodeBlockToken[][] {
	// split each run at its newlines
	const tokenLines: CodeBlockToken[][] = [[]]
	for (const codeToken of toCodeBlockTokens(code, language)) {
		codeToken.content.split("\n").forEach((lineText, i) => {
			// a newline starts the next line
			if (i > 0) {
				tokenLines.push([])
			}

			// a piece with text adds its run to the line
			if (lineText) {
				tokenLines.at(-1)?.push({ ...codeToken, content: lineText })
			}
		})
	}
	return tokenLines
}

// match each highlight.js scope to the Nightshift token used by the web reader's CSS
type SyntaxColor = Extract<ColorName, `syntax${string}`>
const colorByScope = new Map<string, SyntaxColor>()
const scopesByColor: Record<SyntaxColor, string[]> = {
	syntaxKeyword: ["keyword", "selector-tag", "name", "meta", "section"],
	syntaxString: ["string", "regexp", "symbol", "template-variable", "addition"],
	syntaxComment: ["comment", "quote", "deletion"],
	syntaxNumber: ["number", "literal", "bullet"],
	syntaxFunction: ["title", "built_in", "type", "attr", "attribute", "property", "selector-class", "selector-id"],
}
for (const syntaxColor of Object.keys(scopesByColor) as SyntaxColor[]) {
	for (const syntaxScope of scopesByColor[syntaxColor]) {
		colorByScope.set(`hljs-${syntaxScope}`, syntaxColor)
	}
}

/**
 * Resolves the innermost styled scope, inheriting the outer color through unstyled spans.
 */
export function toCodeBlockSyntaxColor(className?: string): SyntaxColor | undefined {
	return className
		?.split(" ")
		.map((syntaxScope) => colorByScope.get(syntaxScope))
		.findLast(Boolean)
}
