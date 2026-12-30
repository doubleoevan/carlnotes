// the inspection size limit docs tests. each customer docs page states the limit that the constant holds
import { expect, test } from "bun:test"
import { INSPECTION_SIZE_LIMIT_BYTES, toMegabyteText } from "@carlnotes/contracts/inspections"
import { swiftProjectLimit } from "@carlnotes/pipeline/inspections/swiftPaths"

// the pages that state the limit and the words before a size that mark the size as the limit
const DOCS_FOLDER = "apps/docs/src/content/docs"
const LIMIT_DOCS_PAGES = ["topics/health-code-inspections.md", "account/add-to-ai.md"]
const STATED_LIMIT_PATTERN = /(?:\bof|\bunder|\bup to|\bthe) (\d[\d,.]* MB)/g

test.each(LIMIT_DOCS_PAGES)("%s states the inspection size limit the code has", async (docsPage) => {
	// a page that stops stating the limit fails too, which keeps LIMIT_DOCS_PAGES true
	const pageText = await Bun.file(`${DOCS_FOLDER}/${docsPage}`).text()
	const statedLimits = [...pageText.matchAll(STATED_LIMIT_PATTERN)].map((statedLimitMatch) => statedLimitMatch[1])
	expect(statedLimits.length).toBeGreaterThan(0)
	expect(new Set(statedLimits)).toEqual(new Set([toMegabyteText(INSPECTION_SIZE_LIMIT_BYTES)]))
})

test.each(["project.pbxproj", "project.xcproj"])("the Swift section gives the per-file limit for %s", async (path) => {
	// Check each project size separately from the total Inspection size.
	const pageText = await Bun.file(`${DOCS_FOLDER}/topics/health-code-inspections.md`).text()
	const bytes = swiftProjectLimit(path)
	if (bytes === undefined) {
		throw new Error("Missing Xcode project limit")
	}
	const limit = toMegabyteText(bytes).replace(".0 MB", " MB")
	expect(pageText).toContain(`${limit} for \`${path}\``)
})
