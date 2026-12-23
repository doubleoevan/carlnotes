import { parse } from "@babel/parser"

// keep the limit identical for a hook and the full scan
export const COMMENT_GROUP_LIMIT = 8
type CommentGroupViolation = { startLineIndex: number; lineCount: number }

// skip whole comments and imports but preserve the boundaries of literals and types
const continuationBoundaries = new Map([
	["CommentBlock", 0],
	["ImportDeclaration", 0],
	["TemplateElement", 1],
	["TSUnionType", 1],
	["TSInterfaceBody", 1],
	["TSTypeLiteral", 1],
])

// match Rust's line comments, block comments, raw strings, strings and quote characters
const RUST_COMMENT_AND_STRING_PATTERN =
	/\/\/[^\n]*|\/\*[\s\S]*?\*\/|\b[bc]?r(#*)"[\s\S]*?"\1|"(?:[^"\\]|\\[\s\S])*"|'(?:"|\\")'/g

// match the lines that end a run: a use block, an attribute and a further alternative of a pattern
const RUST_SKIPPED_LINE_PATTERN = /^[ \t]*(?:(?:pub(?:\([^)]*\))?\s+)?use\s[^;]*;|#!?\[[\s\S]*?\][ \t]*$|\| .*$)/gm

// match a Rust file of the inspection eval's fixture repositories. the fixtures hold another project's code
const RUST_FIXTURE_PATH_PATTERN = /(?:^|\/)evals\/inspection-findings\/repositories\/.+\.rs$/

/**
 * Checks whether the rule covers a file: a TypeScript or Rust file outside the Rust fixture repositories.
 */
export function isCommentGroupSource(filePath: string): boolean {
	return /\.(?:ts|rs)$/.test(filePath) && !RUST_FIXTURE_PATH_PATTERN.test(filePath)
}

/**
 * Returns a file's violations under the rules of the file's language.
 */
export function fileCommentViolations(filePath: string, source: string): CommentGroupViolation[] {
	return filePath.endsWith(".rs") ? rustCommentViolations(source) : commentViolations(source)
}

/**
 * Returns consecutive runs that exceed the limit, with zero-based starting lines.
 */
export function commentViolations(source: string): CommentGroupViolation[] {
	// parse only possible violations to keep the common path inexpensive
	const sourceLines = source.split("\n")
	if (!findLongRuns(sourceLines, new Set()).length) {
		return []
	}

	// resolve actual block comments and imports even when a template imitates their opening lines
	const parsedSource = parseCommentSource(source)
	const continuationLineIndexes = new Set<number>()
	collectContinuations(parsedSource.comments, continuationLineIndexes)
	collectContinuations(parsedSource.program, continuationLineIndexes)
	return findLongRuns(sourceLines, continuationLineIndexes)
}

/**
 * Parses TypeScript source and returns the parsed program and comments.
 */
export function parseCommentSource(source: string): ReturnType<typeof parse> {
	return parse(source, { sourceType: "unambiguous", plugins: ["typescript"] })
}

/**
 * Returns a Rust file's runs that exceed the limit. Its comments, use blocks and attributes end a run.
 */
export function rustCommentViolations(source: string): CommentGroupViolation[] {
	// blank each comment and string. no text inside a comment or a string reads as code
	const continuationLineIndexes = new Set<number>()
	const blankedSource = source.replace(
		RUST_COMMENT_AND_STRING_PATTERN,
		(commentOrString, _hashes, startIndex: number) => {
			// keep the first and the last line of a string and the line that a comment only ends. those lines hold code too
			const isComment = commentOrString.startsWith("/")
			const isLineStart = !source.slice(source.lastIndexOf("\n", startIndex - 1) + 1, startIndex).trim()
			const startLineIndex = toLineIndex(source, startIndex) + (isComment && isLineStart ? 0 : 1)
			const endLineIndex = toLineIndex(source, startIndex + commentOrString.length) + (isComment ? 1 : 0)
			// count no line from startLineIndex up to endLineIndex as a statement
			for (let lineIndex = startLineIndex; lineIndex < endLineIndex; lineIndex++) {
				continuationLineIndexes.add(lineIndex)
			}
			return commentOrString.replace(/[^\n]/g, " ")
		},
	)

	// skip each use block, each attribute and each further alternative of a pattern
	for (const skippedLineMatch of blankedSource.matchAll(RUST_SKIPPED_LINE_PATTERN)) {
		const endLineIndex = toLineIndex(blankedSource, skippedLineMatch.index + skippedLineMatch[0].length)
		for (let lineIndex = toLineIndex(blankedSource, skippedLineMatch.index); lineIndex <= endLineIndex; lineIndex++) {
			continuationLineIndexes.add(lineIndex)
		}
	}
	return findLongRuns(source.split("\n"), continuationLineIndexes)
}

// count the lines before a position
function toLineIndex(source: string, characterIndex: number): number {
	return source.slice(0, characterIndex).split("\n").length - 1
}

// preserve the shell check's resets for comments, imports, and comma-terminated lines
function findLongRuns(sourceLines: string[], continuationLineIndexes: Set<number>): CommentGroupViolation[] {
	// count the final line even when the source lacks a trailing newline
	const commentGroupViolations: CommentGroupViolation[] = []
	let uncommentedLineCount = 0
	for (let lineIndex = 0; lineIndex <= sourceLines.length; lineIndex++) {
		// count a line only when it starts outside a continued construct
		const trimmedSourceLine = sourceLines[lineIndex]?.trim() ?? ""
		if (!resetsRun(trimmedSourceLine) && !continuationLineIndexes.has(lineIndex)) {
			uncommentedLineCount++
			continue
		}

		// record each failure before starting another group
		if (uncommentedLineCount > COMMENT_GROUP_LIMIT) {
			commentGroupViolations.push({ startLineIndex: lineIndex - uncommentedLineCount, lineCount: uncommentedLineCount })
		}
		uncommentedLineCount = 0
	}
	return commentGroupViolations
}

// recognize visual breaks and continued arguments
function resetsRun(trimmedSourceLine: string): boolean {
	return !trimmedSourceLine || /^(import |\/\*|\/\/|\{\/\*)/.test(trimmedSourceLine) || trimmedSourceLine.endsWith(",")
}

// mark continuation lines while keeping template expressions visible
function collectContinuations(node: unknown, continuationLineIndexes: Set<number>): void {
	if (!node || typeof node !== "object") {
		return
	}
	// traverse each collection of sibling nodes
	if (Array.isArray(node)) {
		for (const child of node) {
			collectContinuations(child, continuationLineIndexes)
		}
		return
	}

	// skip syntax metadata without source lines
	const locatedNode = node as { type?: string; loc?: { start: { line: number }; end: { line: number } } }
	const { type: nodeType, loc: nodeLocation } = locatedNode
	if (!nodeType || !nodeLocation) {
		return
	}
	// look up how many lines to keep at each end of this construct
	const retainedLineCount = continuationBoundaries.get(nodeType)
	if (retainedLineCount !== undefined) {
		// convert the parser's one-based range to zero-based continuation indexes
		for (
			let continuationLineIndex = nodeLocation.start.line - 1 + retainedLineCount;
			continuationLineIndex < nodeLocation.end.line - retainedLineCount;
			continuationLineIndex++
		) {
			// count overlapping ranges only once
			continuationLineIndexes.add(continuationLineIndex)
		}
		return
	}

	// visit nested statements, including functions in expressions
	for (const child of Object.values(node)) {
		collectContinuations(child, continuationLineIndexes)
	}
}
