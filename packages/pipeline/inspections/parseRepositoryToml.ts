// parse the TOML files of a repository, without the ones that would hold the worker

// how many comparisons of keys a parse can make for each character of its text. the parser compares each key with the
// earlier keys of its table, so a file of 2 MB with all its keys in one table holds the worker for 40 seconds. a real
// lockfile needs less than one comparison for each character, and 2 MB of an old format with one key for each package
// needs about eight. the limit follows the length of the text, so many files take no longer than one file of their length
const MAX_COMPARISONS_PER_CHARACTER = 50

// a comparison counts once more for each 64 characters of the key, because long keys that start alike take longer
const CHARACTERS_PER_COMPARISON = 64

/**
 * Parses the text of a repository's TOML file. Throws a SyntaxError if the text is no TOML. Throws a RangeError before
 * the parse if a table has so many keys that the parse would hold the worker.
 */
export function parseRepositoryToml(tomlText: string): unknown {
	if (hasTooManyKeys(tomlText)) {
		throw new RangeError("A table of the TOML file has too many keys")
	}
	return Bun.TOML.parse(tomlText)
}

// count at least as many comparisons as the parser makes. the count holds up to the first mistake in the text, where
// the parser stops
function hasTooManyKeys(tomlText: string): boolean {
	const maxComparisonCount = tomlText.length * MAX_COMPARISONS_PER_CHARACTER
	let comparisonCount = 0

	// count the keys of the open table first, then those of each array and inline table that is open inside it
	const keyCountsByDepth = [0]
	let largestTableKeyCount = 0
	// each different table header adds at most one key to a table
	const tableHeaders = new Set<string>()
	let keyStart = 0
	let canOpenTable = true

	for (let index = 0; index < tomlText.length && comparisonCount <= maxComparisonCount; index++) {
		const comparisonWeight = 1 + (index - keyStart) / CHARACTERS_PER_COMPARISON
		switch (tomlText[index]) {
			// skip the strings and the comments, whose marks are text
			case '"':
			case "'":
				index = findStringEnd(tomlText, index)
				break
			case "#":
				index = findCommentEnd(tomlText, index)
				break

			// a key starts after a new line or a comma. outside every bracket, a line can also start with a table's header
			case "\n":
			case ",":
				keyStart = index
				canOpenTable = keyCountsByDepth.length === 1
				break

			// the parser compares a key with the earlier keys of its table
			case "=": {
				const tableKeyCount = (keyCountsByDepth.pop() ?? 0) + 1
				keyCountsByDepth.push(tableKeyCount)
				largestTableKeyCount = Math.max(largestTableKeyCount, tableKeyCount)
				comparisonCount += (tableKeyCount + tableHeaders.size) * comparisonWeight
				canOpenTable = false
				break
			}
			// a name before a dot can be a key of any table so far
			case ".":
				comparisonCount += (largestTableKeyCount + tableHeaders.size) * comparisonWeight
				break

			// count the keys of an array and an inline table apart from those of the table around it
			case "[":
			case "{":
				keyCountsByDepth.push(0)
				break
			case "]":
			case "}":
				keyCountsByDepth.pop()
				if (keyCountsByDepth.length === 1 && canOpenTable) {
					// a header adds a key to an earlier table
					tableHeaders.add(tomlText.slice(keyStart, index))
					comparisonCount += (largestTableKeyCount + tableHeaders.size) * comparisonWeight
					// the header opens the next table
					keyCountsByDepth[0] = 0
					canOpenTable = false
				}
				break
		}
	}
	// the scan ended early if the count passed the limit
	return comparisonCount > maxComparisonCount
}

// find the last character of the comment that starts at a hash
function findCommentEnd(tomlText: string, commentStart: number): number {
	const lineEnd = tomlText.indexOf("\n", commentStart)
	return lineEnd < 0 ? tomlText.length : lineEnd - 1
}

// find the last quote of the string that starts at a quote. a string with no end takes the rest of the text
function findStringEnd(tomlText: string, stringStart: number): number {
	const quote = tomlText.charAt(stringStart)
	const isMultiline = tomlText.startsWith(quote.repeat(3), stringStart)
	const closingQuotes = isMultiline ? quote.repeat(3) : quote
	for (let index = stringStart + closingQuotes.length; index < tomlText.length; index++) {
		if (quote === '"' && tomlText[index] === "\\") {
			// a backslash in double quotes escapes the next character
			index++
		} else if (tomlText.startsWith(closingQuotes, index)) {
			// a multi-line string can hold quotes of its own right before the closing ones
			let stringEnd = index + closingQuotes.length - 1
			while (isMultiline && tomlText[stringEnd + 1] === quote) {
				stringEnd++
			}
			return stringEnd
		}
	}
	// the string has no end
	return tomlText.length
}
