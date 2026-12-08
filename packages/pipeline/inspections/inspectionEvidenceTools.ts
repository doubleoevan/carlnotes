import { z } from "zod"
import type { InspectionRepositoryMap } from "./inspectionRepositoryMap"
import { type InspectionTool, type ToolOutcome, toInspectionTool } from "./snapshotReadTools"

const rangeInput = z.strictObject({
	path: z.string().min(1).max(4096),
	symbol: z.string().max(512).optional(),
	startLine: z.number().int().positive().optional(),
	endLine: z.number().int().positive().optional(),
	wholeFile: z.boolean().optional(),
	offset: z.number().int().nonnegative().optional(),
	repeat: z.boolean().optional(),
})
const searchInput = z.strictObject({
	text: z.string().min(1).max(200),
	pathPrefix: z.string().optional(),
	limit: z.number().int().positive().optional(),
	offset: z.number().int().nonnegative().optional(),
})
const defaults = { lines: 200, bytes: 16 * 1024, hits: 20, searchBytes: 8192 }
type RangeInput = z.infer<typeof rangeInput>
type SearchInput = z.infer<typeof searchInput>
type Limit = typeof defaults
type Page = { lines: string[]; nextLine: number; offset: number }
function result(text: string, isError = false): ToolOutcome {
	return { text, isError }
}

// The offset addresses UTF-16 code units. Never split a code point, even on one very long line.
function prefix(text: string, bytes: number): string {
	let length = 0
	for (const char of text) {
		bytes -= Buffer.byteLength(char)
		if (bytes < 0) {
			break
		}
		length += char.length
	}
	return text.slice(0, length)
}
function pageLines(source: string[], start: number, end: number, offset: number, bytes: number): Page {
	const lines: string[] = []
	for (let line = start; line <= end; line++) {
		const remaining = (source[line - 1] ?? "").slice(offset)
		const label = `${String(line)}\t`
		if (bytes <= label.length + 5) {
			return { lines, nextLine: line, offset }
		}
		const part = prefix(remaining, bytes - label.length - 1)
		lines.push(label + part)
		bytes -= Buffer.byteLength(part) + label.length + 1
		if (part.length < remaining.length) {
			return { lines, nextLine: line, offset: offset + part.length }
		}
		offset = 0
	}
	return { lines, nextLine: end + 1, offset: 0 }
}

function fileResult(
	files: Map<string, string>,
	map: InspectionRepositoryMap,
	input: RangeInput,
	limits: Limit,
): ToolOutcome {
	const path = input.path.replace(/^\.\//, "")
	const text = files.get(path)
	if (text === undefined) {
		return result("No matching snapshot file.", true)
	}
	const lines = text.split("\n")
	const entry = map.files.find((file) => file.path === path)
	const symbol = input.symbol ? entry?.symbols.find((item) => item.name === input.symbol) : undefined
	if (input.symbol && !symbol) {
		return result("No indexed symbol. Search for it by name.", true)
	}
	const start = input.startLine ?? symbol?.line ?? 1
	const requested = input.endLine ?? symbol?.endLine ?? (input.wholeFile ? lines.length : start + limits.lines - 1)
	const end = Math.min(requested, start + limits.lines - 1, lines.length)
	if (end < start || (input.offset ?? 0) > (lines[start - 1]?.length ?? 0)) {
		return result("Range outside snapshot.", true)
	}
	const page = pageLines(lines, start, end, input.offset ?? 0, limits.bytes - 160)
	const next = page.nextLine <= lines.length ? { startLine: page.nextLine, offset: page.offset } : null
	const header = JSON.stringify({ startLine: start, totalLines: lines.length, truncated: !!next, next })
	return result([header, ...page.lines].join("\n"))
}

function* searchLines(files: Map<string, string>, input: SearchInput): Generator<string> {
	for (const path of [...files.keys()].sort()) {
		if (!path.startsWith(input.pathPrefix ?? "")) {
			continue
		}
		for (const [i, line] of (files.get(path) ?? "").split("\n").entries()) {
			const index = line.indexOf(input.text)
			if (index < 0) {
				continue
			}
			const start = Math.max(0, index - 60)
			const snippet = line.slice(start, start + 200)
			yield JSON.stringify({ path, line: i + 1, snippet, truncated: snippet.length !== line.length })
		}
	}
}

function searchResult(files: Map<string, string>, input: SearchInput, limits: Limit): ToolOutcome {
	const offset = input.offset ?? 0
	const rows: string[] = []
	let remaining = limits.searchBytes - 100
	let skipped = 0
	for (const row of searchLines(files, input)) {
		if (skipped++ < offset) {
			continue
		}
		if (rows.length >= Math.min(input.limit ?? limits.hits, limits.hits) || remaining < Buffer.byteLength(row) + 1) {
			if (!rows.length) {
				return result("Path too long. Use the repository index to read the file.", true)
			}
			return result([...rows, JSON.stringify({ truncated: true, offset: offset + rows.length })].join("\n"))
		}
		rows.push(row)
		remaining -= Buffer.byteLength(row) + 1
	}
	return result(rows.length ? rows.join("\n") : "No more matches.")
}

/** A reader is scoped to one snapshot and one visible history. A restart always rehydrates requested evidence. */
export function createEvidenceTools(
	files: Map<string, string>,
	map: InspectionRepositoryMap,
	turn: () => number,
	limits = defaults,
): InspectionTool[] {
	const seen = new Map<string, number>()
	return [
		toInspectionTool({
			name: "readFile",
			description:
				"Read a symbol, range, or wholeFile in pages. Defaults to 200 lines. Pass next as startLine and offset. Set repeat to request the text again.",
			inputSchema: rangeInput,
			run: (input) => {
				const { repeat, ...range } = input
				const key = JSON.stringify(range)
				const earlier = seen.get(key)
				if (!repeat && earlier !== undefined && earlier < turn()) {
					return result(`Unchanged range visible in turn ${earlier}. Set repeat to see it again.`)
				}
				const outcome = fileResult(files, map, input, limits)
				if (!outcome.isError) {
					seen.set(key, turn())
				}
				return outcome
			},
		}),
		toInspectionTool({
			name: "searchText",
			description: "Find literal text. Use offset for the next page. Read the file to see a truncated match.",
			inputSchema: searchInput,
			run: (input) => searchResult(files, input, limits),
		}),
	]
}
