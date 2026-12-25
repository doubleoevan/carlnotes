// a link Topic Post's page text stays private: with a sentence that only the stored page holds, no read of the Topic
// Post holds that sentence or reads the stored page, and the article text loader that the summary and the Topic Post
// Discussion read is the only way to the page from Topic Post code outside the screen
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import type { ChatLinkPreview } from "@carlnotes/contracts/chat"
import type { McpViewData } from "@carlnotes/contracts/mcpViews"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as store from "@carlnotes/db/store"
import * as url from "@carlnotes/pipeline/ingest/url"
import * as scrape from "@carlnotes/pipeline/scrape"
import { loadLinkTopicPostArticleText } from "@carlnotes/pipeline/topicPosts/linkTopicPostArticleText"
import * as linkPreviews from "../chat/linkPreviews"
import * as results from "../mcp/results"
import { toResultText, toToolHandler, VISITOR } from "../mcp/toolTestFixtures"
import * as topicPostMcpViewData from "../mcp/topicPostMcpViewData"
import { searchTopicPosts } from "../search/topicPostSearch"
import { toTopicFeedXml } from "../share/feed"
import type { TopicPreview } from "../share/topicImage"
import { toTopicPostPreview } from "../share/topicPostImage"
import { toSitemapXml } from "../sitemap"
import * as topicPostCards from "./topicPostCards"
import { toTopicPostPageHead } from "./topicPostPageHead"
import { toTopicPostResponse } from "./topicPostResponse"
import type { TopicPostRow } from "./topicPosts"
import * as topicPosts from "./topicPosts"

// a sentence of the article that its title, its note, its preview, and Carl's summary never hold
const PAGE_TEXT_MARKER = "The roaster swore the third crack was only a rumor."
const STORED_PAGE_TEXT = `Flat burrs, measured.\n\n${PAGE_TEXT_MARKER}\n\nThe end.`
const LINK_URL = "https://medium.com/@lin/flat-burrs-1a2b"

// a published link Topic Post on a public Topic, with its author's note and Carl's summary
const LINK_TOPIC_POST_ROW = {
	topicPost: {
		id: "post-1",
		topicId: "topic-1",
		authorUserId: "member-1",
		kind: "link",
		linkUrl: LINK_URL,
		linkClickCount: 3,
		title: "Flat burrs, measured",
		html: "<p>The side by side shots settled it for me.</p>",
		wordCount: 9,
		version: 2,
		createdAt: new Date("2026-11-09T11:00:00Z"),
		publishedAt: new Date("2026-11-09T12:00:00Z"),
		editedAt: null,
		summary: "Carl says the shots matter for anyone choosing a grinder.",
		imageHash: null,
		imageOrigin: null,
		imagePrompt: null,
		imageUpdatedAt: null,
		homeOrder: null,
		profileOrder: null,
		viewerCount: 4,
	},
	topic: { id: "topic-1", ownerId: "owner-1", visibility: "public", teamId: null, name: "Espresso", imageHash: null },
	author: { userId: "member-1", username: "lin", avatarSource: "generated", avatarKey: null, image: null },
	topicCounts: { viewerCount: 12, subscriberCount: 3 },
} as TopicPostRow

// the article's stored card: its title and the description from its own meta tags
const LINK_PREVIEW: ChatLinkPreview = {
	url: LINK_URL,
	title: "Flat burrs, measured",
	description: "A grinder test.",
	imagePath: null,
	faviconPath: null,
	youtubeVideoId: null,
}

// the Topic's preview, which a Topic Post's card is drawn on
const TOPIC_PREVIEW = {
	topicId: "topic-1",
	title: "Espresso",
	description: "Carl reads about espresso.",
	visibility: "public",
	keptCount: 0,
	imageHash: null,
	ownerUsername: "owner",
} as unknown as TopicPreview

// the public Topic as its feed reads it: its id, name, prompt, visibility, and owner
const TOPIC_FEED_ROW = ["topic-1", "Espresso", "Carl reads about espresso.", "public", "owner"]

// the MCP view data a Topic Post result includes, read with no database
const MCP_VIEW_DATA: McpViewData = { session: null, podcastEpisodes: [] }

// every way to the article's text, each returning the stored page with its marker
let pageTextSpies: { mock: { calls: unknown[] } }[] = []
beforeEach(() => {
	pageTextSpies = [
		spyOn(store, "getResourceContent").mockResolvedValue(STORED_PAGE_TEXT),
		spyOn(url, "loadStoredPage").mockResolvedValue({
			resourceId: "resource-1",
			isUnsafe: false,
			markdown: STORED_PAGE_TEXT,
		}),
		spyOn(scrape, "fetchContent").mockResolvedValue({ text: STORED_PAGE_TEXT, costDollars: 0 } as never),
	]
})

// put the pool and every spy back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

test("no read of a link Topic Post holds a sentence of its page, and none reads the stored page", async () => {
	stubConnectionPool()
	spyOn(linkPreviews, "loadStoredLinkPreview").mockResolvedValue(LINK_PREVIEW)

	// the page read for its author, a signed-in reader, and a visitor, the card, and the page head
	const readTexts = [
		JSON.stringify(await toTopicPostResponse("member-1", LINK_TOPIC_POST_ROW, { isCommentThreadIncluded: true })),
		JSON.stringify(await toTopicPostResponse("reader-1", LINK_TOPIC_POST_ROW)),
		JSON.stringify(await toTopicPostResponse(null, LINK_TOPIC_POST_ROW)),
		JSON.stringify(topicPostCards.toTopicPostCard(LINK_TOPIC_POST_ROW, 0)),
		JSON.stringify(
			toTopicPostPageHead({
				topicPostRow: LINK_TOPIC_POST_ROW,
				topicPreview: TOPIC_PREVIEW,
				topicPostPreview: toTopicPostPreview({
					topicPostRow: LINK_TOPIC_POST_ROW,
					topicPreview: TOPIC_PREVIEW,
					authorAvatar: null,
				}),
				appUrl: "https://carlnotes.com",
			}),
		),
	]

	// the MCP reads of the Topic Post and of its Topic's Topic Posts
	spyOn(topicPosts, "loadTopicPostRow").mockResolvedValue(LINK_TOPIC_POST_ROW)
	spyOn(topicPosts, "canReadTopicPost").mockResolvedValue(true)
	spyOn(topicPostCards, "loadTopicPostCards").mockResolvedValue([
		topicPostCards.toTopicPostCard(LINK_TOPIC_POST_ROW, 0),
	])
	spyOn(results, "loadVisibleTopic").mockResolvedValue({ id: "topic-1" } as never)
	spyOn(topicPostMcpViewData, "loadTopicPostMcpViewData").mockResolvedValue(MCP_VIEW_DATA)
	spyOn(topicPostMcpViewData, "loadTopicPostsMcpViewData").mockResolvedValue(MCP_VIEW_DATA)
	readTexts.push(toResultText(await toToolHandler("read_topic_post", VISITOR)({ topic_post_id: "post-1" })))
	readTexts.push(toResultText(await toToolHandler("read_topic_posts", VISITOR)({ topic_id: "topic-1" })))

	// the search row the Topic Post matches as, the sitemap that lists it, and its Topic's feed
	const { topicPost, topic, author } = LINK_TOPIC_POST_ROW
	const searchRow = [topicPost.id, topicPost.title, topicPost.summary, topicPost.publishedAt, null]
	stubConnectionPool(({ text }) =>
		text.includes('from "topic_posts"')
			? [[...searchRow, topic.id, topic.name, null, author.userId, author.username, "generated", null]]
			: [],
	)
	readTexts.push(JSON.stringify(await searchTopicPosts({ userId: null, isAdmin: false, query: "burrs", limit: 5 })))
	const sitemapRow = [topicPost.id, topicPost.title, topicPost.publishedAt, null, topic.id, topic.name]
	stubConnectionPool(({ text }) => (text.includes('from "topic_posts"') ? [sitemapRow] : []))
	readTexts.push((await toSitemapXml({ appUrl: "https://carlnotes.com", sitemapName: "topic-posts-1" })) ?? "")
	stubConnectionPool(({ text }) => (text.includes('from "topics" inner join "users"') ? [TOPIC_FEED_ROW] : []))
	readTexts.push((await toTopicFeedXml("topic-1", "https://carlnotes.com")) ?? "")

	// every read is built, and none holds the page's sentence
	expect(readTexts.every((readText) => readText.length > 0)).toBe(true)
	expect(readTexts.join("\n")).toContain(LINK_TOPIC_POST_ROW.topicPost.title)
	for (const readText of readTexts) {
		expect(readText).not.toContain(PAGE_TEXT_MARKER)
	}

	// no read called a way to the stored page
	for (const pageTextSpy of pageTextSpies) {
		expect(pageTextSpy.mock.calls).toHaveLength(0)
	}
})

test("the article text loader returns the stored page, and only the summary and the Topic Post Discussion import it", async () => {
	// the stored page of a safe Resource, read whole through the stored page reader
	const storedResourceRow = ["resource-1", false, "content/key", new Date("2026-01-01T00:00:00Z")]
	stubConnectionPool(({ text }) => (text.includes('from "resources"') ? [storedResourceRow] : []))
	spyOn(url, "loadStoredPage").mockRestore()
	const articleText = await loadLinkTopicPostArticleText({ linkUrl: LINK_URL })
	expect(articleText?.text).toContain(PAGE_TEXT_MARKER)

	// the modules of the api and the pipeline that name the loader, outside tests
	const importingFiles: string[] = []
	for (const folder of ["apps/api", "apps/worker", "packages/pipeline"]) {
		for await (const relativePath of new Bun.Glob("**/*.ts").scan({ cwd: folder })) {
			// read a source file's text, and keep the files that name the loader
			const isSourceFile = !relativePath.includes(".test.") && !relativePath.includes(".tsbuild/")
			const sourceFileText = isSourceFile ? await Bun.file(`${folder}/${relativePath}`).text() : ""
			if (sourceFileText.includes("loadLinkTopicPostArticleText")) {
				importingFiles.push(`${folder}/${relativePath}`)
			}
		}
	}

	// the summary and the Topic Post Discussion are the loader's only importers
	expect(importingFiles.sort()).toEqual([
		"packages/pipeline/topicPosts/linkTopicPostArticleText.ts",
		"packages/pipeline/topicPosts/topicPostDiscussions.ts",
		"packages/pipeline/topicPosts/topicPostSummaries.ts",
	])
})
