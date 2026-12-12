// page text run tests: a 10 word run of the page outside its title is found, the title's own words, the title said
// in a sentence, and a 9 word run are allowed, case and punctuation never hide a run, and a page sentence with two
// words changed is found, also if it says the title
import { expect, test } from "bun:test"
import { findRepeatedPageText, toPageTextIndex } from "./pageTextRuns"

// an article's text, with a 17 word sentence and an 11 word title
const TITLE = "Why flat burrs beat conical burrs for light roast espresso shots"
const PAGE_TEXT = `${TITLE}. A flat burr grinder cuts the bean into one size, so water moves evenly through the puck.`
const PAGE_TEXT_INDEX = toPageTextIndex({ pageText: PAGE_TEXT, title: TITLE })

test("a 17 word sentence of the page is found, whatever its case and punctuation", () => {
	const summary = "Worth reading: A FLAT burr grinder cuts the bean into one size -- so water moves evenly."
	expect(findRepeatedPageText(summary, PAGE_TEXT_INDEX)).toBe("a flat burr grinder cuts the bean into one size")
})

test("the 11 word title and a 9 word run of the page are allowed", () => {
	const summary = `${TITLE} explains that a flat burr grinder cuts the bean into one.`
	expect(findRepeatedPageText(summary, PAGE_TEXT_INDEX)).toBeNull()
	expect(findRepeatedPageText("Water moves evenly.", PAGE_TEXT_INDEX)).toBeNull()
})

// a page whose first sentence is its title with two words after it
const GRINDER_TITLE = "A flat burr grinder cuts beans evenly for better espresso"
const GRINDER_PAGE_TEXT = `${GRINDER_TITLE} every morning. The burrs are 64 millimeters wide.`
const GRINDER_PAGE_TEXT_INDEX = toPageTextIndex({ pageText: GRINDER_PAGE_TEXT, title: GRINDER_TITLE })

test("the title said in a sentence is allowed, though a page sentence holds it with two more words", () => {
	expect(findRepeatedPageText(`${GRINDER_TITLE}.`, GRINDER_PAGE_TEXT_INDEX)).toBeNull()
	expect(findRepeatedPageText(`I liked ${GRINDER_TITLE} a lot.`, GRINDER_PAGE_TEXT_INDEX)).toBeNull()
})

// an article's sentence, as a test of a sentence read aloud with a word or two changed
const BURR_TITLE = "Flat or conical: what burr shape does to your espresso"
const BURR_PAGE_TEXT = `# ${BURR_TITLE}\n\nConical burrs left more fines, which gave a heavier body and more forgiving shots on dark roasts.`
const BURR_PAGE_TEXT_INDEX = toPageTextIndex({ pageText: BURR_PAGE_TEXT, title: BURR_TITLE })

test("a page sentence read aloud with two words changed is found, though no 10 words in a row match", () => {
	const turnText =
		"Right. Conical burrs left more fines, which made for heavier body and more forgiving shots on dark roasts."
	expect(findRepeatedPageText(turnText, BURR_PAGE_TEXT_INDEX)).toBe(
		"conical burrs left more fines which gave a heavier body and more forgiving shots on dark roasts",
	)
})

test("the title read whole and a page sentence put in the host's own words are allowed", () => {
	const turnText = `${BURR_TITLE}. Dark roasts get a fuller, kinder shot from the cone, because it leaves more fines.`
	expect(findRepeatedPageText(turnText, BURR_PAGE_TEXT_INDEX)).toBeNull()
})

// a page sentence that opens with the title
const BEAN_TITLE = "Flat burrs cut every bean"
const BEAN_PAGE_TEXT = `${BEAN_TITLE} into one even size so water flows through evenly.`
const BEAN_PAGE_TEXT_INDEX = toPageTextIndex({ pageText: BEAN_PAGE_TEXT, title: BEAN_TITLE })

test("a page sentence that says the title is found with a word changed", () => {
	const summary = `${BEAN_TITLE} into one uniform size so water flows through evenly.`
	expect(findRepeatedPageText(summary, BEAN_PAGE_TEXT_INDEX)).toBe("into one even size so water flows through evenly")
})
