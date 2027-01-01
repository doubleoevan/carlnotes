// the evidence tools a finding pass session reads the snapshot with: a paged file read and a literal text search
import { z } from "zod"
import type { InspectionReadRange } from "./inspectionCheckpoint"
import type { InspectionRepositoryMap } from "./inspectionRepositoryMap"
import { type InspectionTool, type ToolOutcome, toInspectionTool, toSnapshotPath } from "./snapshotReadTools"

// a file read: a path, and a symbol, a line range, or the whole file, with the page to start at
const rangeInput = z.strictObject({
	path: z.string().min(1).max(4096).optional(),
	paths: z.array(z.string().min(1).max(4096)).min(1).max(12).optional(),
	symbol: z.string().max(512).optional(),
	startLine: z.number().int().positive().optional(),
	endLine: z.number().int().positive().optional(),
	wholeFile: z.boolean().optional(),
	offset: z.number().int().nonnegative().optional(),
	repeat: z.boolean().optional(),
})

// a text search: the literal text, the path prefix it searches under, and the page of matches
const searchInput = z.strictObject({
	text: z.string().min(1).max(200),
	pathPrefix: z.string().optional(),
	limit: z.number().int().positive().optional(),
	offset: z.number().int().nonnegative().optional(),
})

// the default page size of a read and a search, and the shapes the helpers below share
const defaults = { lines: 200, bytes: 16 * 1024, hits: 20, searchBytes: 8192 }
type RangeInput = z.infer<typeof rangeInput>
type SearchInput = z.infer<typeof searchInput>
type Limit = typeof defaults
type Page = { lines: string[]; nextLine: number; offset: number }

// a tool's result text, and whether it is an error
function result(text: string, isError = false): ToolOutcome {
	return { text, isError }
}

// The offset addresses UTF-16 code units. Never split a code point, even on one very long line.
function prefix(text: string, bytes: number): string {
	// count whole characters until the next one would pass the byte limit
	let length = 0
	for (const char of text) {
		bytes -= Buffer.byteLength(char)
		if (bytes < 0) {
			break
		}
		length += char.length
	}

	// the characters counted
	return text.slice(0, length)
}

// the numbered lines from start to end that fit the byte limit, and where the next page starts
function pageLines(source: string[], start: number, end: number, offset: number, bytes: number): Page {
	const lines: string[] = []
	for (let line = start; line <= end; line++) {
		// stop before a line whose number would not fit
		const remaining = (source[line - 1] ?? "").slice(offset)
		const label = `${String(line)}\t`
		if (bytes <= label.length + 5) {
			return { lines, nextLine: line, offset }
		}

		// add as much of the line as fits, and stop inside a line that is cut
		const part = prefix(remaining, bytes - label.length - 1)
		lines.push(label + part)
		bytes -= Buffer.byteLength(part) + label.length + 1
		if (part.length < remaining.length) {
			return { lines, nextLine: line, offset: offset + part.length }
		}

		// a line read whole leaves the next one to start at its beginning
		offset = 0
	}
	return { lines, nextLine: end + 1, offset: 0 }
}

// track charged coverage separately from complete lines a model can cite
type RecordInspectionRead = (readRange: InspectionReadRange, visibleRange?: InspectionReadRange) => void
// exclude an unfinished first or last line from evidence without changing coverage
function recordPage(
	record: RecordInspectionRead | undefined,
	path: string,
	start: number,
	offset: number,
	page: Page,
): void {
	if (!page.lines.length || !record) {
		return
	}
	const readRange = { path, start, end: start + page.lines.length - 1 }
	const visibleRange = { path, start: start + (offset ? 1 : 0), end: readRange.end - (page.offset ? 1 : 0) }
	record(readRange, visibleRange.start <= visibleRange.end ? visibleRange : undefined)
}

function fileResult(
	files: Map<string, string>,
	map: InspectionRepositoryMap,
	input: RangeInput,
	limits: Limit,
	recordInspectionRead?: RecordInspectionRead,
): ToolOutcome {
	// the file, as the snapshot keys its path
	const path = toSnapshotPath(input.path ?? "")
	const text = files.get(path)
	if (text === undefined) {
		return result("No matching snapshot file.", true)
	}

	// the symbol the read asks for, from the map's entry for the file
	const lines = text.split("\n")
	const entry = map.files.find((file) => file.path === path)
	const symbol = input.symbol ? entry?.symbols.find((item) => item.name === input.symbol) : undefined
	if (input.symbol && !symbol) {
		return result("No indexed symbol. Search for it by name.", true)
	}

	// the line range: the read's own, the symbol's, the whole file, or the default page, inside the file
	const start = input.startLine ?? symbol?.line ?? 1
	const requested = input.endLine ?? symbol?.endLine ?? (input.wholeFile ? lines.length : start + limits.lines - 1)
	const end = Math.min(requested, start + limits.lines - 1, lines.length)
	if (end < start || (input.offset ?? 0) > (lines[start - 1]?.length ?? 0)) {
		return result("Range outside snapshot.", true)
	}

	// the page, under a header that says where the next one starts
	const page = pageLines(lines, start, end, input.offset ?? 0, limits.bytes - 160)
	recordPage(recordInspectionRead, path, start, input.offset ?? 0, page)
	const next = page.nextLine <= lines.length ? { startLine: page.nextLine, offset: page.offset } : null
	const header = JSON.stringify({ startLine: start, totalLines: lines.length, truncated: !!next, next })
	return result([header, ...page.lines].join("\n"))
}

// Split the turn's line and byte allowances across distinct requested files.
function readPages(
	snapshotFiles: Map<string, string>,
	repositoryMap: InspectionRepositoryMap,
	rangeInput: RangeInput,
	pageLimits: Limit,
	recordRead?: RecordInspectionRead,
): ToolOutcome {
	// Keep the original range behavior for a single path.
	if (!rangeInput.paths) {
		return rangeInput.path
			? fileResult(snapshotFiles, repositoryMap, rangeInput, pageLimits, recordRead)
			: result("Specify path or paths.", true)
	}
	if (rangeInput.path) {
		return result("Specify only one of path or paths.", true)
	}
	// Apportion a single range across distinct paths.
	const requestedPaths = [...new Set(rangeInput.paths.map(toSnapshotPath))]
	const pageTexts: string[] = []
	let linesLeft = pageLimits.lines
	let bytesLeft = pageLimits.bytes
	// Charge coverage only for returned file pages.
	for (const [index, path] of requestedPaths.entries()) {
		const filesLeft = requestedPaths.length - index
		const pathHeader = JSON.stringify(path)
		const availableBytes = bytesLeft - Buffer.byteLength(pathHeader) - 2
		if (linesLeft <= 0 || availableBytes < 180) {
			break
		}
		// Debit only the lines served within this batch.
		const filePage = fileResult(
			snapshotFiles,
			repositoryMap,
			{ ...rangeInput, path },
			{
				...pageLimits,
				lines: Math.ceil(linesLeft / filesLeft),
				bytes: Math.min(availableBytes, Math.max(180, Math.floor(availableBytes / filesLeft))),
			},
			(readRange, visibleRange) => {
				linesLeft -= readRange.end - readRange.start + 1
				recordRead?.(readRange, visibleRange)
			},
		)
		// Include a separate continuation cursor for each path.
		const pageText = `${pathHeader}\n${filePage.text}`
		bytesLeft -= Buffer.byteLength(pageText) + 1
		pageTexts.push(pageText)
	}
	return pageTexts.length ? result(pageTexts.join("\n")) : result("File selection exceeds this page.", true)
}

// each line that holds the text, in path order under the prefix, as a row with a snippet around the match
function* searchLines(files: Map<string, string>, input: SearchInput): Generator<string> {
	for (const path of [...files.keys()].sort()) {
		const fileText = files.get(path) ?? ""
		if (!path.startsWith(input.pathPrefix ?? "") || !fileText.includes(input.text)) {
			continue
		}

		// each matching line of the file
		for (const [i, line] of fileText.split("\n").entries()) {
			const index = line.indexOf(input.text)
			if (index < 0) {
				continue
			}

			// the snippet starts up to 60 characters before the match
			const start = Math.max(0, index - 60)
			const snippet = line.slice(start, start + 200)
			yield JSON.stringify({ path, line: i + 1, snippet, truncated: snippet.length !== line.length })
		}
	}
}

// one page of a search, up to the hit limit and the byte limit, with the offset of the next page if there is one
function searchResult(files: Map<string, string>, input: SearchInput, limits: Limit): ToolOutcome {
	// the page's rows and the bytes left for them
	const offset = input.offset ?? 0
	const rows: string[] = []
	let remaining = limits.searchBytes - 100
	let skipped = 0
	for (const row of searchLines(files, input)) {
		if (skipped++ < offset) {
			continue
		}

		// a full page ends with the next page's offset. a first row too long for the page is an error
		if (rows.length >= Math.min(input.limit ?? limits.hits, limits.hits) || remaining < Buffer.byteLength(row) + 1) {
			if (!rows.length) {
				return result("Path too long. Use the repository index to read the file.", true)
			}
			return result([...rows, JSON.stringify({ truncated: true, offset: offset + rows.length })].join("\n"))
		}

		// add the row and count its bytes
		rows.push(row)
		remaining -= Buffer.byteLength(row) + 1
	}
	return result(rows.length ? rows.join("\n") : "No more matches.")
}

/**
 * Returns the file read and the search over one snapshot, where a read of a range seen in an earlier turn is skipped.
 */
export function createEvidenceTools(
	files: Map<string, string>,
	map: InspectionRepositoryMap,
	turn: () => number,
	limits = defaults,
	recordInspectionRead?: RecordInspectionRead,
): InspectionTool[] {
	// the turn each range was last read in, which a restart starts again empty
	const seen = new Map<string, number>()
	return [
		toInspectionTool({
			name: "readFile",
			description:
				"Read path or batch up to 12 paths sharing a 200-line page. Select a symbol, range or wholeFile. Pass next as startLine and offset. Set repeat to request the text again.",
			inputSchema: rangeInput,
			run: (input) => {
				// a range read in an earlier turn is not sent again unless the read asks to repeat it
				const { repeat, ...range } = input
				const key = JSON.stringify(range)
				const earlier = seen.get(key)
				if (!repeat && earlier !== undefined && earlier < turn()) {
					return result(`Unchanged range visible in turn ${earlier}. Set repeat to see it again.`)
				}

				// read the page, and record the turn of a read that worked
				const toolOutcome = readPages(files, map, input, limits, recordInspectionRead)
				if (!toolOutcome.isError) {
					seen.set(key, turn())
				}
				return toolOutcome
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
