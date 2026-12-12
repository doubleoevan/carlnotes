// the url ingester. returns its own page content plus the page content from its links

import { db } from "@carlnotes/db"
import { resources } from "@carlnotes/db/schema/scans"
import { getResourceContent } from "@carlnotes/db/store"
import { toFetchableUrl } from "@carlnotes/server/publicFetch"
import { eq } from "drizzle-orm"
import { CONTENT_TTL_MS, fetchContent, isContentStale } from "../scrape"
import type { FetchedBody, IngestedResource, IngestResult, Source, SourceIngester } from "./ingester"
import { toCanonicalUrl, toResourceKind } from "./normalize"

// how many links a page may contribute
export const MAX_RESULTS = 25

// a Markdown inline link
const MARKDOWN_LINK = /\[([^\]]*)\]\(\s*<?([^\s<>)]+)>?[^)]*\)/g

// a Markdown image
const MARKDOWN_IMAGE = /!\[([^\]]*)\]\([^)]*\)/g

// the page's body and what it cost to get
export type PageBody = { markdown: string; costDollars: number; fetchedBody?: FetchedBody }

// one link the page lists, with the words it was written as
export type PageLink = { url: string; anchorText: string | null }

/**
 * The Source's page as a Resource, plus one Resource per link the page lists. The page's title is included for the fallback rule,
 * and each link includes its anchor text so the embed gate can judge it before any paid fetch is spent on it.
 */
export const urlIngester: SourceIngester = async (source: Source): Promise<IngestResult> => {
	// the page url lives in the Source config. a non-string url is a misconfigured Source that gets skipped as a failure
	const pageUrl = source.config.url
	if (typeof pageUrl !== "string") {
		throw new Error(`url source ${source.id} has no string config.url`)
	}

	// reject a malformed, non-http, or internal url before it reaches the fetch
	const fetchableUrl = toCanonicalUrl(toFetchableUrl(pageUrl).toString())

	// read the page, then map it and its links to Resources
	const pageBody = await readPageBody(fetchableUrl)
	return { resources: toUrlSourceResources(fetchableUrl, pageBody), costDollars: pageBody.costDollars }
}

/**
 * The Resources one url Source contributes: its own page as a Resource, then a Resource per link in the page's body.
 * An empty body yields no links, so a page whose fetch failed still arrives as a Resource on its own.
 */
export function toUrlSourceResources(pageUrl: string, pageBody: PageBody): IngestedResource[] {
	// the page's title is left unset. the page is not fetched yet, and the body could be from a previously stored Resource
	const pageResource: IngestedResource = { url: pageUrl, kind: "read", fetchedBody: pageBody.fetchedBody }

	// each link on the page becomes a Resource of the with the resourceKind determined by its host
	const linkResources = toPageLinks(pageBody.markdown, pageUrl).map(
		(link): IngestedResource => ({ url: link.url, kind: toResourceKind(link.url), snippet: link.anchorText }),
	)
	return [pageResource, ...linkResources]
}

/**
 * The links a page's Markdown lists, canonical and deduped, in document order and limited.
 * Same-page anchors, non-http schemes, and the page's own url are dropped.
 */
export function toPageLinks(markdown: string, pageUrl: string): PageLink[] {
	// filter out a page's links to itself
	const canonicalPageUrl = toCanonicalUrl(pageUrl)
	const linkByUrl = new Map<string, PageLink>()

	// filter out images and match all links
	for (const link of markdown.replace(MARKDOWN_IMAGE, "$1").matchAll(MARKDOWN_LINK)) {
		// only keep links with http or https schemes that don't point back to the page itself
		const url = toLinkUrl(link[2] ?? "", pageUrl)
		if (!url || url === canonicalPageUrl || linkByUrl.has(url)) {
			continue
		}

		// the label in the link is what the embed gate uses to judge it
		const anchorText = (link[1] ?? "").trim()
		linkByUrl.set(url, { url, anchorText: anchorText || null })
		if (linkByUrl.size >= MAX_RESULTS) {
			break
		}
	}
	return [...linkByUrl.values()]
}

// the page's Markdown, from storage if it isn't stale and from a paid scrape otherwise
async function readPageBody(pageUrl: string): Promise<PageBody> {
	// a Resource stored by an earlier Scan and still inside the ttl window is the same page, so return it for free
	const storedMarkdown = (await loadStoredPage(pageUrl))?.markdown ?? null
	if (storedMarkdown !== null) {
		return { markdown: storedMarkdown, costDollars: 0 }
	}

	// scrape the page and send back the body
	try {
		const { text: markdown, cost, etag, lastModified } = await fetchContent(pageUrl, "read")
		return { markdown, costDollars: cost, fetchedBody: { markdown, etag, lastModified } }
	} catch (error) {
		// the page had an error, so review will attempt the fetch again
		console.error(`url source could not read the page at ${pageUrl}`, error)
		return { markdown: "", costDollars: 0 }
	}
}

// what a stored page read takes: whether Markdown past the content ttl is still read, and the most characters to read
type LoadStoredPageOptions = { isStaleTextAccepted?: boolean; maxChars?: number }

// the stored Resource at a canonical url: its id, whether it is marked unsafe, and its stored Markdown or null
export type StoredPage = { resourceId: string; isUnsafe: boolean; markdown: string | null }

/**
 * Loads the stored Resource at a canonical url with its Markdown, or returns null if no Resource holds the url. The
 * Markdown is null if none is stored, if it has gone stale and stale text is not accepted, and if it cannot be read.
 */
export async function loadStoredPage(
	pageUrl: string,
	{ isStaleTextAccepted = false, maxChars }: LoadStoredPageOptions = {},
): Promise<StoredPage | null> {
	// the Resource's id, its unsafe mark, its content key, and when its content was fetched
	const [storedResource] = await db
		.select({
			resourceId: resources.id,
			isUnsafe: resources.isUnsafe,
			contentKey: resources.contentKey,
			fetchedAt: resources.fetchedAt,
		})
		.from(resources)
		.where(eq(resources.url, pageUrl))
	if (!storedResource) {
		return null
	}

	// a Resource with no stored content, or stale content the caller does not accept, has no Markdown
	const { resourceId, isUnsafe, contentKey, fetchedAt } = storedResource
	const isTextStale = !isStaleTextAccepted && isContentStale(fetchedAt, new Date(), CONTENT_TTL_MS)
	if (!contentKey || isTextStale) {
		return { resourceId, isUnsafe, markdown: null }
	}

	// the stored Markdown up to the limit, with a failed read left as no Markdown
	try {
		const markdown = await getResourceContent(contentKey, maxChars)
		return { resourceId, isUnsafe, markdown: markdown.slice(0, maxChars) }
	} catch (error) {
		console.error(`url source could not read stored content for ${pageUrl}`, error)
		return { resourceId, isUnsafe, markdown: null }
	}
}

// a link target as a canonical http(s) url, or null if it doesn't point to a page
function toLinkUrl(target: string, pageUrl: string): string | null {
	// a fragment-only target names a place inside this page, so there is nothing to fetch
	if (!target || target.startsWith("#")) {
		return null
	}

	// resolve against the page, which also parses an absolute target
	let resolvedUrl: URL
	try {
		resolvedUrl = new URL(target, pageUrl)
	} catch {
		return null
	}

	// a page can link anywhere, including at an internal address
	try {
		return toCanonicalUrl(toFetchableUrl(resolvedUrl.toString()).toString())
	} catch {
		return null
	}
}
