// read the lines of a gem's release notes and the Ruby names in them, and list the names that a note can give a use

// a block of code between two fences. it shows a use and reports no change. a longer fence can hold shorter ones, and a
// fence with a language never ends a block
const CODE_BLOCK_PATTERN = /^[ \t]*(`{3,20}|~{3,20}).*\n(?:(?![ \t]*\1).*\n)*[ \t]*\1[`~]*[ \t\r]*$/gm
// a link to an issue, a pull request, a commit or a person on GitHub
const GITHUB_LINK_PATTERN =
	/\[([^[\]\n]{1,80})\]\(https:\/\/github\.com\/[\w.-]+(?:\/[\w.-]+\/(?:issues|pull|commit)\/\w+)?\)/g
// a sign that a generated changelog escapes, as in \#1869 and enqueue\_all
const ESCAPED_SIGN_PATTERN = /\\([_#*:()[\]{}<>-])/g
// a line that goes on with the sentence of the line above. it is no item of a list and has no link
const CONTINUED_LINE_PATTERN = /^\s*(?!\d+[.)]\s)[\w`("'[](?!.*:\/\/)/

// a constant with the sign before its method, as in Faraday.new and Faraday::Client#send_request
const METHOD_OWNER_PATTERN = /\b([A-Z]\w*)[.#](?=[a-z_])/g
// the last sign of a method, as in valid? and save!
const METHOD_SIGN_PATTERN = /(?<=[a-z\d_])[?!](?=[`(),.:\s]|$)/g
// a code span that starts with a method, as in `has_paper_trail` and `mount_uploader :avatar`
const METHOD_SPAN_PATTERN = /`(?=[a-z_]\w*[?!]?(?:`|[ (][^`]*`))/g

// the text of each sign in a clause. $ and letters are part of a name to every pattern of a clause
const TEXT_BY_METHOD_SIGN: Record<string, string> = { "?": "$Q", "!": "$B" }
const METHOD_SIGN_TEXT_PATTERN = /(?<!\$)\$([QB])$/

// the most constants of a longer path that a note is matched with
const MAX_PATH_END_CONSTANTS = 3

/**
 * Writes each paragraph and each item of a list on one line and leaves out the blocks of code. Ruby projects wrap their
 * notes, so a sentence often goes on in the next line.
 */
export function unwrapGemNote(noteText: string): string {
	const plainText = noteText
		.replaceAll(CODE_BLOCK_PATTERN, "")
		.replaceAll(GITHUB_LINK_PATTERN, "$1")
		.replaceAll(ESCAPED_SIGN_PATTERN, "$1")

	// collect the lines of each paragraph
	const noteParagraphs: string[][] = []
	let canContinueParagraph = false
	for (const noteLine of plainText.split("\n")) {
		// add a line to the paragraph above it. a heading and an empty line stand alone
		if (canContinueParagraph && CONTINUED_LINE_PATTERN.test(noteLine)) {
			noteParagraphs.at(-1)?.push(noteLine.trim())
		} else {
			noteParagraphs.push([noteLine.trimEnd()])
			canContinueParagraph = /^\s*[^\s#]/.test(noteLine)
		}
	}

	return noteParagraphs.map((paragraphLines) => paragraphLines.join(" ")).join("\n")
}

/**
 * Writes a clause so that a path such as Faraday::Client#valid? reads as one name to the patterns of a clause. A method
 * that starts a code span gets a mark.
 */
export function toGemClauseText(noteLine: string): string {
	return noteLine
		.replaceAll(METHOD_SPAN_PATTERN, () => "`$")
		.replaceAll(METHOD_OWNER_PATTERN, (_ownerText, ownerName) => `${ownerName}$`)
		.replaceAll("::", () => "$$")
		.replaceAll(METHOD_SIGN_PATTERN, (methodSign) => TEXT_BY_METHOD_SIGN[methodSign] ?? methodSign)
}

/**
 * Turns a name of such a clause back into Ruby, with a dot before every method. Returns undefined for a word outside a
 * code span and for one constant alone, because both can mean something else than an API of the gem.
 */
export function toGemApiName(notedName: string): string | undefined {
	const rubyName = notedName
		.replace(METHOD_SIGN_TEXT_PATTERN, (_signText, signLetter) => (signLetter === "Q" ? "?" : "!"))
		.replaceAll("$$", "::")
		.replace(/^::/, "")
	if (rubyName.startsWith("$")) {
		return rubyName.slice(1)
	}
	// a class runs its initialize method for each new object
	return /^[A-Z]\w*(?:\$|::)/.test(rubyName) ? rubyName.replace("$", ".").replace(/\.initialize$/, ".new") : undefined
}

/**
 * Lists the names that a note can give the use of a gem. A method is listed after its last one to three constants and
 * after its whole path. A constant is listed if its path has two names or more, because one constant alone can be the
 * name of the gem.
 */
export function listNotedGemNames(usedApiName: string): Set<string> {
	const [, constantPath = "", methodName] = usedApiName.match(/^([A-Z]\w*(?:::[A-Z]\w*)*)(?:[.#](.+))?$/) ?? []
	const constantNames = constantPath.split("::")
	const fullConstants = constantNames.length > 1 ? [constantPath] : []
	if (!methodName) {
		return new Set(constantPath ? fullConstants : [usedApiName])
	}

	// a note can leave out the outer modules
	const pathStartIndexes = constantNames.keys().toArray().slice(-MAX_PATH_END_CONSTANTS)
	const calledPaths = pathStartIndexes.map(
		(pathStartIndex) => `${constantNames.slice(pathStartIndex).join("::")}.${methodName}`,
	)
	return new Set([...calledPaths, `${constantPath}.${methodName}`, ...fullConstants])
}
