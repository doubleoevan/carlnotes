// the web app's stylesheets: the Nightshift font stylesheet that the component browser links too, and no rule that
// slows down every change of a page in Safari
import { expect, test } from "bun:test"
import { FONT_STYLESHEET_URL } from "@carlnotes/nightshift/typography"

// the app's stylesheet, read as written
const GLOBALS_CSS = await Bun.file(new URL("./globals.css", import.meta.url)).text()

// a :has() that depends on a child's place, such as :last-child, before a sibling combinator. the place may itself have
// parentheses, as :nth-child(2) has
const SLOW_SAFARI_SELECTOR =
	/:has\((?:[^()]|\([^()]*\))*:(?:first|last|only|nth)[a-z-]*(?:[^()]|\([^()]*\))*\)[^,{}]*[+~]/

// the first import is the font stylesheet, by the exact url the source names
test("globals.css imports the Nightshift font stylesheet", () => {
	expect(GLOBALS_CSS.startsWith(`@import url("${FONT_STYLESHEET_URL}");`)).toBe(true)
})

// Safari checks such a rule against the whole page after each change of the page
test("no stylesheet has a :has() before a sibling that depends on a child's place", async () => {
	expect(".list:has(> .pager:last-child) + .list").toMatch(SLOW_SAFARI_SELECTOR)
	expect(".list:has(> .row:nth-child(2)) > .row ~ .row").toMatch(SLOW_SAFARI_SELECTOR)
	expect(".list:has(> .pager) + .list:first-child").not.toMatch(SLOW_SAFARI_SELECTOR)
	expect(".list:has(> .pager:last-child) { }\n.row + .row").not.toMatch(SLOW_SAFARI_SELECTOR)

	// read every stylesheet of the web app
	for (const filePath of new Bun.Glob("**/*.css").scanSync(import.meta.dir)) {
		const stylesheetText = await Bun.file(`${import.meta.dir}/${filePath}`).text()
		expect({ filePath, slowSelector: stylesheetText.match(SLOW_SAFARI_SELECTOR)?.[0] }).toEqual({
			filePath,
			slowSelector: undefined,
		})
	}
})
