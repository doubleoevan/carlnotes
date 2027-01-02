import { expect, test } from "bun:test"
import type { SkillEvidence } from "@carlnotes/contracts/packageSkills"
import {
	isUpgradePage,
	joinFixSections,
	listExplainedVersions,
	orderGuideSections,
	releaseGuideSections,
	toUpgradePageMajorVersion,
} from "./skillGuideSections"
import { isFixText } from "./skillMigrationAdvice"

// a page about an upgrade of a package that has published 1.0.0, 2.0.0 and 2.1.0, and the package's changelog
const UPGRADE_PAGE = {
	name: "kit",
	version: "2.1.0",
	versions: ["1.0.0", "2.0.0", "2.1.0"],
	url: "https://kit.dev/v2/changelog",
}
const CHANGELOG_PAGE = { ...UPGRADE_PAGE, url: `https://github.com/demo/kit/blob/${"a".repeat(40)}/CHANGELOG.md` }

const toSectionTexts = (guideSections: SkillEvidence[]): string[] => guideSections.map(({ text }) => text)

test("every section starts with the heading of its release, and the fixes get sections of their own", () => {
	const guideText = [
		"## 2.1.0",
		"### Fixes",
		"oldValue ".repeat(900),
		"## Migration from 1.0 to 2.0",
		"- Removed publicAPI. ".repeat(650),
		"## 1.0.0",
		"Removed earlier.",
	].join("\n")
	const { false: changeSections = [], true: fixSections = [] } = Object.groupBy(
		releaseGuideSections(UPGRADE_PAGE, guideText),
		({ text }) => String(isFixText(text)) as "true" | "false",
	)

	// Check every chunk against the intended release.
	expect(changeSections.length).toBeGreaterThan(1)
	for (const changeSection of changeSections) {
		expect(changeSection.version).toBe("2.0.0")
		expect(changeSection.text).toStartWith("## v2.0.0")
		expect(changeSection.text).not.toMatch(/earlier|oldValue/)
	}

	// The fixes keep their own release too.
	expect(fixSections.length).toBeGreaterThan(1)
	for (const fixSection of fixSections) {
		expect(fixSection.version).toBe("2.1.0")
		expect(fixSection.text).toStartWith("## v2.1.0\n### Fixes\n")
		expect(fixSection.text).toContain("oldValue")
	}
})

test("keep each migration heading with its own examples and retain small removals", () => {
	const guideLines = [
		"## 2.0.0",
		"### Module layout",
		"Removed require support. ".repeat(16),
		"### Routes",
		"A trailing parameter now throws. ".repeat(24),
		"### Removed legacy",
	]
	const guideSections = releaseGuideSections(UPGRADE_PAGE, guideLines.join("\n"))
	expect(guideSections).toHaveLength(3)
	expect(guideSections[0]?.text).toContain("Module layout")
	// Keep neighboring headings in separate sections.
	expect(guideSections[0]?.text).not.toContain("Routes")
	expect(guideSections[1]?.text).toContain("Routes")
	expect(guideSections[2]?.text).toContain("Removed legacy")
	expect(guideSections.every((guideSection) => guideSection.text.startsWith("## v2.0.0\n"))).toBeTrue()
})

test("bound a dense list and skip a repeated navigation footer without losing any migration", () => {
	const removalLines = Array.from({ length: 19 }, (_, index) => "- Removed old_" + index + ".")
	const guideText = [
		"## 2.0.0",
		"On this page",
		"### Removed types",
		...removalLines,
		"### Removed exports",
		"The legacy global is no longer exported.",
		"### Removed settings",
		"Old settings have no effect on new callers.",
		"###",
		"On this page",
		"Removed types",
		"Removed exports",
		"Removed settings",
	].join("\n")
	const guideSections = releaseGuideSections(UPGRADE_PAGE, guideText)
	const joinedSectionText = toSectionTexts(guideSections).join("\n")
	expect(joinedSectionText.split("On this page")).toHaveLength(2)
	const lastChangeLine = "Removed a final setting at the end of the document."
	const extendedGuideSections = releaseGuideSections(UPGRADE_PAGE, guideText + "\n" + lastChangeLine)
	expect(extendedGuideSections.at(-1)?.text).toContain(lastChangeLine)
	// Check that each migration appears once and each request stays small.
	for (const removalLine of removalLines) {
		expect(joinedSectionText.split(removalLine)).toHaveLength(2)
	}
	for (const guideSection of guideSections) {
		expect(guideSection.text.match(/- Removed old_/g)?.length ?? 0).toBeLessThanOrEqual(6)
	}
})

// a package with its newest releases, a heading of its changelog, and the release that the heading names
const RELEASE_HEADINGS: [packageName: string, versions: string[], heading: string, version: string | undefined][] = [
	["kit", ["2.1.0"], "## [2.1.0] - 2026-12-01", "2.1.0"],
	[
		"vite",
		["8.4.6"],
		"## <small>[8.4.6](https://github.com/a/b/compare/v8.4.5...v8.4.6) (2026-12-24)</small>",
		"8.4.6",
	],
	["github.com/gin-gonic/gin", ["v1.13.0"], "## Gin v1.13.0", "v1.13.0"],
	["@acme/kettle", ["2.1.0"], "## @acme/kettle 2.1.0", "2.1.0"],
	["@acme/kettle", ["2.1.0"], "## @acme/kettle@2.1.0", "2.1.0"],
	["@acme/kettle", ["2.1.0"], "## @other/kettle@2.1.0", undefined],
	["kettle", ["2.1.0"], "### 2.1.0", "2.1.0"],
	["kettle", ["2.1.0", "2.1.0.1"], "### 2.1.0.1", "2.1.0.1"],
	["kettle", ["2.0.0"], "# Migration from v1", "2.0.0"],
	["kettle", ["2.0.0"], "# Upgrading from Kettle 1.x", "2.0.0"],
	// the headings of another package, another upgrade, and a runtime
	["kettle", ["2.1.0"], "## Teapot 2.1.0", undefined],
	["kettle", ["3.0.0"], "# Migration from v1", undefined],
	["kettle", ["2.0.0"], "# Migration from Teapot 1", undefined],
	["kettle", ["2.1.0"], "## 22.12 is the new minimum", undefined],
	["kettle", ["2.1.0"], "### 2.1 changes", undefined],
]

test.each(RELEASE_HEADINGS)(
	"%s with %p and the heading %s: the release is %p",
	(packageName, packageVersions, releaseHeading, expectedVersion) => {
		const changelogPage = {
			...CHANGELOG_PAGE,
			name: packageName,
			version: packageVersions.at(-1)!,
			versions: packageVersions,
		}
		const guideSections = releaseGuideSections(changelogPage, `${releaseHeading}\n- Removed \`oldName\`.`)
		expect(guideSections.map((guideSection) => guideSection.version)).toEqual(expectedVersion ? [expectedVersion] : [])
	},
)

test("a changelog keeps only its changes, and an upgrade page keeps every line", () => {
	const guideLines = [
		"## 2.1.0",
		"### Features",
		"- Added `steep`.",
		"- `boil` now waits for the water.",
		"- **docs:** removed the old guide",
		"- test: dropped the slow test",
		"- [Kettle](https://kit.dev/changed) has a new color.",
		"### Breaking changes",
		"- `pour` takes a cup.",
	]
	expect(toSectionTexts(releaseGuideSections(CHANGELOG_PAGE, guideLines.join("\n")))).toEqual([
		"## v2.1.0\n### Features\n- `boil` now waits for the water.",
		"## v2.1.0\n### Breaking changes\n- `pour` takes a cup.",
	])

	// the upgrade page also keeps the lines about its documents and its tests
	const upgradeSectionTexts = toSectionTexts(releaseGuideSections(UPGRADE_PAGE, guideLines.join("\n")))
	for (const changeLine of guideLines.slice(2).filter((guideLine) => !guideLine.startsWith("###"))) {
		expect(upgradeSectionTexts.join("\n")).toContain(changeLine)
	}
})

test("each section repeats the headings above its text", () => {
	const guideLines = [
		"## 2.0.0",
		"### Breaking",
		"#### Android",
		"- **Views**: the old view is gone",
		"#### iOS",
		"- **Text**",
	]
	expect(toSectionTexts(releaseGuideSections(CHANGELOG_PAGE, guideLines.join("\n")))).toEqual([
		"## v2.0.0\n### Breaking\n#### Android\n- **Views**: the old view is gone",
		"## v2.0.0\n### Breaking\n#### iOS\n- **Text**",
	])
})

test("a page explains every release that its headings name, even a release without a change", () => {
	const changelogText = "## 2.1.0\n- Added `steep`.\n## 2.0.0\n- Removed `boil`.\n## 1.0.0\n- Removed `heat`."
	expect(releaseGuideSections(CHANGELOG_PAGE, changelogText).map(({ version }) => version)).toEqual(["2.0.0"])
	expect(listExplainedVersions(CHANGELOG_PAGE, changelogText)).toEqual(["2.1.0", "2.0.0"])
})

test("a fix with a heading of its own stays a fix", () => {
	const changelogText = [
		"## Added\n- A lid is now required.",
		"## Bug fixes\n\n### The cup\nIt no longer leaks.\n\n### The lid\nIt fits.",
	].join("\n")
	const [changeSection, fixSection, ...otherSections] = releaseGuideSections(
		{ ...CHANGELOG_PAGE, pageVersion: "2.1.0" },
		changelogText,
	)

	// both fixes stand below one heading, and no other section names them
	expect(changeSection?.text).toBe("## v2.1.0\n## Added\n- A lid is now required.")
	expect(fixSection?.text).toBe("## v2.1.0\n### Fixes\n##### The cup\nIt no longer leaks.\n\n##### The lid\nIt fits.")
	expect(isFixText(fixSection!.text)).toBe(true)
	expect(otherSections).toEqual([])
})

test("breaking sections come first and the fixes of several releases share a last section", () => {
	const toChangelogSection = (sectionFields: { version: string; text: string; url?: string }): SkillEvidence => ({
		...CHANGELOG_PAGE,
		...sectionFields,
	})
	const fixSections = ["2.1.0", "2.0.1"].map((version) =>
		toChangelogSection({ version, text: `## v${version}\n### Fixes\n- Fixed the lid of ${version}.` }),
	)
	const changeSection = toChangelogSection({ version: "2.1.0", text: "## v2.1.0\n- `boil` now waits." })
	const removalSection = toChangelogSection({ version: "2.1.0", text: "## v2.1.0\n### Removed\n- `heat`" })
	const firstReleaseSection = toChangelogSection({ version: "2.0.0", text: "## v2.0.0\n- `pour` takes a cup." })
	const upgradePageSection = toChangelogSection({
		version: "2.1.0",
		text: "## v2.1.0\nUse a cup.",
		url: UPGRADE_PAGE.url,
	})

	// each release stands above its fixes in one section
	const orderedSections = joinFixSections(
		orderGuideSections([...fixSections, changeSection, removalSection, firstReleaseSection, upgradePageSection]),
		[],
	)
	expect(orderedSections.slice(0, 4)).toEqual([removalSection, firstReleaseSection, upgradePageSection, changeSection])
	expect(toSectionTexts(orderedSections.slice(4))).toEqual([
		"## v2.1.0\n### Fixes\n#### v2.1.0\n- Fixed the lid of 2.1.0.\n#### v2.0.1\n- Fixed the lid of 2.0.1.",
	])
	expect(isFixText(orderedSections[4]!.text)).toBe(true)
})

test("the joined fixes stay below the size of one section", () => {
	const fixSections = Array.from({ length: 5 }, (_, index) => ({
		...CHANGELOG_PAGE,
		text: `## v2.1.0\n### Fixes\n- Fixed part ${index}: ${"lid ".repeat(250)}`,
	}))
	const joinedSections = joinFixSections(fixSections, [])
	expect(joinedSections).toHaveLength(3)
	expect(joinedSections.every(({ text }) => text.length < 2_400)).toBe(true)
})

test("a newer release changes no section of fixes that the job has already read", () => {
	// each section has room for two releases
	const toFixSection = (version: string): SkillEvidence => ({
		...CHANGELOG_PAGE,
		version,
		text: `## v${version}\n### Fixes\n- Fixed the lid of ${version}: ${"lid ".repeat(250)}`,
	})
	const fixSections = ["2.1.3", "2.1.2", "2.1.1", "2.1.0"].map(toFixSection)
	const alreadyReadSections = joinFixSections(fixSections, [])
	expect(alreadyReadSections.map(({ version }) => version)).toEqual(["2.1.3", "2.1.1"])

	// one section was cut off and read in two halves
	const [sectionHeadings, ...releaseFixTexts] = alreadyReadSections[1]!.text.split("\n#### ")
	const halfSections = releaseFixTexts.map((releaseFixText) => ({
		...alreadyReadSections[1]!,
		text: `${sectionHeadings}\n#### ${releaseFixText}`,
	}))

	// only the fixes of the newer release are left to read
	const newerFixSections = [toFixSection("2.1.4"), ...fixSections]
	const joinedSections = joinFixSections(newerFixSections, [...alreadyReadSections, ...halfSections])
	expect(joinedSections.slice(0, 2)).toEqual(alreadyReadSections)
	expect(joinedSections.slice(2)).toEqual(joinFixSections(newerFixSections.slice(0, 1), []))
})

// the addresses of pages, the major version that each page names, and whether the page is about an upgrade
const PAGE_ADDRESSES: [url: string, major: string | undefined, isAboutUpgrade: boolean][] = [
	["https://zod.dev/v4/changelog", "4", true],
	["https://vite.dev/guide/migration", undefined, true],
	["https://ai-sdk.dev/docs/migration-guides/migration-guide-7-0", "7", true],
	["https://react.dev/blog/2024/04/25/react-19-upgrade-guide", undefined, true],
	["https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/", undefined, false],
	["https://github.com/demo/upgrade-kit/blob/main/CHANGELOG.md", undefined, false],
	["https://github.com/demo/kit/blob/main/docs/upgrading/version-16.mdx", "16", true],
	["https://github.com/demo/kit/blob/main/docs/upgrading-to-2.md", "2", true],
	["https://github.com/demo/kit/releases/tag/v2.0.0", undefined, false],
]

test.each(PAGE_ADDRESSES)(
	"the page %s names the major version %p, about an upgrade: %p",
	(url, expectedMajorVersion, isAboutUpgrade) => {
		expect(toUpgradePageMajorVersion(url)).toBe(expectedMajorVersion)
		expect(isUpgradePage(url)).toBe(isAboutUpgrade)
	},
)
