// topic widget page tests: the widget alone may be framed, renders as a visitor, sets no cookie, stays out of search
// results, and keeps the topic page's cache lifetime and tag
import { afterEach, expect, mock, test } from "bun:test"
import { RENDERED_EDGE_CACHE_CONTROL } from "../edgeCache"
import server from "../index"
import {
	createBundleDirectory,
	PAGE_HTML,
	removeTestDirectories,
	request,
	withWorkingDirectory,
} from "../indexTestFixtures"
import { SESSION_COOKIE } from "../testSession"

// put each spy back and remove the temporary directories after each test
afterEach(async () => {
	mock.restore()
	await removeTestDirectories()
})

test("the widget may be framed by any site, and the topic page and the home still may not", async () => {
	const bundleDirectory = await createBundleDirectory()
	const [topicWidgetResponse, topicPageResponse, homeResponse] = await withWorkingDirectory(bundleDirectory, () =>
		Promise.all([request("/embed/topics/topic-1"), request("/topics/topic-1/coffee"), request("/")]),
	)

	// the widget's policy differs from the default's in frame-ancestors alone
	expect(topicWidgetResponse.status).toBe(200)
	expect(topicWidgetResponse.body).toBe(PAGE_HTML)
	expect(topicWidgetResponse.contentSecurityPolicy).toContain("frame-ancestors *")
	expect(topicWidgetResponse.contentSecurityPolicy).toContain("object-src 'none'")
	expect(topicWidgetResponse.contentSecurityPolicy?.replace("frame-ancestors *", "frame-ancestors 'none'")).toBe(
		topicPageResponse.contentSecurityPolicy ?? "",
	)

	// every other page blocks framing
	expect(topicPageResponse.contentSecurityPolicy).toContain("frame-ancestors 'none'")
	expect(homeResponse.contentSecurityPolicy).toContain("frame-ancestors 'none'")
})

test("the widget renders as a visitor, sets no cookie, and stays out of search results", async () => {
	const bundleDirectory = await createBundleDirectory({ isCookieEchoed: true })
	const response = await withWorkingDirectory(bundleDirectory, async () =>
		server.fetch(new Request("http://localhost:3000/embed/topics/topic-1", { headers: { cookie: SESSION_COOKIE } })),
	)

	// the render received no cookie, and the render's own cookie never leaves
	expect(await response.text()).toBe("cookie:")
	expect(response.headers.get("Set-Cookie")).toBeNull()
	expect(response.headers.get("X-Robots-Tag")).toBe("noindex")
})

test("a visitor's widget keeps the topic page's cache lifetime and the topic's tag", async () => {
	const bundleDirectory = await createBundleDirectory()
	const [topicWidgetResponse, topicPageResponse] = await withWorkingDirectory(bundleDirectory, () =>
		Promise.all([
			server.fetch(new Request("http://localhost:3000/embed/topics/topic-1?theme=dark")),
			server.fetch(new Request("http://localhost:3000/topics/topic-1/coffee")),
		]),
	)

	// the same browser and edge lifetime, and the topic's page tag on both
	expect(topicWidgetResponse.headers.get("Cache-Control")).toBe(topicPageResponse.headers.get("Cache-Control"))
	expect(topicWidgetResponse.headers.get("CDN-Cache-Control")).toBe(RENDERED_EDGE_CACHE_CONTROL)
	expect(topicPageResponse.headers.get("CDN-Cache-Control")).toBe(RENDERED_EDGE_CACHE_CONTROL)
	expect(topicWidgetResponse.headers.get("Cache-Tag")).toBe("rendered,topic:topic-1")
	expect(topicPageResponse.headers.get("Cache-Tag")).toBe("rendered,topic:topic-1")
})
