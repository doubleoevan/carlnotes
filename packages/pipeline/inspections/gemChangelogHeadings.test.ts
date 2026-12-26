// check which lines of a gem's changelog count as the heading of a version
import { expect, test } from "bun:test"
import { toVersionHeadings } from "./gemChangelogHeadings"

// the names of a gem, its repository and the owner of the repository
const PACKAGE_NAMES = ["acme-kettle", "Kettle", "acme"]

test.each([
	// Markdown and RDoc, with a date, brackets, a link, a word or the name of the gem
	["## 2.1.0", "2.1.0"],
	["# v2.1.0 / 2026-12-01", "2.1.0"],
	["## [2.1.0] - 2026-12-01", "2.1.0"],
	["## [2.1.0](https://github.com/acme/kettle/tree/v2.1.0) (2026-12-01)", "2.1.0"],
	["#### [v2.1.0.rc1] - 2026-12-01", "2.1.0.rc1"],
	["## Version 2.1.0", "2.1.0"],
	["### Release v2.1.0 (2026-12-01)", "2.1.0"],
	["## Kettle 2.1.0 (December 01, 2026) ##", "2.1.0"],
	["# acme_kettle 2.1.0", "2.1.0"],
	["=== 2.1.0 / 2026-12-01", "2.1.0"],
	["== Acme 2.1.0", "2.1.0"],
	["## 2026-12-01 v2.1.0", "2.1.0"],
	["### 2026-12-01 (2.1.0)", "2.1.0"],
	['## <a name="v2.1.0"></a>v2.1.0', "2.1.0"],
	// a line with no mark that has a date after the version, and one that is underlined
	["2.1.0 (2026-12-01)", "2.1.0"],
	["2.1.20 Dec 01 2026", "2.1.20"],
	["v2.1.0 / 2026-12-01", "2.1.0"],
	["2.1.0\n-----", "2.1.0"],
	["Kettle 2.1.0\n============", "2.1.0"],
])("reads %j as a heading", (headingText, headingVersion) => {
	expect(toVersionHeadings(`${headingText}\n\n- Add a lid\n`, PACKAGE_NAMES)).toBe(
		`## ${headingVersion}\n\n- Add a lid\n`,
	)
})

test.each([
	// another gem, a requirement, a sentence, an item of a list and a version alone on its line
	["## Teapot 2.1.0"],
	["## Upgrade to 2.1.0"],
	["## Added"],
	["### Ruby 3.4"],
	["Requires Ruby 3.4 or later."],
	["Kettle 2.1.0 is out since 2026-12-01"],
	["- 2.1.0 was withdrawn"],
	["2.1.0"],
])("leaves %j as it is", (changelogLine) => {
	const changelogText = `${changelogLine}\n\n- Add a lid\n`
	expect(toVersionHeadings(changelogText, PACKAGE_NAMES)).toBe(changelogText)
})

test("reads crafted changelogs of 300 KB in linear time", () => {
	const craftedTexts = [
		"#".repeat(300_000),
		"# ".repeat(150_000),
		"## ".concat("a".repeat(300_000)),
		`## ${"a-".repeat(150_000)} 1.0`,
		`## 1.${"0.".repeat(150_000)}`,
		`## 1.0${" ".repeat(300_000)}x`,
		`1.0 ${"2026 ".repeat(60_000)}`,
		`1.0 ${"2".repeat(300_000)}`,
		`${"1.0\n".repeat(75_000)}`,
		`1.0\n${"-".repeat(300_000)}x`,
		`## ${"[".repeat(300_000)}`,
		`## ${"<a ".repeat(100_000)}`,
		`## <a ${"b".repeat(300_000)}`,
		"## 2026-12-01 ".repeat(21_000),
	]
	for (const craftedText of craftedTexts) {
		const startedAt = performance.now()
		toVersionHeadings(craftedText, PACKAGE_NAMES)
		expect(performance.now() - startedAt).toBeLessThan(500)
	}
})
