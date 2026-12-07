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
const MAX_CODE_LINE_CHARS = 200
const TAB_SPACES = "    "

// how long Shiki may take to highlight a still's lines before they show as plain text
const HIGHLIGHT_TIME_LIMIT_MS = 2_000

// the code sits inside this box on the film's frame, clear of the lower third at the bottom left
const CODE_AREA = { left: 56, top: 32, width: VIDEO_WIDTH - 112, height: 540 }

// the code font's size range. a still's longest row sets its size, and a row longer than the smallest size fits is cut
// at the frame's edge. every character of the code font is 0.6 of its size wide
const MIN_CODE_FONT_SIZE = 16
const MAX_CODE_FONT_SIZE = 24
const CODE_CHAR_WIDTH_PER_FONT_SIZE = 0.6
const CODE_LINE_HEIGHT = 1.45

// the colors of plain code and of a line number
const PLAIN_CODE_COLOR = darkRoast.foreground
const LINE_NUMBER_COLOR = darkRoast.heroMuted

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
export type InspectionCodeLines = { startLine: number; lines: string[] }

// a code still at the film's size, and the lower third that shows over it
export type InspectionCodeStill = { stillPng: Uint8Array; lowerThirdText: LowerThirdText }

// one run of characters in one color
type CodeToken = { content: string; color: string }

// the file's text at the pinned commit, and the finding's line range with its focus line
type ToInspectionCodeLinesOptions = LineRange & { fileText: string; focusLine: number }

// the file the lines come from, and the lines
type DrawInspectionCodeStillOptions = { filePath: string; codeLines: InspectionCodeLines }

// the finding's file, and its fix sketch's text
type DrawInspectionSketchStillOptions = { filePath: string; fixSketch: string }

// the file the lines come from, the lines, the line number of the first one if the still shows numbers, and the lower
// third
type DrawCodeStillOptions = {
	filePath: string
	lines: string[]
	startLine: number | null
	lowerThirdText: LowerThirdText
}

/**
 * Returns the lines of a file that an Inspection Finding's code still shows: the 7 before its focus line, that line, and
 * the 7 after, in a window that shifts to stay inside the finding's range. A range of fewer than 15 lines shows whole.
 */
export function toInspectionCodeLines({
	fileText,
	startLine,
	endLine,
	focusLine,
}: ToInspectionCodeLinesOptions): InspectionCodeLines {
	// the window of the finding's range, read from the file's lines, which count from 1
	const shownLines = toShownLines({ startLine, endLine, focusLine })
	const fileLines = fileText.split(/\r?\n/)
	const lines = fileLines.slice(shownLines.startLine - 1, shownLines.endLine).map(toCutCodeLine)
	return { startLine: shownLines.startLine, lines }
}

/**
 * Draws the code still of a finding's lines, with their line numbers, under a lower third of the file path and the
 * shown lines.
 */
export function drawInspectionCodeStill({
	filePath,
	codeLines,
}: DrawInspectionCodeStillOptions): Promise<InspectionCodeStill> {
	// the lower third names the lines shown, never the finding's whole range
	const endLine = codeLines.startLine + codeLines.lines.length - 1
	const lineRangeText =
		codeLines.startLine === endLine ? `Line ${endLine}` : `Lines ${codeLines.startLine} to ${endLine}`
	return drawCodeStill({
		filePath,
		lines: codeLines.lines,
		startLine: codeLines.startLine,
		lowerThirdText: { title: filePath, detail: lineRangeText },
	})
}

/**
 * Draws the still of a finding's fix sketch, with no line numbers, under a lower third of "Sketch" and the file path.
 */
export function drawInspectionSketchStill({
	filePath,
	fixSketch,
}: DrawInspectionSketchStillOptions): Promise<InspectionCodeStill> {
	return drawCodeStill({
		filePath,
		lines: fixSketch.split(/\r?\n/).map(toCutCodeLine),
		startLine: null,
		lowerThirdText: { title: "Sketch", detail: filePath },
	})
}

// a line cut to 200 characters, by characters, so a cut never splits an emoji
function toCutCodeLine(line: string): string {
	return Array.from(line).slice(0, MAX_CODE_LINE_CHARS).join("")
}

// draw the rows of highlighted lines, each after its line number if the still shows numbers
async function drawCodeStill({
	filePath,
	lines,
	startLine,
	lowerThirdText,
}: DrawCodeStillOptions): Promise<InspectionCodeStill> {
	// each line's tokens, with tabs shown as spaces
	const shownLines = lines.map((line) => line.replaceAll("\t", TAB_SPACES))
	const tokenRows = await toCodeTokenRows(shownLines, filePath)

	// each line number padded to the widest, with two spaces after it
	const lastLineNumberText = startLine === null ? "" : String(startLine + lines.length - 1)
	const toLineNumberText = (i: number): string =>
		startLine === null ? "" : `${String(startLine + i).padStart(lastLineNumberText.length)}  `

	// the font size that fits the longest row across the code area, within the size range
	const longestRowLength = Math.max(1, ...shownLines.map((line, i) => toLineNumberText(i).length + line.length))
	const fittingFontSize = Math.floor(CODE_AREA.width / (longestRowLength * CODE_CHAR_WIDTH_PER_FONT_SIZE))
	const fontSize = Math.min(MAX_CODE_FONT_SIZE, Math.max(MIN_CODE_FONT_SIZE, fittingFontSize))

	// one row of colored spans for each line, in the code font
	const rowElements = tokenRows.map((tokens, i) =>
		toCodeRowElement({
			tokens: [{ content: toLineNumberText(i), color: LINE_NUMBER_COLOR }, ...tokens],
			rowHeight: Math.round(fontSize * CODE_LINE_HEIGHT),
		}),
	)
	const frameElement = toCodeFrameElement({ rowElements, fontSize })
	const stillPng = await toCardElementPng({ cardElement: frameElement, width: VIDEO_WIDTH, height: VIDEO_HEIGHT })
	return { stillPng, lowerThirdText }
}

// the lines' tokens in the code theme's colors, or each line as plain text if Shiki throws or passes its time limit
async function toCodeTokenRows(lines: string[], filePath: string): Promise<CodeToken[][]> {
	// the language a file's extension names, or plain text for one Shiki does not know
	const extension = extname(filePath).slice(1).toLowerCase()
	const language = isBundledLanguage(extension) ? extension : "text"

	// highlight the lines as one block, so a token that spans lines is read whole
	try {
		const tokensResult = await withTimeLimit({
			work: codeToTokens(lines.join("\n"), { lang: language, theme: CODE_THEME }),
			timeLimitMs: HIGHLIGHT_TIME_LIMIT_MS,
			toError: () => new Error(`the code still's lines were not highlighted within ${HIGHLIGHT_TIME_LIMIT_MS} ms`),
		})
		return tokensResult.tokens.map((tokens) =>
			tokens.map((token) => ({ content: token.content, color: token.color ?? PLAIN_CODE_COLOR })),
		)
	} catch {
		return lines.map((line) => [{ content: line, color: PLAIN_CODE_COLOR }])
	}
}

// whether Shiki bundles a language of this name or alias
function isBundledLanguage(languageName: string): languageName is BundledLanguage {
	return Object.hasOwn(bundledLanguages, languageName)
}

// a row's tokens and its height in pixels
type ToCodeRowElementOptions = { tokens: CodeToken[]; rowHeight: number }

// one line as a row of colored spans that keep their spaces and never wrap
function toCodeRowElement({ tokens, rowHeight }: ToCodeRowElementOptions): CardElement {
	// each token as a span of its own color. an empty token draws nothing
	const spanElements = tokens
		.filter((token) => token.content.length > 0)
		.map((token) => ({
			type: "span",
			props: { style: { color: token.color, whiteSpace: "pre", flexShrink: 0 }, children: token.content },
		}))
	return {
		type: "div",
		props: { style: { display: "flex", height: rowHeight, whiteSpace: "pre" }, children: spanElements },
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
