// compares the check of a section's release with the reader of the writer's responses, which refuses an entry without one
import { expect, test } from "bun:test"
import { hasNamedRelease, isReleasePage } from "./hasNamedRelease"
import { readSkillProposals } from "./proposeSkillEntries"
import type { SkillEvidence } from "./skillGuideSources"

// a section of a package that has published 3.0.0, 4.0.0 and 4.1.0
function createGuideSection(guideSection: Partial<SkillEvidence>): SkillEvidence {
	const versions = ["3.0.0", "4.0.0", "4.1.0"]
	return { name: "lib", url: "https://lib.dev/guide", version: "4.1.0", versions, text: "", ...guideSection }
}

// a writer's response with one removed export, which needs nothing from the section but its name and the release
const REMOVED_EXPORT_RESPONSE = JSON.stringify({
	changes: ["oldName is removed"],
	entries: [{ check: { mode: "export", path: "lib", member: "oldName" }, replacement: "newName" }],
})

// headings of a section, the address of its page, and whether the two name a release
const SECTION_HEADINGS: [heading: string, url: string, isReleaseNamed: boolean][] = [
	["## v4.1.0", "https://lib.dev/guide", true],
	["## 4.0.0 (2026-01-01)", "https://lib.dev/guide", true],
	["## v4", "https://lib.dev/guide", true],
	["## Breaking changes", "https://github.com/lib/lib/releases/tag/v4.0.0", true],
	["## Breaking changes", "https://lib.dev/guide", false],
	["## v5.0.0", "https://lib.dev/guide", false],
]

test.each(SECTION_HEADINGS)("the section %s of %s names its release: %p", (heading, url, isReleaseNamed) => {
	const guideSection = createGuideSection({ url, text: `${heading}\n\nRemoved oldName. Use newName instead.` })
	expect(hasNamedRelease(guideSection)).toBe(isReleaseNamed)

	// the reader refuses a sound entry exactly if the section names no release
	const [skillProposal] = readSkillProposals(REMOVED_EXPORT_RESPONSE, guideSection)
	expect(Boolean(skillProposal?.entry)).toBe(isReleaseNamed)
})

test("a page names its releases if most of its sections do", () => {
	const releaseSection = createGuideSection({ text: "## v4.0.0\n\nRemoved oldName." })
	const otherSection = createGuideSection({ text: "## Breaking changes\n\nRemoved oldName." })
	expect(isReleasePage([releaseSection, releaseSection, otherSection])).toBe(true)
	expect(isReleasePage([releaseSection, otherSection])).toBe(false)
	expect(isReleasePage([])).toBe(false)
})

test("a Go module's section names a release that has an earlier one", () => {
	const goModule: Partial<SkillEvidence> = {
		registry: "go",
		name: "example.com/lib",
		version: "v1.2.0",
		versions: ["v1.1.0", "v1.2.0"],
	}
	expect(hasNamedRelease(createGuideSection({ ...goModule, text: "## v1.2.0\n\nRemoved OldName." }))).toBe(true)
	expect(hasNamedRelease(createGuideSection({ ...goModule, text: "## Changes\n\nRemoved OldName." }))).toBe(false)
	expect(hasNamedRelease(createGuideSection({ ...goModule, text: "## v1.1.0\n\nRemoved OldName." }))).toBe(false)
})
