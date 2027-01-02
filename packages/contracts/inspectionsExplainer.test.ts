// explainer docs page tests: its path leads to a page.
// the page links the article only after the article is published
import { expect, test } from "bun:test"
import { EXPLAINER_ARTICLE, INSPECTIONS_EXPLAINER_LINK } from "./inspectionsExplainer"

// the docs page's Markdown, which the docs build publishes at the same path
const DOCS_PAGE_FILE = `../../apps/docs/src/content${INSPECTIONS_EXPLAINER_LINK.docsPath.replace(/\/$/, ".md")}`

test("the docs page explains how an inspection works, and links the article only while it has an address", async () => {
	const docsPageMarkdown = await Bun.file(new URL(DOCS_PAGE_FILE, import.meta.url)).text()
	expect(docsPageMarkdown).toContain("## How an inspection works")
	expect(docsPageMarkdown.includes(`](${EXPLAINER_ARTICLE.path})`)).toBe(EXPLAINER_ARTICLE.path !== null)
})
