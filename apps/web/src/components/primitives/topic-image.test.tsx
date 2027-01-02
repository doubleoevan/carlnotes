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

test("Skill and Inspection pills match on full cards, compact headers and bare result images", () => {
	// Compare the rendered pill classes on the same full and compact images.
	const image = toTopicImageUrls("fixture", "hash")
	const packageSkill = { registry: "npm" as const, name: "hono" }
	for (const [size, isBadgeIconOnly] of [
		["page", false],
		["page", true],
		["list", true],
		["thumbnail", false],
	] as const) {
		const props = { image, name: "Hono", size, isBadgeIconOnly }
		const skill = renderToStaticMarkup(<TopicImage {...props} topic={{ topicKind: "skill", packageSkill }} />)
		const inspection = renderToStaticMarkup(
			<TopicImage {...props} topic={{ topicKind: "inspection", inspectionKind: "upgrades" }} />,
		)
		const badge = /data-slot="badge" class="([^"]+)"/
		expect(badge.test(skill)).toBe(size !== "thumbnail")
		expect(skill.match(badge)?.[1]).toBe(inspection.match(badge)?.[1])
		expect(skill).toContain('aria-label="Image of Hono, Skill"')
		expect(skill.includes("lucide-cpu-ai")).toBe(size !== "thumbnail")
		expect(skill.includes("</svg></span>Skill")).toBe(size === "page" && !isBadgeIconOnly)
		expect(inspection).not.toContain("lucide-cpu-ai")
		expect(renderToStaticMarkup(<TopicImage {...props} />)).not.toContain('data-slot="badge"')
	}
})
