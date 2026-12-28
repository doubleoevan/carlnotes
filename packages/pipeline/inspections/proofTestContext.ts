import { createHash } from "node:crypto"
import type { CreditedTest } from "@carlnotes/contracts/securityProof"
import { MAX_RECHECK_NEIGHBOR_LINES } from "./inspectionRecheckEvidence"

const annotation = /^\s*(?:@[\w.]|#\s*\[|\[[A-Za-z][\w.]*(?:\(|\]))/
const disabled =
	/^\s*(?:@(?:[\w.]+\.)?(?:Disabled|Ignore|skip|skipif|skipIf|skipUnless)\b|#\s*\[\s*ignore\b|\[(?:Ignore\b|(?:Fact|Theory)\b.*\bSkip\s*=))/
const skippedCall = /(?:^|[;{}\s])(?:(?:it|test|describe)\s*\.\s*skip|xit|xtest|xdescribe)\s*(?:\(|\.)/

// Include adjacent decorators even when the cited range starts at the declaration.
function firstLine(lines: string[], start: number): number {
	let first = start
	while (first > 0) {
		const preceding = lines[first - 1] ?? ""
		if (annotation.test(preceding)) {
			first--
			continue
		}
		// Include wrapped arguments of a decorator immediately above the declaration.
		if (!/[)\]]\s*$/.test(preceding)) {
			break
		}
		// Advance only over a complete attribute.
		const index = wrappedAnnotation(lines, first - 1)
		if (index === undefined) {
			break
		}
		first = index
	}
	return first
}

function wrappedAnnotation(lines: string[], end: number): number | undefined {
	for (let index = end; index >= 0 && index > end - MAX_RECHECK_NEIGHBOR_LINES; index--) {
		const line = lines[index] ?? ""
		if (annotation.test(line)) {
			return /[([]/.test(line) && !/[)\]]\s*$/.test(line) ? index : undefined
		}
		// Stop at an unrelated declaration or blank line.
		if (/[;{}]|^\s*$/.test(line)) {
			break
		}
	}
	return undefined
}

// Mask examples and comments once per immutable set of cited lines.
const localContexts = new WeakMap<string[], { visible: string[]; inBlock: Set<number> }>()
const inertText =
	/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\x60(?:\\.|[^\x60\\])*\x60|\/\[(?:\\.|[^\]\\])+\]\/|(?<!\\)\/\/.*|\/\*/g

function localContext(lines: string[]): { visible: string[]; inBlock: Set<number> } {
	const cached = localContexts.get(lines)
	if (cached) {
		return cached
	}
	// Share the same visible lines between suite and citation checks.
	const inBlock = new Set<number>()
	let block = false
	const visible = lines.map((line, index) => {
		let offset = 0
		// Look for the end of the block even after a line comment marker.
		if (block) {
			const close = line.indexOf("*/")
			if (close < 0) {
				inBlock.add(index)
				return ""
			}
			// Resume on the same line after the end of the comment.
			offset = close + 2
		}
		// Withhold credit through the end of an unfinished comment.
		const result = outsideBlock(line, offset)
		if (!result.text.trim() && (block || line.includes("/*"))) {
			inBlock.add(index)
		}
		block = result.open
		return result.text
	})
	// Keep this comparison local to the snapshot.
	const context = { visible, inBlock }
	localContexts.set(lines, context)
	return context
}

function outsideBlock(line: string, offset: number): { text: string; open: boolean } {
	let text = ""
	inertText.lastIndex = offset
	// Advance past quoted examples before accepting a comment marker.
	for (let match = inertText.exec(line); match; match = inertText.exec(line)) {
		text += `${line.slice(offset, match.index)} `
		offset = inertText.lastIndex
		if (match[0] !== "/*") {
			continue
		}
		// Ignore apparent strings or line comments until the block ends.
		const close = line.indexOf("*/", offset)
		if (close < 0) {
			return { text, open: true }
		}
		offset = close + 2
		inertText.lastIndex = offset
	}
	// Include any code after the last comment.
	return { text: text + line.slice(offset), open: false }
}

function insideSkippedCall(lines: string[], start: number): boolean {
	const preceding = lines.slice(0, start)
	if (!preceding.some((line) => skippedCall.test(line))) {
		return false
	}
	// Follow the enclosing call through nested suites and closed sibling suites.
	let depth = 0
	for (const text of preceding) {
		const index = depth ? 0 : text.search(skippedCall)
		if (index < 0) {
			continue
		}
		// Count open calls until the outer skipped suite closes.
		for (const char of text.slice(index).match(/[()]/g) ?? []) {
			depth = char === "(" ? depth + 1 : Math.max(0, depth - 1)
		}
	}
	// Exclude siblings after the closing call.
	return depth > 0
}

function skippedJavaScript(visible: string[], first: number, end: number): boolean {
	return visible.slice(first, end).some((line) => skippedCall.test(line)) || insideSkippedCall(visible, first)
}

export function testContext(
	path: string,
	lines: string[],
	start: number,
	end: number,
): { isSkipped: () => boolean; digest: string } {
	const first = firstLine(lines, start)
	const range = lines.slice(first, end)
	const javascript = /\.[cm]?[jt]sx?$/.test(path)
	// Defer the surrounding source check until a citation or matching digest needs it.
	const isSkipped = (): boolean =>
		range.some((line) => disabled.test(line)) ||
		(javascript && skippedJavaScript(localContext(lines).visible, first, end))
	// Preserve indentation in significant layouts and literal text across lines.
	const source = range.join("\n").replaceAll("\r\n", "\n")
	const significantLayout = !/\.(?:[cm]?[jt]sx?|go)$/.test(path) || /\x60|\\\r?\n/.test(source)
	const normalized = significantLayout ? source : source.replace(/^[ \t]+|[ \t]+$/gm, "")
	return { isSkipped, digest: createHash("sha256").update(normalized).digest("hex") }
}

// Use the saved label offset to check one range per occurrence, including multi-line declarations.
export function* matchingTests(test: CreditedTest, path: string, lines: string[]): Generator<CreditedTest> {
	const length = test.endLine - test.startLine + 1
	for (let index = 0; index < lines.length; index++) {
		if (!lines[index]?.includes(test.label)) {
			continue
		}
		// Recover the original bounds around a multi-line label.
		const start = index - test.labelOffset
		if (start < 0 || start + length > lines.length) {
			continue
		}
		// Require the same enabled test, including its attached attributes.
		const context = testContext(path, lines, start, start + length)
		if (context.digest === test.digest && !context.isSkipped() && !hasBlockDelimiters(lines, start)) {
			yield { ...test, path, startLine: start + 1, endLine: start + length, pending: false }
		}
	}
}

// Exclude lines inside a block even if the excerpt omits its delimiters.
export function hasBlockDelimiters(lines: string[], index: number): boolean {
	return localContext(lines).inBlock.has(index)
}
