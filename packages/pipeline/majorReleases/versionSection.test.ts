import { expect, test } from "bun:test"
import { findVersionSection } from "./versionSection"

const kettleSectionOptions = { packageVersion: "2.0.0", allowedHeadingNames: ["@acme/kettle", "acme/kettle-tools"] }

test.each([
	["Markdown", "## 2.0.0"],
	["brackets, a link and a date", "# [2.0.0](https://github.com/acme/kettle/compare/v1.9.0...v2.0.0) (2026-12-01)"],
	["a tag of HTML", '## <a name="2.0.0" />[2.0.0] - 2026-12-01'],
	["small print", "## <small>[2.0.0](https://github.com/acme/kettle/compare/v1.9.0...v2.0.0) (2026-12-01)</small>"],
	["RDoc", "=== 2.0.0 / 2026-12-01"],
	["an underline", "v2.0.0 (2026-12-01)\n==================="],
	["an underline of reStructuredText", "2.0.0 - 2026-12-01\n~~~~~~~~~~~~~~~~~~"],
	["the package's name", "## Kettle 2.0.0"],
	["the owner and the repository", "# Acme Kettle-Tools 2.0.0 (2026-12-01 00:00:00+00:00)"],
	["a date before the version", "## 2026-12-01, Version 2.0.0 (Current)"],
	["the versions of all packages", "## [1.48.0/2.0.0/0.73.0] - 2026-12-05"],
	["the way from the last version", "## Upgrading from 1.x to 2.0.0"],
	["a shorter version", "## Kettle 2.0"],
])("a heading in the form of %s names its version", (_, headingLines) => {
	const changelogText = `# Changelog\n\n## 2.0.1\n\n- Fix the lid\n\n${headingLines}\n\n- Drop the whistle\n\n## 1.9.0\n\n- Add a lid\n`
	expect(findVersionSection(changelogText, kettleSectionOptions)).toBe(`${headingLines}\n\n- Drop the whistle`)
})

test.each([
	["a preview", "## 2.0.0-rc.1"],
	["a longer version", "## 2.0.0.1"],
	["another version that ends the same", "## 12.0.0"],
	["the next version, with a link to its changes", "## [2.1.0](https://github.com/acme/kettle/compare/2.0.0..2.1.0)"],
	["another package of the repository", "## @acme/teapot@2.0.0"],
	["a tool that the version needs", "### Requires Node 2.0.0"],
	["a sentence", "- Fixed a regression in 2.0.0"],
])("%s is no heading of the version", (_, headingLine) => {
	expect(
		findVersionSection(`# Changelog\n\n${headingLine}\n\n- Drop the whistle\n`, kettleSectionOptions),
	).toBeUndefined()
})

test("the headings inside a section don't end it", () => {
	const sectionText = "## 2.0.0\n\n### Upgrading to 2.0.0\n\n### Requires Node 22.0\n\n### Removed\n\n- The whistle"
	expect(findVersionSection(`${sectionText}\n\n## v1.9.0\n\n- Add a lid`, kettleSectionOptions)).toBe(sectionText)
})

test("the exact version comes before a shorter one", () => {
	const changelogText = "# Kettle 2.0\n\nAn overview of all versions\n\n## 2.0.0\n\n- Drop the whistle"
	expect(findVersionSection(changelogText, kettleSectionOptions)).toBe("## 2.0.0\n\n- Drop the whistle")
})

test("the last section goes to the end, and a Go version has no v in a changelog", () => {
	expect(
		findVersionSection("## 2.0.0\n\n- Drop the whistle\n", { ...kettleSectionOptions, packageVersion: "v2.0.0" }),
	).toBe("## 2.0.0\n\n- Drop the whistle")
})

// the time grows only with the length of the text
test.each(["# ", "[](", "<a ", "a\n=="])("a long run of %j is read at once", (repeatedText) => {
	const startedAtMs = performance.now()
	findVersionSection(`# ${repeatedText.repeat(200_000)}`, kettleSectionOptions)
	expect(performance.now() - startedAtMs).toBeLessThan(2_000)
})
