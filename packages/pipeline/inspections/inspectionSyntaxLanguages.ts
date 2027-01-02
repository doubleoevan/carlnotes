// the languages that a read's source reader parsed as syntax. a later read and a recheck can't compare with a read that
// took the same files as lines of text
import { SYNTAX_LANGUAGES } from "@carlnotes/contracts/sourceReader"
import { PHP_PATH_PATTERN } from "./inspectionFileRules"
import type { InspectionReadEvidence } from "./inspectionReadHistory"
import { hasCurrentSourceReader } from "./inspectionScopes"
import { RUBY_PATH_PATTERN } from "./rubyFilePaths"

// the path pattern of each language that gained syntax support after map version 2
const LATER_SYNTAX_LANGUAGE_PATH_PATTERNS: Record<string, RegExp> = {
	python: /\.py$/i,
	rust: /\.rs$/i,
	java: /\.java$/i,
	kotlin: /\.kts?$/i,
	php: PHP_PATH_PATTERN,
	csharp: /\.cs$/i,
	vue: /\.vue$/i,
	svelte: /\.svelte$/i,
	ruby: RUBY_PATH_PATTERN,
	swift: /\.swift$/i,
}

// the base list of languages, which every reader of map version 2 parsed as syntax
const BASE_SYNTAX_LANGUAGES = SYNTAX_LANGUAGES.filter(
	(syntaxLanguage) => !Object.hasOwn(LATER_SYNTAX_LANGUAGE_PATH_PATTERNS, syntaxLanguage),
)

/**
 * Returns the languages that a read under this policy key parsed as syntax. A read by an earlier source reader counts
 * with the base languages alone.
 */
export function toParsedSyntaxLanguages(policyKey: string): string[] {
	return hasCurrentSourceReader(policyKey) ? [...SYNTAX_LANGUAGES] : BASE_SYNTAX_LANGUAGES
}

/**
 * Checks whether any path matches the pattern of a language that the evidence's syntax languages lack.
 */
export function needsSyntaxBaseline(readEvidence: InspectionReadEvidence, filePaths: Iterable<string>): boolean {
	// keep the path pattern of each language that the evidence's list lacks
	const syntaxLanguages = toSyntaxLanguages(readEvidence)
	const missingSyntaxLanguagePathPatterns = Object.entries(LATER_SYNTAX_LANGUAGE_PATH_PATTERNS)
		.filter(([syntaxLanguage]) => !syntaxLanguages.includes(syntaxLanguage))
		.map(([, pathPattern]) => pathPattern)

	// match each path by its extension, so an empty file and a file that the parser left out count too
	for (const filePath of filePaths) {
		if (missingSyntaxLanguagePathPatterns.some((pathPattern) => pathPattern.test(filePath))) {
			return true
		}
	}
	return false
}

// the languages that the evidence's reader parsed as syntax. evidence stored before the list has the base list, and
// Python too if it has the Python marker
function toSyntaxLanguages({ syntaxLanguages, hasPythonSyntax }: InspectionReadEvidence): readonly string[] {
	return syntaxLanguages ?? (hasPythonSyntax ? [...BASE_SYNTAX_LANGUAGES, "python"] : BASE_SYNTAX_LANGUAGES)
}
