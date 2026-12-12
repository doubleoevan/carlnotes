// link Topic Post article text tests: a page's stored text is read at any age, a page with none reads its link
// preview's title and description, and a page marked unsafe and a link with neither have no text
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as ingestUrl from "../ingest/url"
import { loadLinkTopicPostArticleText } from "./linkTopicPostArticleText"

// put back the connection pool and the module mocks after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// the link of an essay
const LINK_URL = "https://example.com/essay"

// stand in for the stored page and the stored link preview's title and description, and return the queries sent
function stubArticleText(
	storedPage: ingestUrl.StoredPage | null,
	linkPreviewTexts: [string | null, string | null] | null,
): ReturnType<typeof stubConnectionPool> {
	spyOn(ingestUrl, "loadStoredPage").mockResolvedValue(storedPage)
	return stubConnectionPool(({ text }) =>
		text.includes('from "link_previews"') && linkPreviewTexts ? [linkPreviewTexts] : [],
	)
}

test("a page's stored text is read at any age, up to the most characters asked for", async () => {
	const sentQueries = stubArticleText({ resourceId: "resource-1", isUnsafe: false, markdown: "Flat burrs." }, null)
	expect(await loadLinkTopicPostArticleText({ linkUrl: LINK_URL, maxChars: 100 })).toEqual({
		kind: "page",
		text: "Flat burrs.",
	})
	expect(ingestUrl.loadStoredPage).toHaveBeenCalledWith(LINK_URL, { isStaleTextAccepted: true, maxChars: 100 })
	expect(sentQueries).toEqual([])
})

test("a page with no stored text reads its link preview's title and description, a paragraph each", async () => {
	stubArticleText({ resourceId: "resource-1", isUnsafe: false, markdown: null }, ["An essay", "On burrs."])
	expect(await loadLinkTopicPostArticleText({ linkUrl: LINK_URL })).toEqual({
		kind: "linkPreview",
		text: "An essay\n\nOn burrs.",
	})

	// a page no Resource holds reads its preview the same way, and a preview with a title alone gives the title
	mock.restore()
	stubArticleText(null, ["An essay", null])
	expect(await loadLinkTopicPostArticleText({ linkUrl: LINK_URL })).toEqual({ kind: "linkPreview", text: "An essay" })
})

test("a page marked unsafe and a link with neither page text nor a link preview have no text", async () => {
	// an unsafe page reads no preview either
	const unsafeQueries = stubArticleText({ resourceId: "resource-1", isUnsafe: true, markdown: "Flat burrs." }, [
		"An essay",
		"On burrs.",
	])
	expect(await loadLinkTopicPostArticleText({ linkUrl: LINK_URL })).toBeNull()
	expect(unsafeQueries).toEqual([])

	// no stored text and no ready preview
	mock.restore()
	stubArticleText(null, null)
	expect(await loadLinkTopicPostArticleText({ linkUrl: LINK_URL })).toBeNull()
})
