import { TRUST_LINK } from "@carlnotes/contracts/site"
import Markdown from "markdown-to-jsx"
import { usePageTitle } from "@/hooks/usePageTitle"
import { LEGAL_PAGE_CLASS, PAGE_TITLE_CLASS } from "@/lib/styleClasses"
import { LEGAL_TABLE_MARKDOWN_OPTIONS } from "./legalTableMarkdownOptions"
import { TRUST_BODY } from "./trust"

/** Displays the public Trust disclosures and the Security FAQ link. */
export function TrustPage() {
	// Use the short navigation label for the tab and the full customer heading on the page.
	usePageTitle(TRUST_LINK.label)
	return (
		<main className={LEGAL_PAGE_CLASS}>
			<h1 className={PAGE_TITLE_CLASS}>Trust at CarlNotes</h1>
			<Markdown options={LEGAL_TABLE_MARKDOWN_OPTIONS}>{TRUST_BODY}</Markdown>
		</main>
	)
}
