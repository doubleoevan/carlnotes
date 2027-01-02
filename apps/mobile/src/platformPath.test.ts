import { expect, test } from "bun:test"
import { hasNativeRoute, toPlatformPath } from "./platformPath"

test("canonical topic and note links retain platform routes and page context", () => {
	expect(toPlatformPath("https://carlnotes.com/topics/topic-1/coffee?sort=oldest")).toBe("/topics/topic-1?sort=oldest")
	expect(toPlatformPath("https://carlnotes.com/topics/topic-1/notes/note-1")).toBe("/topics/topic-1/notes/note-1")
	expect(toPlatformPath("https://carlnotes.com/teams/team-1/notes/note-1")).toBe("/teams/team-1/notes/note-1")
	expect(toPlatformPath("https://carlnotes.com/calendar?date=2026-12-11")).toBe("/calendar?date=2026-12-11")
})

test("public footer pages and unrelated sites retain their browser destinations", () => {
	expect(toPlatformPath("https://carlnotes.com/privacy")).toBe("https://carlnotes.com/privacy")
	expect(toPlatformPath("https://carlnotes.com/trust")).toBe("https://carlnotes.com/trust")
	expect(toPlatformPath("https://carlnotes.com/nightshift/")).toBe("https://carlnotes.com/nightshift/")
	expect(toPlatformPath("https://example.com/topics/topic-1")).toBe("https://example.com/topics/topic-1")
})

test("episode links retain season, number, and context before the generic Topic matcher", () => {
	for (const path of ["/topics/topic-1/stale-title/episodes/2026/7", "/topics/topic-1/episodes/2026/7/"]) {
		expect(toPlatformPath(`${path}?from=search#transcript`)).toBe(
			"/topics/topic-1/episodes/2026/7?from=search#transcript",
		)
	}
	expect(toPlatformPath("https://carlnotes.com/topics/topic-1/new-title/episodes/2026/7")).toBe(
		"/topics/topic-1/episodes/2026/7",
	)
	for (const url of [
		"https://example.test/topics/topic-1/title/episodes/2026/7",
		"https://carlnotes.com.evil.test/topics/topic-1/title/episodes/2026/7",
		"//example.test/topics/topic-1/episodes/2026/7",
	]) {
		expect(toPlatformPath(url)).toBe(url)
	}
})

test("Topic Post links keep the Topic's and the post's ids and drop both slugs", () => {
	for (const path of [
		"/topics/topic-1/coffee/posts/post-1/light-roasts",
		"/topics/topic-1/coffee/posts/post-1",
		"/topics/topic-1/posts/post-1/",
	]) {
		expect(toPlatformPath(`${path}?comment=c1`)).toBe("/topics/topic-1/posts/post-1?comment=c1")
	}
	expect(toPlatformPath("https://carlnotes.com/topics/topic-1/coffee/posts/post-1/light-roasts")).toBe(
		"/topics/topic-1/posts/post-1",
	)
})

test("hasNativeRoute is true for a native route path and false for any other", () => {
	for (const path of [
		"/",
		"/search?q=x",
		"/calendar",
		"/topics",
		"/topics/t1",
		"/topics/t1/episodes/2026/7",
		"/topics/t1/posts/p1",
		"/teams/t1/notes/n1",
		"/teams/t1/specials",
		"/profiles/u1/specials/topics",
		"/profiles/u1/specials/podcasts",
		"/invite/k",
	]) {
		expect(hasNativeRoute(path)).toBe(true)
	}
	for (const path of ["/terms", "/docs/quickstart", "/topics/t1/something", "/admin", "/profiles/u1/specials"]) {
		expect(hasNativeRoute(path)).toBe(false)
	}
})

test("the Topics menu destination opens in the app from a public link and retains the query", () => {
	expect(toPlatformPath("https://carlnotes.com/topics?tag=coffee")).toBe("/topics?tag=coffee")
})

test("both Weekly and Daily Specials cold links retain their window and creation intent, and chart links retain their destination", () => {
	for (const path of ["/specials", "/specials/day", "/specials/day?createTopic=1"]) {
		expect(toPlatformPath(`https://carlnotes.com${path}`)).toBe(path)
		expect(hasNativeRoute(path)).toBe(true)
	}
	expect(toPlatformPath("https://carlnotes.com/specials/")).toBe("/specials")
	expect(toPlatformPath("https://carlnotes.com/specials/day/?createTopic=1#chart")).toBe(
		"/specials/day?createTopic=1#chart",
	)
	expect(hasNativeRoute("/specials/hour")).toBe(false)
	expect(toPlatformPath("/topics/t1/coffee?finding=f1")).toBe("/topics/t1?finding=f1")
	expect(toPlatformPath("/topics/t1/coffee/episodes/2026/1?play=video")).toBe("/topics/t1/episodes/2026/1?play=video")
})

test("a Transfer Offer opens its web page, and an invite opens its native screen", () => {
	// the Activity screen links the path of an offer, and an email links the whole url
	for (const transferOfferHref of ["/invite/transfer-1", "https://carlnotes.com/invite/transfer-1/"]) {
		expect(toPlatformPath(transferOfferHref)).toBe("https://carlnotes.com/invite/transfer-1")
	}

	// the email's link says where the visit came from
	const emailHref = "https://carlnotes.com/invite/transfer-1?src=transfer-email"
	expect(toPlatformPath(emailHref)).toBe(emailHref)
	expect(hasNativeRoute("/invite/transfer-1")).toBe(false)
	expect(hasNativeRoute("/invite/topic-token")).toBe(true)
})
