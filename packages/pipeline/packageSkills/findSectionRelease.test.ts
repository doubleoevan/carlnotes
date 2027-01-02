// checks that findSectionRelease and the reader of the writer's responses agree on the release of a section
import { expect, test } from "bun:test"
import { findSectionRelease } from "./findSectionRelease"
import { readSkillProposals } from "./proposeSkillEntries"
import type { SkillEvidence } from "./skillGuideSources"

// a section of a package that has published 3.0.0, 4.0.0 and 4.1.0
function createGuideSection(sectionFields: Partial<SkillEvidence>): SkillEvidence {
	const packageVersions = ["3.0.0", "4.0.0", "4.1.0"]
	return {
		name: "lib",
		url: "https://lib.dev/guide",
		version: "4.1.0",
		versions: packageVersions,
		text: "",
		...sectionFields,
	}
}

// a writer's response with one removed export. the section has to name only the export and a release
const REMOVED_EXPORT_WRITER_RESPONSE = JSON.stringify({
	changes: ["oldName is removed"],
	entries: [{ check: { mode: "export", path: "lib", member: "oldName" }, replacement: "newName" }],
})

// the heading of a section, the address of its page, and the release that the heading or the address names
const SECTION_HEADINGS: [heading: string, url: string, release: string | undefined][] = [
	["## v4.1.0", "https://lib.dev/guide", "4.1.0"],
	["## 4.0.0 (2026-01-01)", "https://lib.dev/guide", "4.0.0"],
	["## v4", "https://lib.dev/guide", "4.0.0"],
	["## Breaking changes", "https://github.com/lib/lib/releases/tag/v4.0.0", "4.0.0"],
	["## Breaking changes", "https://lib.dev/guide", undefined],
	["## v5.0.0", "https://lib.dev/guide", undefined],
]

test.each(SECTION_HEADINGS)(
	"the section %s of %s is about the release %s",
	async (sectionHeading, url, releaseVersion) => {
		const guideSection = createGuideSection({ url, text: `${sectionHeading}\n\nRemoved oldName. Use newName instead.` })
		expect(findSectionRelease(guideSection)).toBe(releaseVersion)

		// the reader refuses a valid entry only if the section names no release
		const [skillProposal] = await readSkillProposals(REMOVED_EXPORT_WRITER_RESPONSE, guideSection)
		expect(skillProposal?.entry?.changedAt).toBe(releaseVersion)
	},
)

test("a number in the first line below a release's heading does not change the release", () => {
	const sectionText = "## v4.0.0\nReverts a change of 3.0.0. Removed oldName. Use newName instead."
	expect(findSectionRelease(createGuideSection({ text: sectionText }))).toBe("4.0.0")
})

test("a section with only fixes is about the release of its heading", () => {
	const sectionText = "## v4.1.0\n### Fixes\n#### v4.1.0\n- Fixed the order of newName."
	expect(findSectionRelease(createGuideSection({ text: sectionText }))).toBe("4.1.0")
})

test("a section of a Go module needs a release with an earlier release", () => {
	const goSectionFields: Partial<SkillEvidence> = {
		registry: "go",
		name: "example.com/lib",
		version: "v1.2.0",
		versions: ["v1.1.0", "v1.2.0"],
	}
	const findGoSectionRelease = (sectionText: string): string | undefined =>
		findSectionRelease(createGuideSection({ ...goSectionFields, text: sectionText }))
	expect(findGoSectionRelease("## v1.2.0\n\nRemoved OldName.")).toBe("v1.2.0")
	expect(findGoSectionRelease("## v1.2.0\nThe minimum Go version is now 1.25.")).toBe("v1.2.0")
	expect(findGoSectionRelease("## Changes\n\nRemoved OldName.")).toBeUndefined()
	expect(findGoSectionRelease("## v1.1.0\n\nRemoved OldName.")).toBeUndefined()
})
