// Find the end of each complete value without trusting delimiters inside JSON strings.
function* entryDelimiters(text: string, offset: number) {
	let depth = 0,
		quoted = false
	for (let i = offset; i < text.length; i++) {
		const c = text[i]
		if (quoted && c === "\\") {
			i++
			continue
		}
		// Skip delimiters inside quoted strings.
		if (c === '"') {
			quoted = !quoted
		}
		if (quoted) {
			continue
		}
		// Yield only separators in the outer entries array.
		if (depth === 0 && (c === "," || c === "]")) {
			yield i
		}
		// Track nesting in argument objects and arrays.
		depth += Number("{[".includes(c!)) - Number("}]".includes(c!))
	}
}

// Salvage only complete JSON values from a completion cut off at its token limit.
export function completeSkillDrafts(text: string) {
	const start = /^\s*\{\s*"changes"\s*:\s*(\[[\s\S]*?\])\s*,\s*"entries"\s*:\s*\[/.exec(text)
	if (!start) {
		throw Error("Missing change list")
	}
	const changes = JSON.parse(start[1]!)
	const entries: unknown[] = []
	let boundary = start[0].length
	// Drop the unfinished tail and keep missing positions as gaps.
	for (const index of entryDelimiters(text, boundary)) {
		entries.push(JSON.parse(text.slice(boundary, index)))
		if (text[index] === "]") {
			break
		}
		// Move to the next top-level JSON value.
		boundary = index + 1
	}
	return { changes, entries }
}
