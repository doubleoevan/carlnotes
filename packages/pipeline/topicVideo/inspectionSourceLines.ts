// the lines of an Inspection Finding that a code still shows, read from its file at the pinned commit and cut to the
// still's width. a Security or Performance still redacts secret values
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { type LineRange, toShownLines } from "@carlnotes/contracts/inspectionFindings"
import type { InspectionFindingType } from "@carlnotes/contracts/inspections"
import { isPlainWordSecret } from "../inspections/namedSecrets"
import { findSecretValues, maskPlainWords, toRedactedSecret } from "../inspections/secretValues"

// a shown line keeps at most this many characters
const MAX_SOURCE_LINE_CHARS = 200

// each quoted string on a hardcoded secret's focus line, read whole so one string's closing quote never opens another,
// or the value of a whole-line setting such as NAME=value or name: value, and the fewest characters a literal needs to
// count as the secret, as the secret text pass counts a named one. an escape and any other character never overlap, so
// a run of backslashes is read once
const SECRET_LITERAL_PATTERN = /(["'`])((?:\\.|(?!\1)[^\\])*)\1|^\s*[\w.-]+\s*[:=]\s*([^\s"'`#]+)\s*$/g
const MIN_SECRET_LITERAL_CHARS = 6

// the lines a code still shows: the first one's line number in its file, and each line cut to 200 characters
export type InspectionSourceLines = { startLine: number; focusSourceLine?: number; lines: string[] }

// the file's path and text at the pinned commit, the finding's line range with its focus line, and its kind and type.
// the path, the kind and the type decide which values a Security or Performance still redacts
type ToInspectionSourceLinesOptions = LineRange & {
	filePath?: string
	fileText: string
	focusSourceLine: number
	inspectionKind?: InspectionKind
	findingType?: InspectionFindingType
}

// the shown lines, the file's path and text, the finding's focus line, and the finding's type
type ToRedactedSourceLinesOptions = {
	sourceLines: string[]
	filePath?: string
	fileText: string
	focusLine: string
	findingType?: InspectionFindingType
}

/**
 * Returns the lines of a file that an Inspection Finding's code still shows: the 7 before its focus line, that line,
 * and the 7 after, in a window that shifts to stay inside the finding's range. A range of fewer than 15 lines shows
 * whole. Performance and Security lines show each secret value redacted and every other character as it is.
 */
export function toInspectionSourceLines({
	filePath,
	fileText,
	startLine,
	endLine,
	focusSourceLine,
	inspectionKind,
	findingType,
}: ToInspectionSourceLinesOptions): InspectionSourceLines {
	// the window of the finding's range, read from the file's lines, which count from 1
	const shownSourceLines = toShownLines({ startLine, endLine, focusLine: focusSourceLine })
	const allSourceLines = fileText.split(/\r?\n/)
	const windowSourceLines = allSourceLines.slice(shownSourceLines.startLine - 1, shownSourceLines.endLine)

	// a Security or Performance still redacts before the cut, so the cut never leaves part of a secret value
	const focusLine = allSourceLines[focusSourceLine - 1] ?? ""
	const sourceLines =
		inspectionKind === "security" || inspectionKind === "performance"
			? toRedactedSourceLines({ sourceLines: windowSourceLines, filePath, fileText, focusLine, findingType })
			: windowSourceLines
	return { startLine: shownSourceLines.startLine, focusSourceLine, lines: sourceLines.map(toCutSourceLine) }
}

/**
 * Returns a line cut to 200 characters, by characters, so a cut never splits an emoji.
 */
export function toCutSourceLine(sourceLine: string): string {
	return Array.from(sourceLine).slice(0, MAX_SOURCE_LINE_CHARS).join("")
}

// a Security or Performance still's lines with each secret value redacted: a hardcoded secret's own literal on its focus line, and
// every key, token or password the secret text pass finds in the file. a value that runs across lines, such as a
// private key block, is redacted on each of its lines, so the still keeps its line numbers
function toRedactedSourceLines({
	sourceLines,
	filePath,
	fileText,
	focusLine,
	findingType,
}: ToRedactedSourceLinesOptions): string[] {
	// the hardcoded secret's own literal, then the values the secret text pass finds
	const secretLiterals =
		findingType === "hardcodedSecret"
			? Array.from(
					focusLine.matchAll(SECRET_LITERAL_PATTERN),
					(literalMatch) => literalMatch[2] ?? literalMatch[3] ?? "",
				).filter((secretLiteral) => secretLiteral.length >= MIN_SECRET_LITERAL_CHARS)
			: []
	const secretValues = [...secretLiterals, ...findSecretValues(fileText, filePath)]

	// each line of each value with the whole value's redacted form, the longest first, so a value inside another never
	// leaves part of the longer one. a value that is a word counts only where it is no part of a longer word
	const plainWords = secretValues.filter(isPlainWordSecret)
	const lineRedactions = secretValues
		.filter((secretValue) => !isPlainWordSecret(secretValue))
		.flatMap((secretValue) =>
			secretValue
				.split(/\r?\n/)
				.map((valueLine) => valueLine.trim())
				.filter(Boolean)
				.map((valueLine) => ({ valueLine, redactedValue: toRedactedSecret(secretValue) })),
		)
		.sort((firstRedaction, secondRedaction) => secondRedaction.valueLine.length - firstRedaction.valueLine.length)
	return sourceLines.map((sourceLine) => {
		const lineWithoutCredentials = lineRedactions.reduce(
			(redactedLine, { valueLine, redactedValue }) => redactedLine.split(valueLine).join(redactedValue),
			sourceLine,
		)
		return maskPlainWords(lineWithoutCredentials, plainWords)
	})
}
