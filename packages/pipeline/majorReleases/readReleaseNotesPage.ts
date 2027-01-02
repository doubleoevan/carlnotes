// read the text of a page that the maker of a package links from its release notes
import { toBaseContentType } from "@carlnotes/contracts/attachmentTypes"
import { FetchStatusError, isRetryableHttpStatus, readBoundedBody } from "@carlnotes/server/publicFetch"
import { htmlToMarkdown } from "../htmlToMarkdown"
import { toGitHubRawFileUrl } from "../inspections/githubRepositoryUrl"
import { readPublicUrl } from "./readPublicUrl"

const PAGE_TIMEOUT_MS = 20_000
const MAX_PAGE_BYTES = 5_000_000

// the elements around the text of a page
const MENU_ELEMENT_NAMES = ["head", "nav", "footer", "aside", "form", "button", "svg", "iframe", "noscript", "template"]

/**
 * Returns the text of a public page in the form of Markdown, without its menus. Returns null for a page that is gone,
 * refuses the request or is no text. Throws an error for an internal address and for a host that doesn't respond.
 */
export function readReleaseNotesPage(pageUrl: string, signal?: AbortSignal): Promise<string | null> {
	return readPublicUrl({
		url: toGitHubRawFileUrl(pageUrl),
		timeLimitMs: PAGE_TIMEOUT_MS,
		readResponse: (response) => readPageText(pageUrl, response),
		signal,
	})
}

async function readPageText(pageUrl: string, pageResponse: Response): Promise<string | null> {
	// a server error can be over at the next attempt. any other failure means that the page has no text
	const contentType = toBaseContentType(pageResponse.headers.get("content-type") ?? "")
	if (!pageResponse.ok || !contentType.startsWith("text/")) {
		await pageResponse.body?.cancel()
		if (isRetryableHttpStatus(pageResponse.status)) {
			throw new FetchStatusError(pageUrl, pageResponse.status)
		}
		return null
	}

	// a file of a repository is plain text already
	const pageText = await readBoundedBody({ response: pageResponse, label: pageUrl, maxBytes: MAX_PAGE_BYTES })
	return contentType === "text/html" ? toPageMainText(pageText) : pageText
}

/**
 * Returns the text of an HTML page in the form of Markdown, without its menus. Returns only the main part if the page
 * marks it.
 */
export function toPageMainText(pageHtml: string): string {
	const mainStartIndex = pageHtml.search(/<main\b/i)
	const mainEndIndex = [...pageHtml.matchAll(/<\/main>/gi)].at(-1)?.index ?? -1
	const hasMainPart = mainStartIndex >= 0 && mainEndIndex > mainStartIndex
	return htmlToMarkdown(hasMainPart ? pageHtml.slice(mainStartIndex, mainEndIndex) : pageHtml, MENU_ELEMENT_NAMES)
}
