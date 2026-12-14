// the topic widget's route as the server renders it: a public topic's widget, the not-found line with a 404 for every
// topic it may not show, and the read-failed line for a read that failed
import { afterAll, beforeAll, expect, test } from "bun:test"
import type { PageHead } from "@carlnotes/contracts/pageHead"
import { toTestTopicResponse } from "@carlnotes/contracts/topicFeedTestFixtures"
import { RouterProvider } from "@tanstack/react-router"
import { renderToString } from "react-dom/server"
import { loadRouter } from "./-loadRouter"

// the topic's head and its name, which a not-found render never shows
const TOPIC_NAME = "Espresso secrets"
const TOPIC_HEAD = {
	title: `${TOPIC_NAME} — CarlNotes`,
	cardTitle: TOPIC_NAME,
	description: "Carl reads the espresso news.",
	canonicalUrl: "https://carlnotes.com/topics/public-topic/espresso-secrets",
	cardUrl: "https://carlnotes.com/topics/public-topic/espresso-secrets",
	imageUrl: "https://carlnotes.com/api/topics/public-topic/preview.png",
	feedUrl: null,
	isIndexed: true,
	jsonLd: null,
} satisfies PageHead

// each topic's page read as the api returns it. any other id responds 404
const topicResponse = (visibility: "public" | "private" | "invite") =>
	toTestTopicResponse({ id: `${visibility}-topic`, name: TOPIC_NAME, visibility })
const PAGE_READS: Record<string, () => Response> = {
	"public-topic": () =>
		Response.json({ head: TOPIC_HEAD, topic: topicResponse("public"), topicGate: null, isTopicWidgetShown: true }),
	"blocked-topic": () =>
		Response.json({ head: TOPIC_HEAD, topic: topicResponse("public"), topicGate: null, isTopicWidgetShown: false }),
	"private-topic": () => Response.json({ head: TOPIC_HEAD, topic: null, topicGate: null, isTopicWidgetShown: false }),
	"invite-topic": () =>
		Response.json({
			head: TOPIC_HEAD,
			topic: null,
			topicGate: { error: "forbidden", gatedVisibility: "invite", topicName: TOPIC_NAME },
			isTopicWidgetShown: false,
		}),
	"failing-topic": () => Response.json({ error: "unavailable" }, { status: 500 }),
}

// the real fetch, restored after the tests
const realFetch = globalThis.fetch

// a fake fetch that serves the page reads above in place of the api
function fakeFetch(input: RequestInfo | URL): Promise<Response> {
	const requestUrl = new URL(input instanceof Request ? input.url : input.toString())
	const topicId = requestUrl.pathname.match(/^\/api\/topics\/([^/]+)\/page$/)?.[1] ?? ""
	return Promise.resolve(PAGE_READS[topicId]?.() ?? Response.json({ error: "not found" }, { status: 404 }))
}

// swap the fake fetch in for these tests, and restore the real fetch after
beforeAll(() => {
	globalThis.fetch = fakeFetch as typeof fetch
})
afterAll(() => {
	globalThis.fetch = realFetch
})

// render the widget's route for a topic id, with its status
async function renderTopicWidget(topicId: string, search = ""): Promise<{ html: string; status: unknown }> {
	const { router, serverLoadResult } = await loadRouter(`/embed/topics/${topicId}${search}`)
	return { html: renderToString(<RouterProvider router={router} />), status: serverLoadResult }
}

test("a public topic renders its widget with the theme script", async () => {
	const { html, status } = await renderTopicWidget("public-topic", "?theme=dark")
	expect(status).toMatchObject({ type: "render", status: 200 })
	expect(html).toContain(TOPIC_NAME)
	expect(html).toContain("Carl reads the espresso news.")
	expect(html).toContain("ref=topic-widget")
	expect(html).toContain('URLSearchParams(location.search).get("theme")')
})

test("an invite, private, unknown, or admin-blocked topic renders the not-found line with a 404", async () => {
	for (const topicId of ["invite-topic", "private-topic", "unknown-topic", "blocked-topic"]) {
		const { html, status } = await renderTopicWidget(topicId)
		expect(status).toMatchObject({ type: "render", status: 404 })
		expect(html).toContain("He checked twice.")
		expect(html).not.toContain(TOPIC_NAME)
	}
})

test("a failed read renders the read-failed line", async () => {
	const { html } = await renderTopicWidget("failing-topic")
	expect(html).toContain("Try again in a minute.")
	expect(html).not.toContain(TOPIC_NAME)
})
