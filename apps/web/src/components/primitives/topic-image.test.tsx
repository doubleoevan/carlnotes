import { expect, test } from "bun:test"
import { toTopicImageUrls } from "@carlnotes/contracts/topicImages"
import { renderToStaticMarkup } from "react-dom/server"
import { TopicImage } from "./topic-image"

test("only the lead image loads eagerly at high priority and every topic image decodes asynchronously", () => {
	const image = toTopicImageUrls("fixture", "hash")
	const props = { image, name: "Test Topic", size: "page" as const }
	const lead = renderToStaticMarkup(<TopicImage {...props} priority />)
	const later = renderToStaticMarkup(<TopicImage {...props} />)

	expect(lead).toContain('loading="eager"')
	expect(lead).toMatch(/fetchpriority="high"/i)
	expect(later).toContain('loading="lazy"')
	expect(later).not.toMatch(/fetchpriority="high"/i)
	for (const markup of [lead, later]) {
		expect(markup).toContain('decoding="async"')
		expect(markup).toContain(image.page.url2x)
	}
})
