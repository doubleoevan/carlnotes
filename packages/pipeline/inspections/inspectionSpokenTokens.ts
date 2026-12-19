import { INSPECTABLE_EXTENSIONS } from "./inspectionFileRules"

// the longest camelCase or snake_case token a turn may say
const MAX_SPOKEN_IDENTIFIER_CHARS = 20

// the punctuation trimmed from a token's ends before it is checked, so "and/or." reads as "and/or"
const TOKEN_EDGE_PATTERN = /^[\s"'“”‘’(),.;:!?…]+|[\s"'“”‘’(),.;:!?…]+$/g

// Recognize single-letter filenames as well as longer paths.
const DOTTED_EXTENSION_PATTERN = /(?<=\w)\.([A-Za-z0-9]+)(?![A-Za-z0-9])/g

/**
 * Returns the token of a spoken text that no host may say, or null if every token passes: a token that holds a slash
 * and a dot, one with two or more slashes, a dot followed by an inspectable file's extension, a camelCase or snake_case
 * token over 20 characters, or any backtick.
 */
export function toRefusedSpokenToken(spokenText: string): string | null {
	// Reject code markers before trimming punctuation.
	if (spokenText.includes("`")) {
		return "`"
	}

	// Strip punctuation around a word before checking its contents.
	const tokens = spokenText.split(/\s+/).map((token) => token.replace(TOKEN_EDGE_PATTERN, ""))
	return tokens.find(isRefusedToken) ?? null
}

// whether a token holds a path, an inspectable file's name, or a long identifier
function isRefusedToken(token: string): boolean {
	// Recognize a path by a slash and a dot or by multiple slashes.
	const slashCount = token.split("/").length - 1
	if ((slashCount > 0 && token.includes(".")) || slashCount >= 2) {
		return true
	}

	// Preserve spoken times when punctuation leaves a.m. or p.m. without its final dot.
	if (/^[ap]\.m$/i.test(token)) {
		return false
	}
	// Check for a file name with an inspectable extension.
	const dottedExtensions = [...token.matchAll(DOTTED_EXTENSION_PATTERN)].map((match) => match[1]?.toLowerCase() ?? "")
	if (dottedExtensions.some((extension) => INSPECTABLE_EXTENSIONS.has(extension))) {
		return true
	}

	// a camelCase or snake_case identifier over the limit
	const isIdentifier = /[a-z][A-Z]/.test(token) || token.includes("_")
	return isIdentifier && token.length > MAX_SPOKEN_IDENTIFIER_CHARS
}
