import { afterEach, expect, mock, spyOn, test } from "bun:test"
import * as analytics from "@carlnotes/server/analytics"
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
import { recordWidgetRender } from "./renderTopicWidgetPage"

// restore mocks and remove the temporary bundle
afterEach(async () => {
	mock.restore()
	await removeTestDirectories()
})

test("the widget may be framed by any site, and the topic page and the home still may not", async () => {
	const bundleDirectory = await createBundleDirectory()
	const [topicWidgetResponse, topicPageResponse, homeResponse] = await withWorkingDirectory(bundleDirectory, () =>
		Promise.all([request("/embed/topics/topic-1"), request("/topics/topic-1/coffee"), request("/")]),
	)

	// allow framing while preserving every other restriction
	expect(topicWidgetResponse.status).toBe(200)
	expect(topicWidgetResponse.body).toBe(PAGE_HTML)
	expect(topicWidgetResponse.contentSecurityPolicy).toContain("frame-ancestors *")
	expect(topicWidgetResponse.contentSecurityPolicy).toContain("object-src 'none'")
	expect(topicWidgetResponse.contentSecurityPolicy?.replace("frame-ancestors *", "frame-ancestors 'none'")).toBe(
		topicPageResponse.contentSecurityPolicy ?? "",
	)

	// check the standard policy on both public pages
	expect(topicPageResponse.contentSecurityPolicy).toContain("frame-ancestors 'none'")
	expect(homeResponse.contentSecurityPolicy).toContain("frame-ancestors 'none'")
})

test("the widget renders as a visitor, sets no cookie, and stays out of search results", async () => {
	const bundleDirectory = await createBundleDirectory({ isCookieEchoed: true })
	const trackVisitorEventSpy = spyOn(analytics, "trackVisitorEvent").mockImplementation(() => {})
	const widgetReferer = "https://reader.example.org/private?q=hidden"

	// send a session cookie and a referring page with the embed request
	const response = await withWorkingDirectory(bundleDirectory, async () =>
		server.fetch(
			new Request("http://localhost:3000/embed/topics/topic-1", {
				headers: { cookie: SESSION_COOKIE, referer: widgetReferer },
			}),
		),
	)

	// keep the response anonymous
	expect(trackVisitorEventSpy.mock.calls).toEqual([
		["topic_widget_rendered", { entryPoint: "web", hostname: "reader.example.org" }],
	])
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

	// keep the cache lifetime and invalidation tag aligned with the Topic page
	expect(topicWidgetResponse.headers.get("Cache-Control")).toBe(topicPageResponse.headers.get("Cache-Control"))
	expect(topicWidgetResponse.headers.get("CDN-Cache-Control")).toBe(RENDERED_EDGE_CACHE_CONTROL)
	expect(topicPageResponse.headers.get("CDN-Cache-Control")).toBe(RENDERED_EDGE_CACHE_CONTROL)
	expect(topicWidgetResponse.headers.get("Cache-Tag")).toBe("rendered,topic:topic-1")
	expect(topicPageResponse.headers.get("Cache-Tag")).toBe("rendered,topic:topic-1")
})

test("only the Referer hostname leaves the server on an embed GET", () => {
	const trackVisitorEventSpy = spyOn(analytics, "trackVisitorEvent").mockImplementation(() => {})
	try {
		// exclude paths, credentials, private hostnames and queries
		const widgetUrl = "https://carlnotes.com/embed/topics/1"
		for (const widgetReferer of [
			new URL("https://docs.рф/private?key=secret").href,
			"https://Docs.Example.org:8080/private?q=secret#frag",
			"http://127.0.0.1",
			"https://x:y@example.org",
			"https://home.arpa",
			"https://printer.home.arpa/status",
			"https://Printer.HOME.ARPA./private",
		]) {
			recordWidgetRender(new Request(widgetUrl, { headers: { referer: widgetReferer } }), new Response())
		}

		// count successful renders with and without a referrer
		recordWidgetRender(new Request(widgetUrl), new Response())
		recordWidgetRender(
			new Request(widgetUrl, { headers: { referer: "https://docs.example.org/other" } }),
			new Response(),
		)

		// ignore unsuccessful reads and probes
		recordWidgetRender(new Request(widgetUrl, { method: "HEAD" }), new Response())
		recordWidgetRender(new Request(widgetUrl), new Response(null, { status: 404 }))
		expect(trackVisitorEventSpy.mock.calls).toEqual([
			["topic_widget_rendered", { entryPoint: "web", hostname: "docs.xn--p1ai" }],
			["topic_widget_rendered", { entryPoint: "web", hostname: "docs.example.org" }],
			["topic_widget_rendered", { entryPoint: "web" }],
			["topic_widget_rendered", { entryPoint: "web" }],
			["topic_widget_rendered", { entryPoint: "web" }],
			["topic_widget_rendered", { entryPoint: "web" }],
			["topic_widget_rendered", { entryPoint: "web" }],
			["topic_widget_rendered", { entryPoint: "web" }],
			["topic_widget_rendered", { entryPoint: "web", hostname: "docs.example.org" }],
		])
	} finally {
		trackVisitorEventSpy.mockRestore()
	}
})
