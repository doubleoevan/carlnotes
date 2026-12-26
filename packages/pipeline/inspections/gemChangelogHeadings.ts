// find the headings of a gem's changelog that name a version. gems write them in Markdown, in RDoc or underlined
import { toPlainName } from "./packageTagNames"

// a line that names a version near its start. the mark of a heading, an HTML anchor, a date and one word can come
// before the version. brackets can be around the date or the version, and the line below can be an underline
const VERSION_LINE_PATTERN =
	/^(#{1,4}|={1,4})?[ \t]*(?:<a\b[^>\r\n]*><\/a>)?(?:\[?\d{4}-\d\d-\d\d\]?[ \t]+)?(?:([a-z][\w-]*)[ \t]+)?[[(]{0,2}v?(\d+\.[\w.-]*\w)([^\r\n]*)(\r?\n[-=~]{3,}[ \t]*$)?/gim

// what follows the version in a heading with no mark, as in "5.2.2 (2026-12-01)" and "3.1.20 Nov 17 2026"
const DATE_TEXT_PATTERN = /^.{0,40}\b(?:19|20)\d\d\b.{0,12}$/

// the words that a heading can put before a version beside the names of the gem
const VERSION_WORDS = ["version", "release"]

/**
 * Rewrites each heading that names a version to "## 8.1.1". A heading can have the name of the gem, of its repository or
 * of the repository's owner before the version, as in "## Rails 8.1.1 (October 28, 2026) ##".
 */
export function toVersionHeadings(changelogText: string, headingNames: string[]): string {
	const headingWords = new Set([...VERSION_WORDS, ...headingNames.map(toPlainName)])
	return changelogText.replaceAll(
		VERSION_LINE_PATTERN,
		(versionLine, headingMark = "", headingWord = "", versionText, lineEnd, headingUnderline = "") => {
			// a sentence can name a version too
			const isHeading = headingMark || headingUnderline || (!headingWord && DATE_TEXT_PATTERN.test(lineEnd))
			const isOwnVersion = !headingWord || headingWords.has(toPlainName(headingWord))
			return isHeading && isOwnVersion ? `## ${versionText}` : versionLine
		},
	)
}
