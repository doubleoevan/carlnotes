// Compare inert text only. The source reader can replace this detector without changing the review scope.
import { createHash } from "node:crypto"
import type { SnapshotFile } from "./snapshotStream"

// the limits and the token pattern that this clone search and the incremental clone search share
export const CLONE_WINDOW_TOKENS = 25
export const MAX_CLONE_WINDOWS = 100_000
const MAX_CLONE_PAIRS = 1000
export const CLONE_TOKEN = /[\p{L}_$][\p{L}\p{N}_$]*|\d+(?:\.\d+)?|[^\s]/gu

// the comments, the lines with a `#`, the opening tag of PHP and the blank lines before the first code of a file
const LEADING_COMMENTS_PATTERN = /^(?:\s+|<\?php\b|\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/)*/

// a using directive of C# with a plain name. a using statement of another language has a value
const USING_DIRECTIVE_PATTERN = /^[ \t]*(?:global[ \t]+)?using[ \t]+(?:static[ \t]+)?[\w.:]+[ \t]*;/gm

// a use statement with its list of names up to its semicolon, or up to the end of a line if it has none. PHP alone
// writes one with a backslash
const USE_STATEMENT_PATTERN = /^[ \t]*use\s[\w\s\\,{}]*(?:;|$)/gm

// a line of Ruby that loads one file or one gem by its written name
const REQUIRE_LINE_PATTERN = /^[ \t]*require(?:_relative)?[ \t(]+(["'])[^"'\n]*\1[ \t);]*$/gm

type CloneSpan = { path: string; line: number; endLine: number }
type ClonePair = { left: CloneSpan; right: CloneSpan }
export type InspectionClones = { pairs: ClonePair[]; complete: boolean }
type SourceToken = { text: string; line: number }
export type TokenOccurrence = { path: string; start: number; tokens: SourceToken[] }

/**
 * Returns the comments before the first code of a file, or an empty text.
 */
export function readLeadingComments(fileText: string): string {
	return LEADING_COMMENTS_PATTERN.exec(fileText)?.[0] ?? ""
}

/**
 * Returns the text that the search compares, with each line at its number. It leaves out the comments before the first
 * code, which mostly hold a license, and the imports of C#, PHP and Ruby. The classes of one application import the same
 * names in the same order and share no logic.
 */
export function toComparedText(fileText: string): string {
	const leadingComments = readLeadingComments(fileText)
	const codeText = fileText.slice(leadingComments.length)
	const textWithoutImports = withoutPhpImports(
		codeText.replace(USING_DIRECTIVE_PATTERN, "").replace(REQUIRE_LINE_PATTERN, ""),
	)
	return keepLineBreaks(leadingComments) + textWithoutImports
}

/**
 * Returns a text with no use statement of PHP and with its lines at their numbers.
 */
export function withoutPhpImports(fileText: string): string {
	return fileText.replace(USE_STATEMENT_PATTERN, (useStatement) =>
		useStatement.includes("\\") && useStatement.endsWith(";") ? keepLineBreaks(useStatement) : useStatement,
	)
}

// drop the text of each line, so that the lines below keep their numbers
function keepLineBreaks(removedText: string): string {
	return removedText.replace(/[^\n]+/g, "")
}

/**
 * Returns the tokens of a text with their lines and stops one token past the most that the search can index.
 */
export function lexicalTokens(fileText: string): SourceToken[] {
	const tokens: SourceToken[] = []
	for (const [lineIndex, sourceLine] of toComparedText(fileText).split("\n").entries()) {
		for (const [tokenText] of sourceLine.matchAll(CLONE_TOKEN)) {
			tokens.push({ text: tokenText, line: lineIndex + 1 })
			// Stop tokenizing once the bounded index cannot consume more.
			if (tokens.length > MAX_CLONE_WINDOWS + CLONE_WINDOW_TOKENS) {
				return tokens
			}
		}
	}
	return tokens
}

type ToVerifiedClonePairOptions = {
	priorOccurrence: TokenOccurrence
	currentOccurrence: TokenOccurrence
	matchingTokenCount: number
}

/**
 * Returns the pair of a match with enough equal tokens on at least five lines of each side, or undefined.
 */
export function toVerifiedClonePair({
	priorOccurrence,
	currentOccurrence,
	matchingTokenCount,
}: ToVerifiedClonePairOptions): ClonePair | undefined {
	if (matchingTokenCount < 2 * CLONE_WINDOW_TOKENS) {
		return
	}

	// check the lines of both sides
	const leftSpan = matchingSpan(priorOccurrence, matchingTokenCount)
	const rightSpan = matchingSpan(currentOccurrence, matchingTokenCount)
	return leftSpan && rightSpan ? { left: leftSpan, right: rightSpan } : undefined
}

// the lines of a match, or undefined if the match covers fewer than five lines
function matchingSpan(
	{ tokens, path: filePath, start: startTokenIndex }: TokenOccurrence,
	matchingTokenCount: number,
): CloneSpan | undefined {
	const lineNumbers = new Set(
		tokens.slice(startTokenIndex, startTokenIndex + matchingTokenCount).map((token) => token.line),
	)
	if (lineNumbers.size < 5) {
		return
	}
	return {
		path: filePath,
		line: tokens[startTokenIndex]?.line ?? 1,
		endLine: tokens[startTokenIndex + matchingTokenCount - 1]?.line ?? 1,
	}
}

/**
 * Returns the key of the window that starts at a token. Equal windows share one key.
 */
export function tokenWindowKey(tokens: SourceToken[], startTokenIndex: number): string {
	return createHash("sha256")
		.update(
			tokens
				.slice(startTokenIndex, startTokenIndex + CLONE_WINDOW_TOKENS)
				.map((token) => token.text)
				.join("\0"),
		)
		.digest("hex")
}

/**
 * Returns the files in the clone search's order. The search's limits then always keep the same pairs.
 */
export function toCloneSearchOrder(snapshotFiles: ReadonlyMap<string, string>): SnapshotFile[] {
	return [...snapshotFiles].sort(([firstPath], [secondPath]) => firstPath.localeCompare(secondPath))
}

/**
 * Finds the copies among files added one at a time in the search's order. The search keeps only its bounded index.
 */
export function createCloneFinder(): {
	addFile: (filePath: string, fileText: string) => void
	finish: () => InspectionClones
} {
	const cloneSearch: CloneSearch = { windows: new Map(), indexed: 0, compared: 0 }
	const clonePairs: ClonePair[] = []
	let isComplete = true
	return {
		addFile(filePath, fileText): void {
			isComplete = isComplete && indexCloneFile({ filePath, fileText, cloneSearch, clonePairs })

			// clear the windows of a search that its limits stopped. a stopped search reads no window
			if (!isComplete) {
				cloneSearch.windows.clear()
			}
		},
		finish: () => ({ pairs: clonePairs, complete: isComplete }),
	}
}

type IndexCloneFileOptions = {
	filePath: string
	fileText: string
	cloneSearch: CloneSearch
	clonePairs: ClonePair[]
}

function indexCloneFile({ filePath, fileText, cloneSearch, clonePairs }: IndexCloneFileOptions): boolean {
	// report a truncated token stream even when the last window is too short
	const tokens = lexicalTokens(fileText)
	if (tokens.length > MAX_CLONE_WINDOWS + CLONE_WINDOW_TOKENS) {
		return false
	}
	// retain every eligible startTokenIndex so a shorter or single-line prefix cannot hide a later pair
	let nextDisjointStart = 0
	for (let startTokenIndex = 0; startTokenIndex + 2 * CLONE_WINDOW_TOKENS <= tokens.length; startTokenIndex++) {
		if (++cloneSearch.indexed > MAX_CLONE_WINDOWS || clonePairs.length >= MAX_CLONE_PAIRS) {
			return false
		}
		const currentOccurrence = { path: filePath, tokens, start: startTokenIndex }
		const windowDigest = tokenWindowKey(tokens, startTokenIndex)
		const occurrences = cloneSearch.windows.get(windowDigest) ?? []
		// emit one lead for each verified disjoint span
		if (startTokenIndex >= nextDisjointStart) {
			const cloneMatch = matchCloneWindow({ cloneSearch, currentOccurrence, occurrences })
			if (cloneMatch === null) {
				return false
			}
			// keep the first qualifying match for this start
			if (cloneMatch) {
				clonePairs.push(cloneMatch.pair)
				nextDisjointStart = startTokenIndex + cloneMatch.length
			}
		}
		// retain the occurrence for later files, including starts inside an earlier pair
		occurrences.push(currentOccurrence)
		cloneSearch.windows.set(windowDigest, occurrences)
	}
	return true
}

type MatchCloneWindowOptions = {
	cloneSearch: CloneSearch
	currentOccurrence: TokenOccurrence
	occurrences: TokenOccurrence[]
}

function matchCloneWindow({
	cloneSearch,
	currentOccurrence,
	occurrences,
}: MatchCloneWindowOptions): { pair: ClonePair; length: number } | null | undefined {
	const { path: filePath, start: startTokenIndex, tokens } = currentOccurrence
	for (const priorOccurrence of occurrences) {
		// bound comparisons on repeated tokens, including overlapping starts in a single file
		const tokenLimit = matchLimit(priorOccurrence, filePath, startTokenIndex, tokens.length)
		const matchingTokenCount = matchingTokens(priorOccurrence, tokens, startTokenIndex, tokenLimit)
		cloneSearch.compared += matchingTokenCount + 1
		if (cloneSearch.compared > MAX_CLONE_WINDOWS) {
			return null
		}
		// accept the first verified pair and go on past a short prefix
		const clonePair = toVerifiedClonePair({ priorOccurrence, currentOccurrence, matchingTokenCount })
		if (clonePair) {
			return { pair: clonePair, length: matchingTokenCount }
		}
	}
}

/**
 * Returns how many tokens in a row equal an earlier occurrence's, up to the limit.
 */
export function matchingTokens(
	priorOccurrence: TokenOccurrence,
	tokens: SourceToken[],
	startTokenIndex: number,
	tokenLimit: number,
): number {
	let matchingTokenCount = 0
	while (
		matchingTokenCount < tokenLimit &&
		tokens[startTokenIndex + matchingTokenCount] &&
		priorOccurrence.tokens[priorOccurrence.start + matchingTokenCount]?.text ===
			tokens[startTokenIndex + matchingTokenCount]?.text
	) {
		// Count only tokens verified on both sides.
		matchingTokenCount++
	}
	return matchingTokenCount
}

function matchLimit(
	priorOccurrence: TokenOccurrence,
	filePath: string,
	startTokenIndex: number,
	tokenCount: number,
): number {
	return priorOccurrence.path === filePath ? startTokenIndex - priorOccurrence.start : tokenCount - startTokenIndex
}

// the indexed windows and the work done so far
export type CloneSearch = { windows: Map<string, TokenOccurrence[]>; indexed: number; compared: number }
