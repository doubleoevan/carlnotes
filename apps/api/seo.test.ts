// tests for the document routes, the seo files they serve, and a topic's description
import { expect, spyOn, test } from "bun:test"
import { readFileSync } from "node:fs"
import { hasSubstringsInOrder } from "@carlnotes/contracts/textOrderTestFixtures"
import { DAY_MS } from "@carlnotes/contracts/time"
import type { PublicTopic } from "@carlnotes/contracts/topics"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import * as analytics from "@carlnotes/server/analytics"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { documentsRoute } from "./documents"
import { loadDocsPages, toLlmsFullTxt, toLlmsTxt, toSecurityTxt, toSitemapXml, toTopicDescription } from "./seo"

// a public topic as loadPublicTopics returns it
const PUBLIC_TOPIC = {
	id: "topic-public",
	name: "Coffee gear reviews",
	description: "Grinders, kettles, and scales, reviewed.",
	feedUpdatedAt: "2026-08-20T00:00:00.000Z",
} satisfies PublicTopic

// a published podcast episode of the public topic, as loadLlmsTxtRows returns it
const PUBLIC_PODCAST_EPISODE_ROW = {
	topicId: "topic-public",
	topicName: "Coffee gear reviews",
	season: 2026,
	episodeNumber: 3,
	publishedAt: new Date("2026-08-21T00:00:00.000Z"),
	title: "A quieter grinder",
	description: "A burr set that grinds a third quieter.",
}

// one blog page in the shape loadPages returns
const BLOG_PAGE = {
	slug: "what-is-carlnotes",
	title: "What is CarlNotes",
	description: "The pitch.",
	body: "Carl reads.",
}

// the convention: an H1, a blockquote one-liner, then the linked sections
test("llms.txt follows the convention", async () => {
	const llmsTxt = toLlmsTxt({
		appUrl: "https://carlnotes.com",
		docsPages: await loadDocsPages(),
		blogPages: [BLOG_PAGE],
		publicTopics: [PUBLIC_TOPIC],
		publicPodcastEpisodeRows: [PUBLIC_PODCAST_EPISODE_ROW],
	})
	expect(llmsTxt.startsWith("# CarlNotes\n\n> ")).toBe(true)

	// a podcast episode links to its own page at a path after its topic's path, with its description
	const podcastEpisodeUrl = "https://carlnotes.com/topics/topic-public/coffee-gear-reviews/episodes/2026/3"
	expect(llmsTxt).toContain(`- [A quieter grinder](${podcastEpisodeUrl}): A burr set that grinds a third quieter.`)
	expect(llmsTxt.indexOf("## Topics")).toBeLessThan(llmsTxt.indexOf("## Coffee Break podcast with Carl and Vienna"))

	// a site with no published episode has no podcast section
	const llmsTxtOptions = { appUrl: "https://carlnotes.com", docsPages: [], blogPages: [], publicTopics: [PUBLIC_TOPIC] }
	expect(toLlmsTxt({ ...llmsTxtOptions, publicPodcastEpisodeRows: [] })).not.toContain("## Coffee Break podcast")

	// a topic links to its page by slug and id
	expect(llmsTxt).toContain("(https://carlnotes.com/topics/topic-public/coffee-gear-reviews)")

	// the sections appear in reading order
	expect(hasSubstringsInOrder(llmsTxt, ["## About", "## Docs", "## Blog", "## Topics"])).toBe(true)

	// the docs links come from the real docs tree. the entry page leads, with starlight's trailing slash
	expect(llmsTxt).toContain("(https://carlnotes.com/docs/)")
	expect(llmsTxt.indexOf("/docs/)")).toBeLessThan(llmsTxt.indexOf("/docs/quickstart/"))

	// llms.txt leaves out the component browser
	expect(llmsTxt).not.toContain("/nightshift")
})

// each document read inside its ten minutes reads Redis, so a crawler's repeat or a changed query string sends no query
test("a second sitemap, llms.txt, or Topic feed read sends no query", async () => {
	// the in-memory Redis store, and a database with no rows
	stubRedisClient()
	const sentQueries = stubConnectionPool()
	try {
		for (const documentPath of ["/sitemap.xml", "/llms.txt", "/topics/topic-1/feed.xml"]) {
			// the first read builds the document from the database
			const firstResponse = await documentsRoute.request(documentPath)
			const firstQueryCount = sentQueries.length
			expect(firstQueryCount).toBeGreaterThan(0)

			// the second read, with a new query string, returns the same document and sends nothing
			const secondResponse = await documentsRoute.request(`${documentPath}?x=1`)
			expect(sentQueries.length).toBe(firstQueryCount)
			expect(secondResponse.status).toBe(firstResponse.status)
			expect(await secondResponse.text()).toBe(await firstResponse.text())

			// the next document counts its own queries
			sentQueries.length = 0
		}
	} finally {
		restoreConnectionPool()
		restoreRedisClient()
	}
})

// llms.txt reads its topics and its podcast episodes up to 50 each
test("llms.txt reads 50 topics and 50 podcast episodes at most", async () => {
	stubRedisClient()
	const sentQueries = stubConnectionPool()
	try {
		// two reads, and each read's last value is its limit
		await documentsRoute.request("/llms.txt")
		expect(sentQueries).toHaveLength(2)
		for (const sentQuery of sentQueries) {
			expect(sentQuery.text).toContain(" limit $")
			expect(sentQuery.values.at(-1)).toBe(50)
		}

		// the podcast episode read joins the public topics instead of listing their ids
		expect(sentQueries.some((sentQuery) => sentQuery.text.includes('inner join "topics"'))).toBe(true)
	} finally {
		restoreConnectionPool()
		restoreRedisClient()
	}
})

// the long form includes the docs and blog text whole, and no topic content
test("llms-full.txt includes page bodies and no topics", async () => {
	const llmsFullTxt = toLlmsFullTxt({
		appUrl: "https://carlnotes.com",
		docsPages: await loadDocsPages(),
		blogPages: [BLOG_PAGE],
	})

	// blog title and body are present. no app topic page is, though docs section paths may mention topics
	expect(llmsFullTxt).toContain("# What is CarlNotes")
	expect(llmsFullTxt).toContain("Carl reads.")
	expect(llmsFullTxt).not.toMatch(/carlnotes\.com\/topics\//)
	expect(llmsFullTxt).not.toContain("/nightshift")
})

// the sitemap lists the static routes and never the component browser
test("the sitemap leaves the component browser out", async () => {
	// no database rows, so the sitemap holds its fixed pages alone
	stubConnectionPool()
	try {
		// a static route is listed, and the component browser is not
		const sitemapXml = await toSitemapXml("https://carlnotes.com")
		expect(sitemapXml).toContain("<loc>https://carlnotes.com/plans</loc>")
		expect(sitemapXml).toContain("<loc>https://carlnotes.com/specials</loc>")
		expect(sitemapXml).toContain("<loc>https://carlnotes.com/specials/day</loc>")
		expect(sitemapXml.split("<loc>https://carlnotes.com/trust</loc>")).toHaveLength(2)
		// exclude the separate docs and component sites
		expect(sitemapXml).not.toContain("/docs/")
		expect(sitemapXml).not.toContain("/nightshift")
	} finally {
		restoreConnectionPool()
	}
})

// the sitemap lists a public Topic's published Topic Post, and its read leaves every other Topic's posts out
test("the sitemap lists the Topic Posts of public topics alone", async () => {
	// one published post on a public Topic, with its edit time
	const sentQueries = stubConnectionPool(({ text }) =>
		text.includes('from "topic_posts"')
			? [
					[
						"post-1",
						"Light Roasts",
						new Date("2026-11-01T10:00:00Z"),
						new Date("2026-11-01T10:05:00Z"),
						"topic-1",
						"Coffee",
					],
				]
			: [],
	)
	try {
		// the post's page is listed at its path, dated by its edit
		const sitemapXml = await toSitemapXml("https://carlnotes.com")
		expect(sitemapXml).toContain("<loc>https://carlnotes.com/topics/topic-1/coffee/posts/post-1/light-roasts</loc>")
		expect(sitemapXml).toContain("2026-11-01")

		// the read keeps public Topics and published posts alone
		const topicPostQuery = sentQueries.find((sentQuery) => sentQuery.text.includes('from "topic_posts"'))
		expect(topicPostQuery?.text).toContain('"topics"."visibility" = $1')
		expect(topicPostQuery?.values).toEqual(["public", 500])
		expect(topicPostQuery?.text).toContain('"topic_posts"."published_at" is not null')
	} finally {
		restoreConnectionPool()
	}
})

// the docs loader parses the folded frontmatter every docs page uses
test("every docs page parses with a title and description", async () => {
	const docsPages = await loadDocsPages()
	expect(docsPages.length).toBeGreaterThan(5)

	// no page comes back with an empty field
	for (const docsPage of docsPages) {
		expect(docsPage.title.length).toBeGreaterThan(0)
		expect(docsPage.description.length).toBeGreaterThan(0)
		expect(docsPage.body.length).toBeGreaterThan(0)
	}
})

// the site feed responds as rss with the blog inside it
test("/feed.xml serves the site feed as rss", async () => {
	// read no releases, so the feed holds the blog alone
	stubConnectionPool()

	// capture the visit locally without opening a provider connection
	const trackVisitorEventSpy = spyOn(analytics, "trackVisitorEvent").mockImplementation(() => {})
	const restoreAnalyticsSettings = saveEnvSettings(["POSTHOG_API_KEY"])
	Bun.env.POSTHOG_API_KEY = "test"
	try {
		const response = await documentsRoute.request("/feed.xml")

		// the rss content type, and a blog link in the body
		expect(response.status).toBe(200)
		expect(response.headers.get("Content-Type")).toBe("application/rss+xml; charset=utf-8")
		const feedXml = await response.text()
		expect(feedXml).toContain("<rss")
		expect(feedXml).toContain("/blog/")

		// count the serialized items and UTF-8 bytes without retaining XML
		const feedItemCount = feedXml.split("<item>").length - 1
		expect(feedItemCount).toBeGreaterThan(0)
		await documentsRoute.request("/feed.xml", { method: "HEAD" })
		expect(trackVisitorEventSpy.mock.calls).toEqual([
			[
				"feed_served",
				{ entryPoint: "feed", format: "site", count: feedItemCount, bytes: new TextEncoder().encode(feedXml).length },
			],
		])
	} finally {
		trackVisitorEventSpy.mockRestore()
		restoreAnalyticsSettings()
		// put the pool's own query back, whether the assertions pass or not
		restoreConnectionPool()
	}
})

// the vulnerability contact file, served from the route
test("/.well-known/security.txt serves the contact file", async () => {
	const response = await documentsRoute.request("/.well-known/security.txt")

	// plain text, the contact address, and an expiry still in the future
	expect(response.status).toBe(200)
	expect(response.headers.get("Content-Type")).toBe("text/plain; charset=utf-8")
	const securityTxt = await response.text()
	expect(securityTxt.match(/^Contact: .+$/gm)).toEqual(["Contact: mailto:security@carlnotes.com"])
	expect(securityTxt).toContain("Preferred-Languages: en")
	expect(readFileSync(new URL("../../SECURITY.md", import.meta.url), "utf8")).toContain("mailto:security@carlnotes.com")
	// verify the expiration remains in the future
	const expiresAt = securityTxt.match(/Expires: (.+)/)?.[1]
	expect(new Date(expiresAt ?? 0).getTime()).toBeGreaterThan(Date.now())
})

// the llms route responds with text/plain under the topic feed's cache window
test("the llms route responds with text/plain under the shared cache window", async () => {
	const response = await documentsRoute.request("/llms-full.txt")
	expect(response.headers.get("Content-Type")).toBe("text/plain; charset=utf-8")
	expect(response.headers.get("Cache-Control")).toBe("public, max-age=900")
})

// the expiry sits about a year out, and the canonical url names this file
test("security.txt expires about a year out", () => {
	const securityTxt = toSecurityTxt("https://carlnotes.com")
	const expiresAt = new Date(securityTxt.match(/Expires: (.+)/)?.[1] ?? 0)

	// twelve months, give or take the leap difference
	const daysOut = (expiresAt.getTime() - Date.now()) / DAY_MS
	expect(daysOut).toBeGreaterThan(360)
	expect(daysOut).toBeLessThan(370)
	expect(securityTxt).toContain("Canonical: https://carlnotes.com/.well-known/security.txt")
})

// a topic's description prefers its last scan's summary, then its prompt, then its name
test("toTopicDescription falls back from the scan summary to the prompt to the name", () => {
	const summarizedTopic = { name: "Agents", prompt: "Agent releases.", scanSummary: "Agents shipped." }
	expect(toTopicDescription(summarizedTopic)).toBe("Agents shipped.")
	expect(toTopicDescription({ name: "Agents", prompt: "Agent releases.", scanSummary: null })).toBe("Agent releases.")
	expect(toTopicDescription({ name: "Agents", prompt: "", scanSummary: "" })).toBe("Agents")
})

// IndexNow reads the key from /indexnow.txt, which exists only while a key is set
test("/indexnow.txt serves the IndexNow key, and a 404 without one", async () => {
	// keep the environment's key to restore afterwards
	const restoreEnvSettings = saveEnvSettings(["INDEXNOW_KEY"])
	try {
		// a set key is the whole body
		Bun.env.INDEXNOW_KEY = "test-indexnow-key"
		const keyResponse = await documentsRoute.request("/indexnow.txt")
		expect(keyResponse.status).toBe(200)
		expect(await keyResponse.text()).toBe("test-indexnow-key")

		// an unset key has no file to serve
		delete Bun.env.INDEXNOW_KEY
		expect((await documentsRoute.request("/indexnow.txt")).status).toBe(404)
	} finally {
		// restore the key the test found
		restoreEnvSettings()
	}
})

// the plans page's old path redirects permanently to its new one
test("/pricing redirects permanently to /plans", async () => {
	const response = await documentsRoute.request("/pricing")
	expect(response.status).toBe(301)
	expect(response.headers.get("Location")).toBe("/plans")
})

// robots.txt allows crawling, keeps crawlers off the sign-in pages that every page links, and names the sitemap
test("robots.txt keeps crawlers off the sign-in pages and names the sitemap", async () => {
	const robotsTxt = await Bun.file("apps/web/public/robots.txt").text()
	expect(robotsTxt).toContain("User-agent: *\nAllow: /\nDisallow: /login\nDisallow: /signup\n")
	expect(robotsTxt).toContain("Sitemap: https://carlnotes.com/sitemap.xml")
})
