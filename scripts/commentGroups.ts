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

/** Returns consecutive runs that exceed the limit, with zero-based starting lines. */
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

/** Parses TypeScript for the group counter and the comments-only proof. */
export function parseCommentSource(source: string): ReturnType<typeof parse> {
	return parse(source, { sourceType: "unambiguous", plugins: ["typescript"] })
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
