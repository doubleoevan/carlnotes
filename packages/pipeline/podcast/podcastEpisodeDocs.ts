// Only public product names go into the docs search, never the source text or a listener's chat.
import { isBudgetRejection } from "@carlnotes/models/models"
import { reportErrorName } from "@carlnotes/server/monitoring"
import { embedRetrievalQuery, readDocsBlock } from "../chat/retrieveDocs"
import type { PodcastEpisodeFinding } from "./podcastEpisodeScript"

// Keep generic words like "coffee" and "inspection" from triggering a search on their own.
const MAX_DOCS_CHARS = 3200
const MAX_CONTENT_CHARS = 12000
const PRODUCT_FEATURES = [
	["Health Code inspections", /\bhealth\s?code\b/i],
	["Brews News", /\bbrews news\b/i],
	["Weekly and Daily Specials", /\bspecials\b/i],
	["Coffee Talk", /\bcoffee talk\b/i],
	["Coffee Break podcast", /\bcoffee break\b/i],
	["coffee fund", /\bcoffee fund\b/i],
	["Brew diary", /\bbrew diary\b/i],
	["personal sources", /\bpersonal sources\b/i],
	["topic posts", /\btopic posts?\b/i],
] as const

// Match each source separately so a CarlNotes link cannot turn another finding's restaurant inspection into software.
function toProductReferences(finding: PodcastEpisodeFinding): string[] {
	const text = [
		finding.title,
		finding.snippet,
		finding.relevanceExplanation,
		finding.content.slice(0, MAX_CONTENT_CHARS),
	].join("\n")
	const mentionsCarlNotes = /(^|\.)carlnotes\.com$/i.test(finding.sourceHost) || /\bcarlnotes\b/i.test(text)
	if (mentionsCarlNotes) {
		const features = PRODUCT_FEATURES.filter(([, pattern]) => pattern.test(text)).map(([name]) => name)
		return features.length ? features : ["CarlNotes"]
	}

	// Recognize distinctive names even when the article omits the brand.
	const references: string[] = []
	if (
		/^Health\s?Code Inspections?$/m.test(text) ||
		/\bhealth\s?code (?:performance inspections?|podcast)\b/i.test(text) ||
		(/\bhealth\s?code\b/i.test(text) && /\b(?:github|repos?|repositories|repository|fix prompts?)\b/i.test(text))
	) {
		// add the inspection feature name to the lookup
		references.push("Health Code inspections")
	}
	// recognize brews news references
	if (/\bbrews news\b/i.test(text)) {
		references.push("Brews News")
	}
	return references
}

// In a mixed episode only the segments about CarlNotes need the guide excerpts.
export function mentionsCarlNotesFeature(finding: PodcastEpisodeFinding): boolean {
	return toProductReferences(finding).length > 0
}

// One bounded lookup before drafting. A missing guide should leave the hosts with their glossary.
export async function loadPodcastEpisodeDocs(
	findings: PodcastEpisodeFinding[],
	litellmApiKey?: string,
): Promise<string> {
	const references = new Set(findings.flatMap(toProductReferences))
	if (!references.size) {
		return ""
	}

	// Send only the matched feature names to the same index that answers questions during playback.
	references.delete("CarlNotes")
	try {
		const query = ["CarlNotes", ...references].join(" ")
		const vector = await embedRetrievalQuery(query, litellmApiKey, {
			maxRetries: 0,
			abortSignal: AbortSignal.timeout(5000),
		})
		// read and bound the documentation
		const docs = await readDocsBlock(vector)
		return docs.slice(0, MAX_DOCS_CHARS)
	} catch (error) {
		// propagate budget rejections
		if (isBudgetRejection(error)) {
			throw error
		}
		// report other failures and omit the excerpt
		reportErrorName(error, "podcast-episode", { step: "retrieve-docs" })
		return ""
	}
}
