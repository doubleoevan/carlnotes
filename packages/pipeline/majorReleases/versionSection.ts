// find the part of a changelog that is about one version

// a line with a heading mark, as in Markdown, or a line with an underline below it, as in reStructuredText
// a heading names its version near its start
const HEADING_PATTERN = /^(?:[#=]{1,4}[ \t]*([^\r\n]{1,300})|([^\r\n]{1,300})\r?\n([=~^-])\3{2,}[ \t]*$)/gm

// any version in a heading, such as 1.9 in "## [v1.9.0] - 2026-12-01"
const ANY_VERSION_PATTERN = /(?<![\w.])v?\d+\.\d/i

// the words right before a version that name no package, as in "Version 2.0.0" and "Upgrading from 1.x to 2.0.0"
const VERSION_WORDS = ["version", "release", "changes", "in", "to", "and"]

type FindVersionSectionOptions = {
	packageVersion: string
	// the names that a heading can put before the version: the package's name and its repository's
	allowedHeadingNames: string[]
}

/**
 * Returns the section of a changelog whose heading names the version, up to the heading of another version. The section
 * includes the previews of the version. Returns undefined if no heading of the package names the version.
 */
export function findVersionSection(
	changelogText: string,
	{ packageVersion, allowedHeadingNames }: FindVersionSectionOptions,
): string | undefined {
	const changelogHeadings = [...changelogText.matchAll(HEADING_PATTERN)].map((headingMatch) => ({
		startIndex: headingMatch.index,
		headingText: toPlainHeadingText(headingMatch[1] ?? headingMatch[2] ?? ""),
	}))
	const allowedHeadingWords = new Set([...VERSION_WORDS, ...allowedHeadingNames.flatMap(listNameWords)])

	// a changelog can write 2.0 for the version 2.0.0
	const plainVersion = packageVersion.replace(/^v/, "")
	for (const writtenVersion of new Set([plainVersion, plainVersion.replace(/^(\d+\.\d+)\.0$/, "$1")])) {
		const versionStartPattern = `(?<![\\w.])v?${RegExp.escape(writtenVersion)}`
		const versionPattern = new RegExp(`${versionStartPattern}(?![\\w.+-]*\\w)`, "i")
		const versionHeadingIndex = changelogHeadings.findIndex(({ headingText }) =>
			isVersionHeading({ headingText, versionPattern, allowedHeadingWords }),
		)
		if (versionHeadingIndex < 0) {
			continue
		}

		// find the heading of another version. a preview, such as 2.0.0-rc.1, belongs to the section of its version
		// a heading inside the section can name the version again
		const sameVersionPattern = new RegExp(`${versionStartPattern}(?!\\.?\\d)`, "i")
		const nextVersionHeading = changelogHeadings
			.slice(versionHeadingIndex + 1)
			.find(
				({ headingText }) =>
					isVersionHeading({ headingText, versionPattern: ANY_VERSION_PATTERN, allowedHeadingWords }) &&
					!sameVersionPattern.test(headingText),
			)
		return changelogText
			.slice(changelogHeadings[versionHeadingIndex]?.startIndex, nextVersionHeading?.startIndex)
			.trim()
	}
}

/**
 * Returns a heading without its tags and the addresses of its links. An address can name another version than the
 * heading.
 */
export function toPlainHeadingText(headingText: string): string {
	return headingText.replace(/<[^<>]*>/g, "").replace(/\]\([^()\s]*/g, "]")
}

type IsVersionHeadingOptions = {
	headingText: string
	versionPattern: RegExp
	allowedHeadingWords: Set<string>
}

function isVersionHeading({ headingText, versionPattern, allowedHeadingWords }: IsVersionHeadingOptions): boolean {
	const versionIndex = headingText.search(versionPattern)
	if (versionIndex < 0) {
		return false
	}

	// the word right before the version can name another package or a tool, as in "Requires Node 22.0"
	const [wordBeforeVersion] = headingText.slice(0, versionIndex).match(/[a-z][a-z\d]*(?=[^a-z\d]*$)/i) ?? []
	return !wordBeforeVersion || allowedHeadingWords.has(wordBeforeVersion.toLowerCase())
}

function listNameWords(writtenName: string): string[] {
	return writtenName.toLowerCase().match(/[a-z][a-z\d]*/g) ?? []
}
