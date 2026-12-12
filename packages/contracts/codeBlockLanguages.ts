// the languages a Topic Post's and a note's code blocks name, the menu that picks one, and the names a fence may give

// the languages a code block's menu offers, by the value its data-language stores. a block that stores none has its
// language guessed for coloring, and Plain text stores its own value
export const CODE_BLOCK_LANGUAGES = [
	{ value: "bash", label: "Bash" },
	{ value: "css", label: "CSS" },
	{ value: "go", label: "Go" },
	{ value: "html", label: "HTML" },
	{ value: "java", label: "Java" },
	{ value: "javascript", label: "JavaScript" },
	{ value: "json", label: "JSON" },
	{ value: "markdown", label: "Markdown" },
	{ value: "python", label: "Python" },
	{ value: "rust", label: "Rust" },
	{ value: "sql", label: "SQL" },
	{ value: "typescript", label: "TypeScript" },
	{ value: "yaml", label: "YAML" },
] as const
export type CodeBlockLanguage = (typeof CODE_BLOCK_LANGUAGES)[number]["value"]

// the menu's labels for a code block whose language is guessed, and for one kept as plain text, with the value Plain
// text stores
export const AUTO_LANGUAGE_LABEL = "Auto"
export const PLAIN_TEXT_LABEL = "Plain text"
export const PLAIN_TEXT_LANGUAGE = "plaintext"

/**
 * Returns whether a value is a language a code block may store and color.
 */
export function isCodeBlockLanguage(value: string): value is CodeBlockLanguage {
	return CODE_BLOCK_LANGUAGES.some((language) => language.value === value)
}

// the file extensions and the short names a fence may give, each with the language it stands for
const CODE_BLOCK_LANGUAGE_ALIASES: Record<string, CodeBlockLanguage> = {
	cjs: "javascript",
	cts: "typescript",
	htm: "html",
	js: "javascript",
	jsx: "javascript",
	md: "markdown",
	mjs: "javascript",
	mts: "typescript",
	py: "python",
	rs: "rust",
	sh: "bash",
	shell: "bash",
	ts: "typescript",
	tsx: "typescript",
	yml: "yaml",
	zsh: "bash",
}

/**
 * Returns the code block language a name stands for: the language itself, a file extension, or a fence's short name,
 * in any case, or null for a name off the list.
 */
export function toCodeBlockLanguage(name: string): CodeBlockLanguage | null {
	const lowerName = name.toLowerCase()
	if (isCodeBlockLanguage(lowerName)) {
		return lowerName
	}
	return Object.hasOwn(CODE_BLOCK_LANGUAGE_ALIASES, lowerName) ? (CODE_BLOCK_LANGUAGE_ALIASES[lowerName] ?? null) : null
}

/**
 * Returns whether a value is one a code block's data-language may store: a language, or Plain text.
 */
export function isStoredCodeBlockLanguage(value: string): boolean {
	return value === PLAIN_TEXT_LANGUAGE || isCodeBlockLanguage(value)
}
