// an inspection topic video's code stills: the lines of an Inspection Finding that a still shows, read from its file at
// the pinned commit, and the still of those lines or of the finding's fix sketch, highlighted by Shiki and drawn as text
// in the code font, with the lower third that names what the still shows

import { extname } from "node:path"
import { type LineRange, toShownLines } from "@carlnotes/contracts/inspections"
import { withTimeLimit } from "@carlnotes/contracts/time"
import { darkRoast } from "@carlnotes/nightshift/colors"
import { type BundledLanguage, bundledLanguages, codeToTokens, type ThemeRegistration } from "shiki"
import { type CardElement, CODE_FONT_FAMILY, toCardElementPng } from "../cardElementPng"
import { ESPRESSO, type LowerThirdText, VIDEO_HEIGHT, VIDEO_WIDTH } from "./videoFrames"

// a shown line keeps at most this many characters, and a tab shows as this many spaces
const MAX_SOURCE_LINE_CHARS = 200
const TAB_SPACES = "  "

// how long Shiki may take to highlight a still's lines before they show as plain text
const HIGHLIGHT_TIME_LIMIT_MS = 2_000

// the code sits inside this box on the film's frame, clear of the lower third at the bottom left
const CODE_AREA = { left: 56, top: 32, width: VIDEO_WIDTH - 112, height: 540 }

// IBM Plex Mono is 0.6 em wide. Keep the same font size on every page of an excerpt.
const MIN_CODE_FONT_SIZE = 26
const MAX_CODE_FONT_SIZE = 36
const CODE_CHAR_WIDTH_PER_FONT_SIZE = 0.6
const CODE_ROW_HEIGHT_RATIO = 1.45

// the colors of plain code and of a line number
const PLAIN_CODE_COLOR = darkRoast.heroForeground
const SOURCE_LINE_NUMBER_COLOR = darkRoast.mutedForeground

// the code theme: the Nightshift syntax colors that a Topic Post's code block shows, by TextMate scope
const CODE_THEME: ThemeRegistration = {
	name: "nightshift-dark-roast",
	type: "dark",
	fg: PLAIN_CODE_COLOR,
	bg: ESPRESSO,
	tokenColors: [
		{ scope: ["comment", "punctuation.definition.comment"], settings: { foreground: darkRoast.syntaxComment } },
		{ scope: ["keyword", "storage"], settings: { foreground: darkRoast.syntaxKeyword } },
		{ scope: ["keyword.operator"], settings: { foreground: PLAIN_CODE_COLOR } },
		{ scope: ["string", "punctuation.definition.string"], settings: { foreground: darkRoast.syntaxString } },
		{ scope: ["constant.numeric", "constant.language"], settings: { foreground: darkRoast.syntaxNumber } },
		{
			scope: ["entity.name.function", "entity.name.type", "entity.name.class", "support.function", "support.type"],
			settings: { foreground: darkRoast.syntaxFunction },
		},
	],
}

// the lines a code still shows: the first one's line number in its file, and each line cut to 200 characters
export type InspectionSourceLines = { startLine: number; focusSourceLine?: number; lines: string[] }

// a code still at the film's size, and the lower third that shows over it
export type InspectionCodeStill = { stillPng: Uint8Array; lowerThirdText: LowerThirdText }

// one run of characters in one color
type CodeToken = { content: string; color: string }

// the file's text at the pinned commit, and the finding's line range with its focus line
type ToInspectionSourceLinesOptions = LineRange & { fileText: string; focusSourceLine: number }

// the file the lines come from, and the lines
type DrawInspectionCodeStillsOptions = { filePath: string; sourceLines: InspectionSourceLines }

// the finding's file, and its fix sketch's text
type DrawInspectionFixSketchStillsOptions = { filePath: string; fixSketch: string }

// the file the lines come from, the lines, the line number of the first one if the still shows numbers
type DrawCodePagesOptions = {
	filePath: string
	sourceLines: string[]
	startLine: number | null
	focusSourceLine?: number
}

/**
 * Returns the lines of a file that an Inspection Finding's code still shows: the 7 before its focus line, that line, and
 * the 7 after, in a window that shifts to stay inside the finding's range. A range of fewer than 15 lines shows whole.
 */
export function toInspectionSourceLines({
	fileText,
	startLine,
	endLine,
	focusSourceLine,
}: ToInspectionSourceLinesOptions): InspectionSourceLines {
	// the window of the finding's range, read from the file's lines, which count from 1
	const shownSourceLines = toShownLines({ startLine, endLine, focusLine: focusSourceLine })
	const allSourceLines = fileText.split(/\r?\n/)
	const sourceLines = allSourceLines
		.slice(shownSourceLines.startLine - 1, shownSourceLines.endLine)
		.map(toCutSourceLine)
	return { startLine: shownSourceLines.startLine, focusSourceLine, lines: sourceLines }
}

// Draw the selected source window in order. Each page names only the lines on that page.
export async function drawInspectionCodeStills({
	filePath,
	sourceLines: { lines: sourceLines, startLine, focusSourceLine },
}: DrawInspectionCodeStillsOptions): Promise<InspectionCodeStill[]> {
	return drawCodePages({ filePath, sourceLines, startLine, focusSourceLine })
}

// A sketch has no source numbers. Keep its file name on every page.
export async function drawInspectionFixSketchStills({
	filePath,
	fixSketch,
}: DrawInspectionFixSketchStillsOptions): Promise<InspectionCodeStill[]> {
	return drawCodePages({ filePath, sourceLines: fixSketch.split(/\r?\n/).map(toCutSourceLine), startLine: null })
}

// a line cut to 200 characters, by characters, so a cut never splits an emoji
function toCutSourceLine(sourceLine: string): string {
	return Array.from(sourceLine).slice(0, MAX_SOURCE_LINE_CHARS).join("")
}

type CodeRow = { tokens: CodeToken[]; isFocusSourceLine: boolean }
type CodePage = { firstSourceLineIndex: number; lastSourceLineIndex: number; rows: CodeRow[] }

// Prefer a break before a chained call or between words. Split long literals by code point.
function toCodeRowEnd(characters: { text: string }[], offset: number, limit: number): number {
	const end = offset + limit
	if (end >= characters.length) {
		return characters.length
	}

	// Avoid a short row when the line opens with a long identifier.
	for (let i = end; i > offset + limit * 0.6; i--) {
		if (characters[i]?.text === "." || /[\s,]/.test(characters[i - 1]?.text ?? "")) {
			return i
		}
	}
	return end
}

// Wrap after highlighting so multiline comments and strings keep their colors across pages.
function wrapSourceLine(tokens: CodeToken[], columns: number): CodeToken[][] {
	// Keep the syntax color attached to each character as the line wraps.
	const characters = tokens.flatMap(({ content, color }) => Array.from(content, (text) => ({ text, color })))
	const leadingSpaces = characters.findIndex(({ text }) => text !== " ")
	const continuation = " ".repeat(Math.min(8, Math.max(0, leadingSpaces) + 2))
	const rows: CodeToken[][] = []
	let offset = 0
	do {
		// A hanging indent distinguishes the rest of this statement from a new line.
		const indent = offset === 0 ? "" : continuation
		const end = toCodeRowEnd(characters, offset, columns - indent.length)

		// Merge adjacent characters of the same color into a single span.
		const row: CodeToken[] = [{ content: indent, color: PLAIN_CODE_COLOR }]
		for (const { text, color } of characters.slice(offset, end)) {
			const previous = row.at(-1)
			if (previous?.color === color) {
				previous.content += text
			} else {
				row.push({ content: text, color })
			}
		}
		rows.push(row)
		offset = end
	} while (offset < characters.length)
	return rows
}

// When two pages fit, favor a blank line or a new block near the middle over cutting inside a statement.
function toCodePageBreakIndex(
	tokenRows: CodeToken[][],
	wrappedSourceLines: CodeToken[][][],
	maxRows: number,
): number | undefined {
	const total = wrappedSourceLines.reduce((sum, rows) => sum + rows.length, 0)
	if (total <= maxRows || total > maxRows * 2) {
		return
	}

	// Only consider breaks where both sides fit. Prefer less indentation and keep a closing brace with its block.
	const sourceLines = tokenRows.map((tokens) => tokens.map((token) => token.content).join(""))
	let firstPageRows = 0
	let bestScore = Number.POSITIVE_INFINITY
	let codePageBreakIndex: number | undefined
	for (const [index, rows] of wrappedSourceLines.entries()) {
		firstPageRows += rows.length
		if (firstPageRows > maxRows || total - firstPageRows > maxRows) {
			continue
		}

		// Keep comments with the following code and favor a break after a blank line.
		const previousSourceLine = sourceLines[index]?.trim() ?? ""
		const nextSourceLine = sourceLines[index + 1] ?? ""
		const indent = nextSourceLine.length - nextSourceLine.trimStart().length
		const isAwkwardBreak = /^(\/\/|#)/.test(previousSourceLine) || /^\s*($|[})\].])/.test(nextSourceLine)
		const score =
			Math.abs(total / 2 - firstPageRows) + indent + (isAwkwardBreak ? maxRows : 0) - (previousSourceLine ? 0 : maxRows)
		if (score < bestScore) {
			bestScore = score
			codePageBreakIndex = index + 1
		}
	}
	return codePageBreakIndex
}

// Every wrapped row shares the source line's weight. Only its first row shows the number.
function toCodeRows(
	rows: CodeToken[][],
	gutter: number,
	sourceLineNumber: number | null,
	focusSourceLine?: number,
): CodeRow[] {
	const isFocusSourceLine = sourceLineNumber === focusSourceLine
	const color = isFocusSourceLine ? darkRoast.primary : SOURCE_LINE_NUMBER_COLOR
	return rows.map((row, index) => {
		const sourceLineLabel = index === 0 && sourceLineNumber !== null ? String(sourceLineNumber) : ""
		const content = gutter ? `${sourceLineLabel.padStart(gutter - 2)}  ` : ""
		return { tokens: [{ content, color }, ...row], isFocusSourceLine }
	})
}

// Keep all rows of a source line together and number only its first row.
function toCodePages(
	tokenRows: CodeToken[][],
	{ startLine, focusSourceLine }: DrawCodePagesOptions,
	fontSize: number,
): CodePage[] {
	// Reserve a fixed gutter across every page, including a jump from two digits to three.
	const gutter = startLine === null ? 0 : String(startLine + tokenRows.length - 1).length + 2
	const columns = Math.floor(CODE_AREA.width / (fontSize * CODE_CHAR_WIDTH_PER_FONT_SIZE)) - gutter
	const maxRows = Math.floor(CODE_AREA.height / Math.round(fontSize * CODE_ROW_HEIGHT_RATIO))
	const wrappedSourceLines = tokenRows.map((tokens) => wrapSourceLine(tokens, columns))
	const codePageBreakIndex = toCodePageBreakIndex(tokenRows, wrappedSourceLines, maxRows)
	const pages: CodePage[] = []
	for (const [index, rows] of wrappedSourceLines.entries()) {
		// Start another page before the line would run into the caption.
		let page = pages.at(-1)
		if (!page || index === codePageBreakIndex || page.rows.length + rows.length > maxRows) {
			page = { firstSourceLineIndex: index, lastSourceLineIndex: index, rows: [] }
			pages.push(page)
		}

		// Keep the absolute file line number across page turns.
		page.lastSourceLineIndex = index
		const sourceLineNumber = startLine === null ? null : startLine + index
		page.rows.push(...toCodeRows(rows, gutter, sourceLineNumber, focusSourceLine))
	}
	return pages
}

// Prefer large type. For a dense excerpt, try to keep the narration to two pages without dropping lines.
async function drawCodePages(options: DrawCodePagesOptions): Promise<InspectionCodeStill[]> {
	// The same source window and syntax colors carry across every page.
	const { filePath, sourceLines, startLine } = options
	const tokenRows = await toCodeTokenRows(
		sourceLines.map((sourceLine) => sourceLine.replaceAll("\t", TAB_SPACES)),
		filePath,
	)
	let fontSize = MAX_CODE_FONT_SIZE
	let pages = toCodePages(tokenRows, options, fontSize)
	while (
		fontSize > MIN_CODE_FONT_SIZE &&
		(pages.length > 2 ||
			pages.some((page) => page.rows.length * Math.round(fontSize * CODE_ROW_HEIGHT_RATIO) > CODE_AREA.height))
	) {
		fontSize -= 2
		pages = toCodePages(tokenRows, options, fontSize)
	}

	// Draw one page at a time to keep the renderer's memory bounded.
	const stills: InspectionCodeStill[] = []
	for (const page of pages) {
		const rowHeight = Math.round(fontSize * CODE_ROW_HEIGHT_RATIO)
		const rowElements = page.rows.map((row) => toCodeRowElement(row, rowHeight))
		const cardElement = toCodeFrameElement({ rowElements, fontSize })
		const stillPng = await toCardElementPng({ cardElement, width: VIDEO_WIDTH, height: VIDEO_HEIGHT })
		const firstSourceLine = (startLine ?? 0) + page.firstSourceLineIndex
		const lastSourceLine = (startLine ?? 0) + page.lastSourceLineIndex
		const lowerThirdText =
			startLine === null
				? { title: "Sketch", detail: filePath }
				: {
						title: filePath,
						detail:
							firstSourceLine === lastSourceLine
								? `Line ${firstSourceLine}`
								: `Lines ${firstSourceLine} to ${lastSourceLine}`,
					}
		stills.push({ stillPng, lowerThirdText })
	}
	return stills
}

// the lines' tokens in the code theme's colors, or each line as plain text if Shiki throws or passes its time limit
async function toCodeTokenRows(sourceLines: string[], filePath: string): Promise<CodeToken[][]> {
	// the language a file's extension names, or plain text for one Shiki does not know
	const extension = extname(filePath).slice(1).toLowerCase()
	const language = isBundledLanguage(extension) ? extension : "text"

	// highlight the lines as one block, so a token that spans lines is read whole
	try {
		const tokensResult = await withTimeLimit({
			work: codeToTokens(sourceLines.join("\n"), { lang: language, theme: CODE_THEME }),
			timeLimitMs: HIGHLIGHT_TIME_LIMIT_MS,
			toError: () => new Error(`the code still's lines were not highlighted within ${HIGHLIGHT_TIME_LIMIT_MS} ms`),
		})
		return tokensResult.tokens.map((tokens) =>
			tokens.map((token) => ({ content: token.content, color: token.color ?? PLAIN_CODE_COLOR })),
		)
	} catch {
		return sourceLines.map((sourceLine) => [{ content: sourceLine, color: PLAIN_CODE_COLOR }])
	}
}

// whether Shiki bundles a language of this name or alias
function isBundledLanguage(languageName: string): languageName is BundledLanguage {
	return Object.hasOwn(bundledLanguages, languageName)
}

// one line as a row of colored spans that keep their spaces and never wrap
function toCodeRowElement({ tokens, isFocusSourceLine }: CodeRow, rowHeight: number): CardElement {
	// each token as a span of its own color. an empty token draws nothing
	const spanElements = tokens
		.filter((token) => token.content.length > 0)
		.map((token) => ({
			type: "span",
			props: { style: { color: token.color, whiteSpace: "pre", flexShrink: 0 }, children: token.content },
		}))
	return {
		type: "div",
		props: {
			style: { display: "flex", height: rowHeight, fontWeight: isFocusSourceLine ? 600 : 400, whiteSpace: "pre" },
			children: spanElements,
		},
	}
}

// the rows and the font size to draw them in
type ToCodeFrameElementOptions = { rowElements: CardElement[]; fontSize: number }

// the frame: espresso, with the rows centered down the code area and cut at its right edge
function toCodeFrameElement({ rowElements, fontSize }: ToCodeFrameElementOptions): CardElement {
	// the code area, which clips a row longer than the frame
	const codeAreaElement: CardElement = {
		type: "div",
		props: {
			style: {
				display: "flex",
				flexDirection: "column",
				justifyContent: "center",
				position: "absolute",
				left: CODE_AREA.left,
				top: CODE_AREA.top,
				width: CODE_AREA.width,
				height: CODE_AREA.height,
				overflow: "hidden",
				fontFamily: CODE_FONT_FAMILY,
				fontSize,
				color: PLAIN_CODE_COLOR,
			},
			children: rowElements,
		},
	}
	return {
		type: "div",
		props: {
			style: { display: "flex", width: "100%", height: "100%", backgroundColor: ESPRESSO },
			children: [codeAreaElement],
		},
	}
}
