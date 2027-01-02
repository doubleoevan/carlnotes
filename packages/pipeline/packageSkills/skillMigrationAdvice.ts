import type { SkillEntry } from "@carlnotes/contracts/packageSkills"

// Exclude corrections before spending any tokens on examples or repairs.
function fixSectionDepth(line: string, previous: number) {
	const heading = /^ {0,3}(#{1,6})\s+(.+)/.exec(line)
	if (!heading) {
		return previous
	}
	const depth = heading[1]!.length
	// Keep nested headings in the same excluded section.
	if (previous && depth > previous) {
		return previous
	}
	// Ignore Markdown emphasis and decorative symbols in a release heading.
	const title = heading[2]!.replace(/^[^a-z0-9]+/i, "")
	return /^(?:bug[ -]?)?fix(?:es|ed)?\b|^resolved issues/i.test(title) ? depth : 0
}

/**
 * Splits the text of a release into its fixes and its other changes.
 */
export function separateFixes(sourceText: string): { migrationText: string; fixText: string } {
	let fixHeadingDepth = 0
	let isFixItem = false
	const migrationLines: string[] = []
	const fixLines: string[] = []
	for (const line of sourceText.split(/\r?\n/)) {
		fixHeadingDepth = fixSectionDepth(line, fixHeadingDepth)
		// Put every line of a fix section with the fixes, nested headings included.
		if (fixHeadingDepth) {
			fixLines.push(line)
			continue
		}
		// Keep the accompanying sample under the fix until another list item or heading.
		if (/^\s*(?:[-*+] |\d+[.)]\s|#{1,6} )/.test(line)) {
			isFixItem = false
		}
		if (
			/\b(?:fix(?:ed|es)?(?:\([^)]+\))?|bug[ -]?fix(?:es)?|resolv(?:ed|es) (?:a |an |the )?(?:bug|issue))(?=[:!.,\s]|$)/i.test(
				line,
			)
		) {
			isFixItem = true
		}
		// Keep each line verbatim, with the fixes or with the other changes.
		const chosenLines = isFixItem ? fixLines : migrationLines
		chosenLines.push(line)
	}
	// Skip a heading with no remaining release notes before reserving a model call.
	const text = migrationLines.join("\n").trim()
	const isHeadingAlone =
		/^(?:#{1,6}\s*)?(?:[\w@/.-]+\s+)?v?\d+(?:\.\d+)*(?:\.post\d+|[.-](?:Final|RELEASE)|\+incompatible)?$/i.test(text)
	return { migrationText: isHeadingAlone ? "" : text, fixText: fixLines.join("\n").trim() }
}

/**
 * Returns the text of a release without its fix sections and its individual corrections.
 */
export function migrationSourceText(sourceText: string): string {
	return separateFixes(sourceText).migrationText
}

/**
 * Checks whether a text has only fixes below its heading.
 */
export function isFixText(sourceText: string): boolean {
	const { migrationText, fixText } = separateFixes(sourceText)
	return !migrationText && Boolean(fixText)
}

/**
 * Returns a text without its fixes, or the whole text if it has only fixes.
 */
export function writerSourceText(sourceText: string): string {
	return isFixText(sourceText) ? sourceText : migrationSourceText(sourceText)
}

// Keep literal test values in the example. Allow public identifiers and documented paths.
export function checkMigrationAdvice(
	{ lookFor, why, fix, check }: Pick<SkillEntry, "lookFor" | "why" | "fix" | "check">,
	source: string,
) {
	const prose = [lookFor, why, fix].join(" ")
	if (
		/\b(?:in this (?:test|example|sample)|(?:the|our) (?:test|sample|example) (?:value|input|program|output)|revert to|restore the workaround)\b/i.test(
			prose,
		)
	) {
		throw Error("Describe the reader's code without test notes or workarounds")
	}
	if (!("bad" in check) && check.mode !== "storedValue") {
		return
	}
	// Compare advice with the inputs of both programs.
	const code = "bad" in check ? `${check.bad}\n${check.good}` : `${check.write}\n${check.read}`
	// Reject even a single-letter fixture when used as the name of an input.
	const labels = prose.matchAll(
		/\b(?:cookies?|keys?|values?|inputs?|names?|headers?|fields?|parameters?|routes?|paths?|items?)\s+([a-zA-Z0-9_$]{1,2})(?=\s|[.,]|$)/gi,
	)
	for (const [, label] of labels) {
		if (code.includes(`'${label}'`) || code.includes(`"${label}"`)) {
			throw Error("Describe inputs by role without fixture names")
		}
	}
	// Keep public identifiers and observed error types in the text.
	const proseWords = new Set(prose.match(/[\w$-]+/g) ?? [])
	for (const match of code.matchAll(/['"]([a-zA-Z_$][\w$-]{2,50})['"]/g)) {
		const word = match[1]!
		if (
			!proseWords.has(word) ||
			source.includes(word) ||
			/^(?:string|number|boolean|object|undefined|null|function|symbol|bigint|true|false|GET|POST|PUT|DELETE|PATCH|[A-Z]\w*Error)$/.test(
				word,
			)
		) {
			continue
		}
		// Leave names used as identifiers in place.
		if (!new RegExp(`\\b${word.replaceAll("$", "\\$")}\\b`).test(code.replace(/['"][^'"]*['"]/g, ""))) {
			throw Error("Remove literal test data from the advice")
		}
	}
}
