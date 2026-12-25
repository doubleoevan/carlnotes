// tests for the sitemap index and the sitemaps it links to
import { expect, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool, toCountRow } from "@carlnotes/db/connectionPoolStub"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { documentsRoute } from "./documents"
import { SITEMAP_PAGE_LIMIT, toSitemapIndexXml, toSitemapXml } from "./sitemap"

const APP_URL = "https://carlnotes.com"

// one published Topic Post's sitemap row
function toTopicPostRow(id: string): unknown[] {
	return [id, "Light Roasts", new Date("2026-11-01T10:00:00Z"), new Date("2026-11-01T10:05:00Z"), "topic-1", "Coffee"]
}

// the index links the fixed pages, and as many sitemaps as each kind of public page fills
test("the index links the fixed pages and every sitemap of a kind of page", async () => {
	// one post more than a sitemap lists, and no page of another kind
	stubConnectionPool(({ text }) => {
		const pageCount = text.includes('from "topic_posts"') ? SITEMAP_PAGE_LIMIT + 1 : 0
		return [toCountRow(pageCount)]
	})
	try {
		const sitemapIndexXml = await toSitemapIndexXml(APP_URL)
		const sitemapUrls = [...sitemapIndexXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, sitemapUrl]) => sitemapUrl)
		expect(sitemapUrls).toEqual([
			"https://carlnotes.com/sitemaps/pages.xml",
			"https://carlnotes.com/sitemaps/topic-posts-1.xml",
			"https://carlnotes.com/sitemaps/topic-posts-2.xml",
		])
	} finally {
		restoreConnectionPool()
	}
})

// the fixed pages list the static routes and never the docs or the component browser
test("the fixed pages' sitemap leaves the docs and the component browser out", async () => {
	const sitemapXml = await toSitemapXml({ appUrl: APP_URL, sitemapName: "pages", blogPaths: ["/blog"] })
	for (const path of ["", "/plans", "/specials", "/specials/day", "/releases", "/blog"]) {
		expect(sitemapXml).toContain(`<loc>https://carlnotes.com${path}</loc>`)
	}
	expect(sitemapXml?.split("<loc>https://carlnotes.com/trust</loc>")).toHaveLength(2)

	// the docs site and the component browser are not listed
	expect(sitemapXml).not.toContain("/docs/")
	expect(sitemapXml).not.toContain("/nightshift")
})

// the sitemap lists a public Topic's published Topic Post, and its read leaves every other Topic's posts out
test("the sitemap lists the Topic Posts of public topics alone", async () => {
	const sentQueries = stubConnectionPool(() => [toTopicPostRow("post-1")])
	try {
		// the post's page is listed at its path, dated by its edit
		const sitemapXml = await toSitemapXml({ appUrl: APP_URL, sitemapName: "topic-posts-1" })
		expect(sitemapXml).toContain("<loc>https://carlnotes.com/topics/topic-1/coffee/posts/post-1/light-roasts</loc>")
		expect(sitemapXml).toContain("<lastmod>2026-11-01T10:05:00.000Z</lastmod>")

		// the read keeps public Topics and published posts alone
		expect(sentQueries[0]?.text).toContain('"topics"."visibility" = $1')
		expect(sentQueries[0]?.values).toEqual(["public", 500])
		expect(sentQueries[0]?.text).toContain('"topic_posts"."published_at" is not null')
	} finally {
		restoreConnectionPool()
	}
})

// a sitemap skips the rows of the ones before it, then follows the last id, and stops at its limit
test("one sitemap reads one range of ids and no more pages than its limit", async () => {
	// every read returns a full page of posts
	let readCount = 0
	const sentQueries = stubConnectionPool(() => {
		readCount++
		return Array.from({ length: 500 }, (_, index) => toTopicPostRow(`post-${readCount}-${index}`))
	})
	try {
		// the second sitemap stops at its limit
		const sitemapXml = await toSitemapXml({ appUrl: APP_URL, sitemapName: "topic-posts-2" })
		expect(sitemapXml?.match(/<url>/g)).toHaveLength(SITEMAP_PAGE_LIMIT)
		expect(sentQueries).toHaveLength(SITEMAP_PAGE_LIMIT / 500)

		// the first read skips one sitemap's rows, and the next one starts after the last id
		expect(sentQueries[0]?.values).toEqual(["public", 500, SITEMAP_PAGE_LIMIT])
		expect(sentQueries[1]?.values).toEqual(["public", "post-1-499", 500])
	} finally {
		restoreConnectionPool()
	}
})

// a name the index never links to is not found
test("an unknown sitemap and one past the last are not found, and add no key to Redis", async () => {
	const storedValueByKey = stubRedisClient()
	stubConnectionPool()
	try {
		// a kind the index has no sitemaps of, a number of zero, no number, an object's own key, and one past the last
		for (const sitemapFile of ["profiles-1", "topics-0", "topics", "constructor-1", "topics-9"]) {
			expect((await documentsRoute.request(`/sitemaps/${sitemapFile}.xml`)).status).toBe(404)
		}

		// Redis holds the index alone
		expect([...storedValueByKey.keys()]).toHaveLength(1)
	} finally {
		restoreConnectionPool()
		restoreRedisClient()
	}
})
