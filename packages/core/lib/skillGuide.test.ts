import { expect, test } from "bun:test"
import { toSafeNoteMarkdown } from "./safeNoteMarkdown"
import { toSkillGuide } from "./skillGuide"
import { SKILL_STORY_TOPIC } from "./skillTopicStories"

// Use the same disjoint ranges and repeated sources readers can try in Nightshift.
const { publishedSkill } = SKILL_STORY_TOPIC
const zod4Range = ">=4.0.0 <5.0.0"
const zod3Range = ">=3.22.0 <4.0.0"

test("keep each interval, source and change in one guide", () => {
	// Check the Markdown headings and list labels for the current release.
	const guide = toSkillGuide(publishedSkill)
	expect(guide.note).toContain(zod4Range)
	expect(guide.note).toContain("## z.record")
	expect(guide.note).toContain("- **Look for**")
	expect(guide.note).toContain("- **Why**")
	expect(guide.note).toContain("- **Fix**")

	// Keep the older release and its API in the same guide.
	expect(guide.note).toContain(zod3Range)
	expect(guide.note).toContain("## z.pipeline")

	// Limit links to the stored guides and keep shell commands out of Markdown.
	expect(guide.note).toContain(". \u00a0[source](<")
	expect(guide.allowedUrls.size).toBe(2)
	expect(guide.note).not.toContain(publishedSkill.install)
})

test("keep only stored sources clickable in the guide", () => {
	const firstEntry = publishedSkill.entries[0]
	if (!firstEntry) {
		throw new Error("Expected a published change")
	}
	// Check a source with parentheses alongside an unrelated link and an image.
	const entry = { ...firstEntry, source: "https://example.org/guide_(v4)#records" }
	const entryWithOtherLinks = {
		...entry,
		fix: "[Other](https://other.example.org) ![image](https://other.example.org/image)",
	}
	const guide = toSkillGuide({ ...publishedSkill, entries: [entryWithOtherLinks] })
	expect(guide.note).toContain("**Fix**")
	expect(guide.note).toContain(entry.checkedThrough)

	// Run the safe Markdown parser used by both clients.
	const parsedGuide = JSON.stringify(toSafeNoteMarkdown(guide.note, guide.allowedUrls))
	expect(parsedGuide).toContain(`"target":"${entry.source}"`)
	expect(parsedGuide).not.toContain('"target":"https://other.example.org"')
	expect(parsedGuide).not.toContain("https://other.example.org/image")
})
