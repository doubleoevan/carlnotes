import { expect, test } from "bun:test"
import { readSkillProposals } from "./proposeSkillEntries"
import { renderSkillPublication } from "./renderSkillPublication"

// Keep an actual validated proposal at the publication boundary.
const checkedEntry = (
	await readSkillProposals(
		JSON.stringify({
			changes: ["Removed adapter"],
			entries: [{ check: { mode: "import", path: "hono/bun" }, replacement: "Use the separate Bun adapter." }],
		}),
		{
			name: "hono",
			url: "https://github.com/honojs/hono/blob/main/docs/MIGRATION.md",
			version: "5.0.6",
			versions: ["4.13.28", "5.0.0", "5.0.6"],
			text: "v5.0.0 removed the hono/bun subpath.",
		},
	)
)[0]!.entry!
const skillTopicId = "941f0e98-fd31-455b-b6ef-2cb99042d671"
test("credit only a public Topic and describe the checked versions without changing proof inputs", () => {
	const path = "skills/hono/SKILL.md"
	const files = renderSkillPublication("hono", [checkedEntry], skillTopicId, 1)
	const skillMarkdown = files[path]!
	expect(skillMarkdown).toContain(
		`# hono\n\nTested and kept up to date by [CarlNotes](https://carlnotes.com/topics/${skillTopicId})`,
	)
	expect(skillMarkdown).toContain(
		"Lists tested changes in the npm package hono, versions 5.0.0 to 5.0.6, with fixes. Use when writing, reviewing or upgrading code that imports hono.",
	)
	expect(skillMarkdown.split("---")[1]).not.toContain("CarlNotes")
	// Confirm that agent guidance and a working local anchor precede the detail.
	expect(skillMarkdown).toContain("lockfile")
	expect(skillMarkdown).toContain("target version")
	expect(skillMarkdown).toContain("](#change-1)")
	expect(skillMarkdown.split("### Change 1")[0]).toContain(checkedEntry.why)
	expect(JSON.parse(files["skills/hono/coverage.json"]!).format).toBe(2)
	// Reject anything but the assigned ID, even if a proposed URL looks local.
	for (const invalidTopicId of [
		null,
		"",
		`${skillTopicId}\n`,
		`${skillTopicId}/../path`,
		"https://carlnotes.com@other.invalid",
		`${skillTopicId}?x`,
	]) {
		expect(() => renderSkillPublication("hono", [checkedEntry], invalidTopicId)).toThrow()
	}
	expect(renderSkillPublication("hono", [], null)).toEqual({})
})

test("bound the index, keep one link per guide and link every numbered detail", () => {
	const entries = Array.from({ length: 200 }, (_, i) => ({ ...checkedEntry, id: `item-${i}` }))
	const files = renderSkillPublication("hono", entries, skillTopicId)
	const skillIndex = files["skills/hono/SKILL.md"]!
	// Count the newline-terminated index separately from its details.
	expect(skillIndex.split("\n").length).toBeLessThanOrEqual(401)
	expect(skillIndex.split(checkedEntry.source)).toHaveLength(2)
	const detailLinks = Array.from(skillIndex.matchAll(/\]\((references\/changes-\d+\.md)#change-(\d+)\)/g))
	expect(detailLinks).toHaveLength(200)
	// Read every destination and check ordering against reversed input.
	for (const detailLink of detailLinks) {
		expect(files[`skills/hono/${detailLink[1]}`]).toContain(`### Change ${detailLink[2]}\n`)
	}
	expect(renderSkillPublication("hono", [...entries].reverse(), skillTopicId)).toEqual(files)
	expect(() => renderSkillPublication("hono", [...entries, { ...checkedEntry, id: "extra" }], skillTopicId)).toThrow()
})

test("list each checked major in registry order and keep long descriptions within the agent limit", () => {
	const entries = Array.from({ length: 100 }, (_, i) => {
		const major = i + 1
		return {
			...checkedEntry,
			id: `major-${major}`,
			range: `>=${major}.0.0 <${major + 1}.0.0`,
			changedAt: `${major}.0.0`,
			checkedThrough: `${major}.0.10`,
		}
	})
	// Confirm the ordered endpoints and a second guide each appear exactly once.
	const earlierEntry = entries[1]!
	const laterEntry = { ...entries[9]!, source: "https://github.com/honojs/hono/blob/main/docs/change.md" }
	const twoMajorVersions = renderSkillPublication("hono", [laterEntry, earlierEntry], skillTopicId)[
		"skills/hono/SKILL.md"
	]!
	expect(twoMajorVersions).toContain("versions 2.0.0 to 2.0.10, 10.0.0 to 10.0.10")
	expect(twoMajorVersions.split(laterEntry.source)).toHaveLength(2)
	expect(twoMajorVersions.split(earlierEntry.source)).toHaveLength(2)
	// Fall back to major numbers without truncating a version.
	const longHistory = renderSkillPublication("hono", entries, skillTopicId)["skills/hono/SKILL.md"]!
	const description = longHistory.split("\n")[2]!.slice("description: ".length)
	expect(description.length).toBeLessThan(1024)
	expect(description).toContain("major versions 1, 2, 3,")
	expect(description).toContain("99, 100, with fixes.")
})
