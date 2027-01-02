// a link Topic Post's page screen at publish and at a published Topic Post's link change: the stored unsafe mark, the
// page's text read or fetched once on the author's budget, and the safety judgment on it
import { toCanonicalUrl } from "@carlnotes/contracts/canonicalUrl"
import { withTimeLimit } from "@carlnotes/contracts/time"
import { FIRECRAWL_COST_PER_FETCH } from "@carlnotes/models/budget"
import { loadOrProvisionUserLiteLLMKey } from "@carlnotes/models/litellm"
import { isBudgetRejection } from "@carlnotes/models/models"
import { runUserPaidCall } from "@carlnotes/models/userPaidCalls"
import { reportErrorName, toLoggableError } from "@carlnotes/server/monitoring"
import { buildTopicScanContext } from "../attach"
import type { FetchedBody } from "../ingest/ingester"
import { toResourceKind } from "../ingest/normalize"
import { insertResources, storeFetchedBody } from "../ingest/storeResources"
import { loadStoredPage } from "../ingest/url"
import { judgeResourceSafety, MAX_SCORE_CHARS } from "../review/resourceScoring"
import { toTopicContextText } from "../review/topicContext"
import { fetchContent } from "../scrape"

// how long a publish waits for the page's text before it publishes on the preview alone
const PAGE_FETCH_TIME_LIMIT_MS = 3_000

// how long the judgment may take with its retries, so a screen ends while the publish that waits for it still polls
const JUDGMENT_TIME_LIMIT_MS = 60_000

// what the screen found: an unsafe page, a page read and judged safe, a page that could not be read, a page whose
// judgment failed, or a spent budget that stopped the fetch or the judgment
export type LinkTopicPostPageScreen = "unsafe" | "read" | "unread" | "unchecked" | "budgetSpent"

// whose budget pays, the Topic the page is judged against, and the Topic Post's link
export type ScreenLinkTopicPostPageOptions = { userId: string; topicId: string; linkUrl: string }

/**
 * Screens a link Topic Post's page. A Resource already marked unsafe is unsafe with no fetch. Otherwise the stored text
 * that the judgment reads, or a single scrape within three seconds on the author's budget, is judged by the link safety check on
 * the author's key.
 */
export async function screenLinkTopicPostPage({
	userId,
	topicId,
	linkUrl,
}: ScreenLinkTopicPostPageOptions): Promise<LinkTopicPostPageScreen> {
	// a page already marked unsafe is rejected with no fetch and no judgment
	const resourceUrl = toCanonicalUrl(linkUrl)
	const storedPage = await loadStoredPage(resourceUrl, { maxChars: MAX_SCORE_CHARS })
	if (storedPage?.isUnsafe) {
		return "unsafe"
	}

	// the stored text, or a fetch. a page with no readable text is unread
	const storedMarkdown = storedPage?.markdown?.trim() ? storedPage.markdown : null
	const fetchedBody = storedMarkdown
		? null
		: await fetchLinkTopicPostPageBody({ userId, topicId, linkUrl: resourceUrl })

	// a spent budget and a page with no text end the screen
	if (fetchedBody === "budgetSpent") {
		return "budgetSpent"
	}
	const markdown = storedMarkdown ?? fetchedBody?.markdown
	if (!markdown) {
		return "unread"
	}

	// the page joins the Resources, and only a page judged safe keeps the body fetched now
	const resourceId = storedPage?.resourceId ?? (await insertLinkTopicPostResource(resourceUrl))
	const judgeLinkTopicPostPageResult = await judgeLinkTopicPostPage({ userId, topicId, resourceId, markdown })
	if (judgeLinkTopicPostPageResult === "read" && fetchedBody) {
		await storeFetchedBody(resourceId, fetchedBody)
	}
	return judgeLinkTopicPostPageResult
}

// the page fetched once within the time limit on the author's budget, with no request outliving the limit. a failed
// fetch and a page with no text return null, and a spent budget returns budgetSpent
async function fetchLinkTopicPostPageBody({
	userId,
	topicId,
	linkUrl,
}: ScreenLinkTopicPostPageOptions): Promise<FetchedBody | "budgetSpent" | null> {
	try {
		const paidFetch = await runUserPaidCall(
			{ userId, kind: "topicPostPageFetch", topicId, maxDollars: FIRECRAWL_COST_PER_FETCH },
			async () => {
				// Limit publication to one scrape within the editor's polling interval.
				const fetchResult = await withTimeLimit({
					work: fetchContent(linkUrl, toResourceKind(linkUrl), {
						scrapeAttempts: 1,
						waitDeadlineAt: Date.now() + PAGE_FETCH_TIME_LIMIT_MS,
						signal: AbortSignal.timeout(PAGE_FETCH_TIME_LIMIT_MS),
					}),
					timeLimitMs: PAGE_FETCH_TIME_LIMIT_MS,
					toError: () => new Error(`link topic post page fetch timed out: ${linkUrl}`),
				})
				return { callResult: fetchResult, dollars: fetchResult.cost }
			},
		)

		// a spent budget is refused, and a page with no text is unread
		if (paidFetch.status === "budgetSpent") {
			return "budgetSpent"
		}
		if (!paidFetch.callResult.text.trim()) {
			return null
		}

		// the body the Resource keeps if the page is safe
		const { text: markdown, etag, lastModified } = paidFetch.callResult
		return { markdown, etag, lastModified }
	} catch (error) {
		// a dead host, a timeout, and a fetch failure return null
		console.warn(`link topic post page could not be read: ${linkUrl}`, toLoggableError(error))
		return null
	}
}

// insert the page's Resource as the ingest does, and return its id
async function insertLinkTopicPostResource(resourceUrl: string): Promise<string> {
	const [resourceRow] = await insertResources([{ url: resourceUrl, kind: toResourceKind(resourceUrl) }])
	if (!resourceRow) {
		throw new Error(`link topic post resource was not stored: ${resourceUrl}`)
	}
	return resourceRow.id
}

// what a page's judgment reads: whose key pays, the Topic, the Resource, and the page's text
type JudgeLinkTopicPostPageOptions = { userId: string; topicId: string; resourceId: string; markdown: string }

// judge the page against the Topic's context on the author's key. a spent budget returns budgetSpent, and a failed
// judgment leaves the page unchecked
async function judgeLinkTopicPostPage({
	userId,
	topicId,
	resourceId,
	markdown,
}: JudgeLinkTopicPostPageOptions): Promise<LinkTopicPostPageScreen> {
	try {
		const topicScanContext = await buildTopicScanContext({ topicId, purpose: "search" })
		const isUnsafe = await judgeResourceSafety({
			resourceId,
			resourceContent: markdown,
			topicContext: toTopicContextText(topicScanContext),
			litellmApiKey: await loadOrProvisionUserLiteLLMKey(userId),
			signal: AbortSignal.timeout(JUDGMENT_TIME_LIMIT_MS),
		})
		return isUnsafe ? "unsafe" : "read"
	} catch (error) {
		// return budgetSpent for a spent budget, and report any other failure by the error's name alone, because a model
		// call's error holds the page text it sent
		if (isBudgetRejection(error)) {
			return "budgetSpent"
		}
		reportErrorName(error, "score", { resourceId, step: "link-topic-post-judgment" })
		return "unchecked"
	}
}
