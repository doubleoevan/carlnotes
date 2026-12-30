// the code highlighter a chat reply's code blocks are colored with: highlight.js in the languages a Topic Post's code
// block offers, loaded with the first code block to color, and each run's highlight.js classes, which the reply's code
// block colors read
import { type CodeBlockLanguage, toCodeBlockLanguage } from "@carlnotes/contracts/codeBlockLanguages"

// a code block's lines of runs, each colored run with its highlight.js classes in place of the renderer's own
type CodeBlockHighlight = { tokens: { content: string; htmlAttrs?: Record<string, string> }[][] }

// the highlighter module once loaded, and its load while under way
type CodeBlockColors = typeof import("@carlnotes/core/lib/codeBlockColors")
let codeBlockColors: CodeBlockColors | null = null
let codeBlockColorsLoad: Promise<CodeBlockColors> | null = null

/**
 * Returns a code block's colored lines once the highlighter has loaded. The first block returns null, loads the
 * highlighter, and calls back with its lines. A language off the list, or a failed load, leaves the block plain.
 */
export function toCodeBlockHighlight(
	{ code, language }: { code: string; language: string },
	callback?: (codeBlockHighlight: CodeBlockHighlight) => void,
): CodeBlockHighlight | null {
	// a language off the list keeps its plain text, and a loaded highlighter colors the block at once
	const codeBlockLanguage = toCodeBlockLanguage(language)
	if (!codeBlockLanguage) {
		return null
	}
	if (codeBlockColors) {
		return toCodeBlockHighlightOf(codeBlockColors, code, codeBlockLanguage)
	}

	// the first block loads the highlighter and is colored once it arrives. a failed load leaves the block plain, and
	// the next block tries again
	codeBlockColorsLoad ??= import("@carlnotes/core/lib/codeBlockColors")

	// color the block once the highlighter arrives, or let the next block load it again
	codeBlockColorsLoad
		.then((loadedCodeBlockColors) => {
			codeBlockColors = loadedCodeBlockColors
			callback?.(toCodeBlockHighlightOf(loadedCodeBlockColors, code, codeBlockLanguage))
		})
		.catch(() => {
			codeBlockColorsLoad = null
		})

	// the block is plain until then
	return null
}

// a block's lines of runs from the loaded highlighter, each colored run with its classes
function toCodeBlockHighlightOf(
	loadedCodeBlockColors: CodeBlockColors,
	code: string,
	language: CodeBlockLanguage,
): CodeBlockHighlight {
	return {
		tokens: loadedCodeBlockColors
			.toCodeBlockTokenLines(code, language)
			.map((line) =>
				line.map(({ content, className }) => (className ? { content, htmlAttrs: { className } } : { content })),
			),
	}
}
