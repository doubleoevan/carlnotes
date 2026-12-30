// Match complete list entries and dated log entries with a clear separator.
const RECORD_LINE = /^([\p{L}][\p{L} ._-]{0,38}?)(\d{1,12})[ \t]+[–—-][ \t]+(.{15,}[.!?])\s*$/u
const DATED_ENTRY = /^(\d{4}-\d{2}-\d{2})[ \t]+(.{15,}[.!?])\s*$/u

// Keep identifiers exactly as written. Treat a heading or an incomplete row as a boundary.
function readRecord(line: string) {
	const row = line.match(RECORD_LINE)
	if (row) {
		return { prefix: row[1], id: (row[1] ?? "") + row[2], detail: row[3] ?? "" }
	}
	const dated = line.match(DATED_ENTRY)
	return dated ? { prefix: "", id: dated[1] ?? "", detail: dated[2] ?? "" } : undefined
}

// Collect one block at a time, including distinct rows between routine checks.
function readRecordBlock(lines: string[], start: number, prefix: string | undefined) {
	const idsByDescription = new Map<string, string[]>()
	let end = start
	while (end < lines.length) {
		const row = readRecord(lines[end] ?? "")
		if (!row || row.prefix !== prefix) {
			break
		}
		// Pair each identifier with the original description, including exceptions.
		const ids = idsByDescription.get(row.detail) ?? []
		ids.push(row.id)
		idsByDescription.set(row.detail, ids)
		end++
	}
	return { idsByDescription, end }
}

// Keep a stand-alone heading with its rows so the writer never sees a falsely empty section.
function moveHeadingToRecords(prose: string[], records: string[]) {
	const heading = prose.at(-1)
	if (heading && !prose.at(-2)?.trim() && /^[^.!?]{1,120}$/.test(heading)) {
		records.push(heading)
		prose.pop()
	}
}

/**
 * Group identical entries under one description without counting, guessing a range or losing exceptions.
 */
export function separateRepeatedRecords(extract: string): { text: string; records: string } {
	const lines = extract.split("\n")
	const prose: string[] = []
	const records: string[] = []
	for (let start = 0; start < lines.length; ) {
		// Keep prose outside a record block in its original order.
		const first = readRecord(lines[start] ?? "")
		if (!first) {
			prose.push(lines[start++] ?? "")
			continue
		}
		const { idsByDescription, end } = readRecordBlock(lines, start, first.prefix)
		// Leave short or varied entries with their heading.
		if (Array.from(idsByDescription.values()).some((ids) => ids.length >= 3)) {
			moveHeadingToRecords(prose, records)
			for (const [detail, ids] of idsByDescription) {
				// Lead with the shared fact when the identifiers would fill a line by themselves.
				const references = ids.join(", ")
				records.push(references.length > 120 ? `${detail}\n${references}` : `${references} — ${detail}`)
			}
		} else {
			// Preserve the order of distinct rows for the summary.
			prose.push(...lines.slice(start, end))
		}
		start = end
	}
	return { text: prose.join("\n").trim(), records: records.join("\n") }
}

// Compare numeric ranges as pairs so two separate entries cannot justify a new range.
const RECORD_RANGE =
	/\b(records?|rows?|entries|pages?|parts?)\s+((?:#?\d+)\s*(?:[-–—]|to|through)\s*(?:\w+\s+)?#?\d+)\b/gi

// Keep the original passage when a model changes an identifier, so the correct reference survives.
const DOCUMENT_IDENTIFIER = /\b[A-Z]{1,12}[-‐‑]\d+[A-Z]?\b/g

/**
 * Preserve source identifiers and keep repeated rows from becoming a made-up range.
 */
export function toGroundedDocumentNotes(notes: string, document: string): string {
	const identifiers = new Set(document.match(DOCUMENT_IDENTIFIER))
	if (notes.match(DOCUMENT_IDENTIFIER)?.some((code) => !identifiers.has(code))) {
		return document
	}
	const ranges = new Set(Array.from(document.matchAll(RECORD_RANGE), ([match]) => match.toLowerCase()))
	return notes.replace(RECORD_RANGE, (match, kind: string) => (ranges.has(match.toLowerCase()) ? match : kind))
}
