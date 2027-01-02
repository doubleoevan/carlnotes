// find the links that the maker of a package wrote in the notes of a release
import { toTextUrls } from "@carlnotes/contracts/personalSourcesUrls"

// a pull request, an issue or a commit, by its address on GitHub, as #123 or as acme/kettle#123. an address can end in
// the number of a section, as in /guide#123
const CHANGE_REFERENCE_PATTERN = /\/(?:pull|issues|commit)\/|(?<![\w/&])#\d+\b|(?<![\w./:-])[\w-]+\/[\w.-]+#\d+\b/

/**
 * Lists the links in the notes of a release. A link in a line about a single change is left out, because such a line
 * repeats the title of a pull request, and anybody can write that title.
 */
export function listReleaseNotesLinks(releaseNotesText: string): string[] {
	const makerLines = releaseNotesText
		.split("\n")
		.filter((releaseNotesLine) => !CHANGE_REFERENCE_PATTERN.test(releaseNotesLine))
	return makerLines.flatMap(toTextUrls)
}
