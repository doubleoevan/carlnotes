// stored Topic Post summary tests: a published post's summary is written on its author's key and kept while its words
// are the ones summarized, which clears its topic's visitor pages, a draft or a missing Topic Post has none written,
// and a link Topic Post's is written from its page's stored text or else its link preview's text, with the word count
// of page text alone, while a link with neither, a failed call, and a summary that still repeats the page keep the
// stored one
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as visitorPageCaches from "@carlnotes/db/visitorPageCaches"
import * as litellm from "@carlnotes/models/litellm"
import type { LinkTopicPostArticleText } from "./linkTopicPostArticleText"
import * as linkTopicPostArticleText from "./linkTopicPostArticleText"
import * as summarizeTopicPostModule from "./summarizeTopicPost"
import { writeStoredTopicPostSummary } from "./topicPostSummaries"

// put back the connection pool and the module mocks after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// a published written Topic Post's row and a published link Topic Post's, each with its Topic's name and prompt
const WRITTEN_TOPIC_POST_ROW = [
	"Light Roasts",
	"<p>Start light.</p>",
	"written",
	null,
	"author-1",
	new Date(),
	"Coffee",
	"",
]
const LINK_URL = "https://example.com/essay"
const LINK_TOPIC_POST_ROW = [
	"An essay",
	"<p>Worth a read.</p>",
	"link",
	LINK_URL,
	"author-1",
	new Date(),
	"Home espresso",
	"Grinders",
]

test("a published post's summary is written on its author's key and stored on the post", async () => {
	// the Topic Post's title, body, kind, link, author, publish time, and Topic, the author's key, and the model's
	// summary
	const sentQueries = stubConnectionPool(({ text }) => {
		if (text.startsWith("select")) {
			return [WRITTEN_TOPIC_POST_ROW]
		}
		return text.startsWith('update "topic_posts"') ? [["topic-1"]] : []
	})

	// the visitor pages' clear, the author's key, and the model's summary
	const clearVisitorPagesSpy = spyOn(visitorPageCaches, "clearVisitorPagesOfTopic").mockResolvedValue()
	spyOn(litellm, "loadOrProvisionUserLiteLLMKey").mockResolvedValue("author-key")
	const summarizeSpy = spyOn(summarizeTopicPostModule, "summarizeTopicPost").mockResolvedValue({
		summary: "A year of roasts.",
		costDollars: 0.0004,
	})
	await writeStoredTopicPostSummary("post-1")

	// the call reads the post's own words on the author's key, and the summary is the one stored
	expect(summarizeSpy).toHaveBeenCalledWith({
		title: "Light Roasts",
		html: "<p>Start light.</p>",
		litellmApiKey: "author-key",
	})
	const updateQuery = sentQueries.find((sentQuery) => sentQuery.text.startsWith('update "topic_posts"'))
	expect(updateQuery?.values).toContain("A year of roasts.")

	// the summary is kept only while the post's title and body are the ones summarized
	expect(updateQuery?.text).toContain('case when "topic_posts"."title" = $')
	expect(updateQuery?.values).toEqual(expect.arrayContaining(["Light Roasts", "<p>Start light.</p>"]))

	// the call's cost adds to what the post's summaries cost before it
	expect(updateQuery?.text).toContain('"cost" = "topic_posts"."cost" +')
	expect(updateQuery?.values).toContain(0.0004)

	// the topic's visitor pages that show the summary leave the cache
	expect(clearVisitorPagesSpy.mock.calls).toEqual([["topic-1"]])
})

test("a draft and a missing post have no summary written", async () => {
	const summarizeSpy = spyOn(summarizeTopicPostModule, "summarizeTopicPost")

	// a draft has no publish time
	const sentQueries = stubConnectionPool(() => [
		["Draft", "<p>Not yet.</p>", "written", null, "author-1", null, "Coffee", ""],
	])
	await writeStoredTopicPostSummary("post-1")
	expect(sentQueries.some((sentQuery) => sentQuery.text.startsWith("update"))).toBe(false)

	// a deleted post has no row
	stubConnectionPool()
	await writeStoredTopicPostSummary("post-1")
	expect(summarizeSpy).not.toHaveBeenCalled()
})

// the link Topic Post's row, the update's result, the author's key, and the article's text
function stubLinkTopicPost(articleText: LinkTopicPostArticleText | null): ReturnType<typeof stubConnectionPool> {
	const sentQueries = stubConnectionPool(({ text }) => {
		if (text.startsWith("select")) {
			return [LINK_TOPIC_POST_ROW]
		}
		return text.startsWith('update "topic_posts"') ? [["topic-1"]] : []
	})
	// the cache clear, the author's key, and the article's text
	spyOn(visitorPageCaches, "clearVisitorPagesOfTopic").mockResolvedValue()
	spyOn(litellm, "loadOrProvisionUserLiteLLMKey").mockResolvedValue("author-key")
	spyOn(linkTopicPostArticleText, "loadLinkTopicPostArticleText").mockResolvedValue(articleText)
	return sentQueries
}

// a page's stored text of six words
const PAGE_TEXT = { kind: "page", text: "Flat burrs make one particle size." } as const

test("a link Topic Post's summary is written from its Topic, its page's text, and its note, and kept for that link", async () => {
	const sentQueries = stubLinkTopicPost(PAGE_TEXT)
	const summarizeSpy = spyOn(summarizeTopicPostModule, "summarizeTopicPost").mockResolvedValue({
		summary: "Why burr shape matters for espresso.",
		costDollars: 0.0004,
	})
	await writeStoredTopicPostSummary("post-1")
	expect(summarizeSpy).toHaveBeenCalledWith({
		kind: "link",
		title: "An essay",
		html: "<p>Worth a read.</p>",
		linkUrl: LINK_URL,
		pageText: "Flat burrs make one particle size.",
		isLinkPreview: false,
		topicName: "Home espresso",
		topicPrompt: "Grinders",
		litellmApiKey: "author-key",
	})

	// the summary and the article's word count are kept only while the link is the one summarized
	const updateQuery = sentQueries.find((sentQuery) => sentQuery.text.startsWith('update "topic_posts"'))
	expect(updateQuery?.values).toContain("Why burr shape matters for espresso.")
	expect(updateQuery?.text).toContain('"topic_posts"."link_url" is not distinct from $')
	expect(updateQuery?.values).toContain(LINK_URL)
	expect(updateQuery?.text).toContain('"link_word_count" = case when')
	expect(updateQuery?.values).toContain(6)
})

test("an unread page's summary is written from its link preview's text, and no word count is stored", async () => {
	// a page with no stored text, whose preview has a title and a description
	const linkPreviewText = "An essay\n\nOn burrs and particle sizes."
	const sentQueries = stubLinkTopicPost({ kind: "linkPreview", text: linkPreviewText })
	const summarizeSpy = spyOn(summarizeTopicPostModule, "summarizeTopicPost").mockResolvedValue({
		summary: "Burr shape decides the grind.",
		costDollars: 0.0004,
	})
	await writeStoredTopicPostSummary("post-1")

	// the preview's text is the page Carl reads, and the link's word count is left as it is
	expect(summarizeSpy.mock.calls[0]?.[0]).toMatchObject({
		kind: "link",
		pageText: linkPreviewText,
		isLinkPreview: true,
	})
	const updateQuery = sentQueries.find((sentQuery) => sentQuery.text.startsWith('update "topic_posts"'))
	expect(updateQuery?.values).toContain("Burr shape decides the grind.")
	expect(updateQuery?.text).not.toContain('"link_word_count"')
})

test("a link with neither text, a failed call, and a summary that still repeats the page keep the stored summary", async () => {
	// a page with no stored text and no link preview writes nothing
	const unreadQueries = stubLinkTopicPost(null)
	const summarizeSpy = spyOn(summarizeTopicPostModule, "summarizeTopicPost")
	await writeStoredTopicPostSummary("post-1")
	expect(summarizeSpy).not.toHaveBeenCalled()
	expect(unreadQueries.some((sentQuery) => sentQuery.text.startsWith("update"))).toBe(false)

	// a failed call or a spent budget throws an error before anything is written
	mock.restore()
	const failedQueries = stubLinkTopicPost(PAGE_TEXT)
	spyOn(summarizeTopicPostModule, "summarizeTopicPost").mockRejectedValue(new Error("budget spent"))
	await expect(writeStoredTopicPostSummary("post-1")).rejects.toThrow("budget spent")
	expect(failedQueries.some((sentQuery) => sentQuery.text.startsWith("update"))).toBe(false)

	// a summary that still repeats the page adds its cost and keeps the stored summary
	mock.restore()
	const repeatedQueries = stubLinkTopicPost(PAGE_TEXT)
	spyOn(summarizeTopicPostModule, "summarizeTopicPost").mockResolvedValue({ summary: null, costDollars: 0.0008 })
	await writeStoredTopicPostSummary("post-1")
	const updateQuery = repeatedQueries.find((sentQuery) => sentQuery.text.startsWith('update "topic_posts"'))
	expect(updateQuery?.text).not.toContain('"summary"')
	expect(updateQuery?.values).toContain(0.0008)
})
