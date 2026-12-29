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

test("Skill pills use the same placement as Inspection pills and omit only the compact text", () => {
	// Compare the rendered pill classes on the same full and compact images.
	const image = toTopicImageUrls("fixture", "hash")
	const packageSkill = { registry: "npm" as const, name: "hono" }
	for (const size of ["page", "list", "thumbnail"] as const) {
		const props = { image, name: "Hono", size, isBadgeIconOnly: size === "list" }
		const skill = renderToStaticMarkup(<TopicImage {...props} packageSkill={packageSkill} />)
		const inspection = renderToStaticMarkup(<TopicImage {...props} inspectionKind="upgrades" />)
		const badge = /data-slot="badge" class="([^"]+)"/
		expect(skill.match(badge)?.[1]).toBeTruthy()
		expect(skill.match(badge)?.[1]).toBe(inspection.match(badge)?.[1])
		expect(skill).toContain('aria-label="Image of Hono, Skill"')
		expect(skill).toContain("lucide-cpu-ai")
		expect(skill.includes("</svg></span>Skill")).toBe(size === "page")
		expect(inspection).not.toContain("lucide-cpu-ai")
		expect(renderToStaticMarkup(<TopicImage {...props} />)).not.toContain('data-slot="badge"')
	}
})
