// render tests for the topic widget's page: its links, its one play button, its lines, and the site font it takes
import { expect, test } from "bun:test"
import { toTestTopicFinding } from "@carlnotes/contracts/topicFeedTestFixtures"
import { TOPIC_WIDGET_FONT_MESSAGE } from "@carlnotes/contracts/topicWidgets"
import { PODCAST_STORY_FILM_EPISODE, PODCAST_STORY_FILM_TOPIC } from "@carlnotes/core/lib/podcastEpisodeStories"
import { TOPIC_NOT_FOUND_LINE } from "@carlnotes/core/lib/topicCopy"
import { act } from "react"
import { renderWithRouter } from "@/components/chat/renderWithRouter"
import { renderTestHook } from "@/lib/hookTestHarness"
import {
	TOPIC_WIDGET_EMPTY_LINE,
	TOPIC_WIDGET_READ_FAILED_LINE,
	TopicWidgetPage,
	toTopicWidgetTopic,
	useEmbeddingSiteFont,
} from "./TopicWidgetPage"

// a public topic with two findings, the first narrated by a chapter, and a podcast episode with a film
const WIDGET_TOPIC = {
	...PODCAST_STORY_FILM_TOPIC,
	visibility: "public" as const,
	findings: [
		toTestTopicFinding({ findingId: "coffee-0", fetchedAt: "2026-12-01T00:00:00.000Z" }),
		toTestTopicFinding({ findingId: "finding-2", fetchedAt: "2026-12-02T00:00:00.000Z", title: "The newer one" }),
	],
	latestPodcastEpisode: { ...PODCAST_STORY_FILM_EPISODE, pagePath: "/topics/topic-1/coffee/episodes/1/2" },
}

test("every link has the widget's ref, the findings lead the film and podcast episode, and each has Subscribe", async () => {
	const widgetHtml = await renderWithRouter(
		<TopicWidgetPage topic={WIDGET_TOPIC} description="Carl reads coffee." siteUrl="https://carlnotes.com" />,
	)

	// Keep a single link in the brand row above the topic at every frame width.
	expect(widgetHtml.match(/>Follow</g)).toHaveLength(1)
	expect(widgetHtml.indexOf(">Follow<")).toBeGreaterThan(widgetHtml.indexOf("Open CarlNotes in a new tab"))
	expect(widgetHtml.indexOf(">Follow<")).toBeLessThan(widgetHtml.indexOf(`>${WIDGET_TOPIC.name}<`))

	// Keep the description with the linked title and the findings outside the wrapping header.
	const header = widgetHtml.match(/<header\b[^>]*>([\s\S]*?)<\/header>/)?.[1]
	expect(header).toContain("<h1")
	expect(header).toContain("Carl reads coffee.")
	expect(header).not.toContain("Latest findings")

	// every href is on the site and names the ref
	const hrefs = [...widgetHtml.matchAll(/href="([^"]*)"/g)].map(([, href]) => href)
	expect(hrefs.length).toBeGreaterThan(5)
	for (const href of hrefs) {
		expect(href).toStartWith("https://carlnotes.com/")
		expect(href).toContain("ref=topic-widget")
	}

	// the findings come before the film and the podcast episode, and the newest finding is listed first
	expect(widgetHtml.indexOf("Latest findings")).toBeLessThan(widgetHtml.indexOf("Coffee Break film"))
	expect(widgetHtml.indexOf("Coffee Break film")).toBeLessThan(widgetHtml.indexOf("Coffee Break podcast"))
	expect(widgetHtml).toContain("?finding=finding-2&amp;ref=topic-widget")
	expect(widgetHtml.indexOf("The newer one")).toBeLessThan(widgetHtml.indexOf("A better cup"))

	// the narrated finding's film pill comes before its podcast pill, and the table's columns and footer are gone
	const filmPillIndex = widgetHtml.indexOf("Play film from chapter")
	expect(filmPillIndex).toBeGreaterThan(widgetHtml.indexOf("Latest findings"))
	expect(filmPillIndex).toBeLessThan(widgetHtml.indexOf("Coffee Break film"))
	expect(filmPillIndex).toBeLessThan(widgetHtml.indexOf("play episode", filmPillIndex))
	expect(widgetHtml).not.toContain(">Published<")
	expect(widgetHtml).not.toContain("Read by Carl on CarlNotes")

	// the film's Subscribe opens the page's dialog on the film feed, and the podcast's on the podcast feed
	expect(widgetHtml).toContain("/episodes/1/2?subscribe=video&amp;ref=topic-widget")
	expect(widgetHtml).toContain("/episodes/1/2?subscribe=audio&amp;ref=topic-widget")
})

test("the loader's topic keeps only the widget's fields and its five newest findings", () => {
	// a topic page read with seven findings, a day apart, and fields the widget never shows
	const findings = Array.from({ length: 7 }, (_, i) =>
		toTestTopicFinding({ findingId: `finding-${i}`, fetchedAt: `2026-12-0${i + 1}T00:00:00.000Z` }),
	)
	const topicWidgetTopic = toTopicWidgetTopic({ ...WIDGET_TOPIC, findings })
	expect(Object.keys(topicWidgetTopic).sort()).toEqual(
		["findings", "id", "image", "inspectionKind", "latestPodcastEpisode", "name", "prompt", "visibility"].sort(),
	)
	expect(topicWidgetTopic.findings.map((topicFinding) => topicFinding.findingId)).toEqual([
		"finding-6",
		"finding-5",
		"finding-4",
		"finding-3",
		"finding-2",
	])
})

test("a topic with no findings shows the empty line, and no film shows no film row", async () => {
	const widgetHtml = await renderWithRouter(
		<TopicWidgetPage
			topic={{
				...WIDGET_TOPIC,
				findings: [],
				latestPodcastEpisode: { ...WIDGET_TOPIC.latestPodcastEpisode, video: null, hasVideo: false },
			}}
			siteUrl="https://carlnotes.com"
		/>,
	)
	expect(widgetHtml).toContain(TOPIC_WIDGET_EMPTY_LINE)
	expect(widgetHtml).not.toContain("Coffee Break film")
	expect(widgetHtml).toContain("Coffee Break podcast")
})

test("a topic it may not show and a failed read show their lines and nothing of a topic", async () => {
	const notFoundHtml = await renderWithRouter(<TopicWidgetPage topic={null} siteUrl="https://carlnotes.com" />)
	const failedHtml = await renderWithRouter(
		<TopicWidgetPage topic={null} isReadFailed siteUrl="https://carlnotes.com" />,
	)
	expect(notFoundHtml).toContain(TOPIC_NOT_FOUND_LINE.replace("'", "&#x27;"))
	expect(failedHtml).toContain(TOPIC_WIDGET_READ_FAILED_LINE.replace("'", "&#x27;"))
	expect(notFoundHtml).not.toContain("Latest findings")
	expect(notFoundHtml).not.toContain(">Follow<")
	expect(failedHtml).not.toContain(">Follow<")
})

test("the widget shows the system font, takes the font list the parent window sends, and ignores any other value", async () => {
	const view = await renderTestHook(useEmbeddingSiteFont)
	try {
		// a font message from the parent window
		const sendFont = (fontFamily: unknown) =>
			act(async () => {
				window.dispatchEvent(
					new window.MessageEvent("message", {
						data: { type: TOPIC_WIDGET_FONT_MESSAGE, fontFamily },
						source: window.parent,
					}),
				)
			})
		expect(view.read()).toContain("system-ui")

		// a site's font list replaces it, and a value that is not a font list changes nothing
		await sendFont('"Inter", sans-serif')
		expect(view.read()).toBe('"Inter", sans-serif')
		await sendFont("x; background: url(https://example.com)")
		await sendFont(12)
		expect(view.read()).toBe('"Inter", sans-serif')
	} finally {
		await view.close()
	}
})
