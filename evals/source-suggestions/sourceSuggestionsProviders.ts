// the source suggestions eval's promptfoo provider, which runs the suggester under test.
// the suggester searches with Exa and reads every suggested Source the way its ingester will

import { toSourceSuggestions } from "@carlnotes/pipeline/suggest"
import type { ApiProvider, CallApiContextParams, ProviderResponse } from "promptfoo"
import { type SourceSuggestionsCase, SUGGESTION_LIMIT } from "./sourceSuggestionsCases"

// the variables that a case gives the suggester. everything in the case except its description and its rubric
export type SourceSuggestionsVariables = Omit<SourceSuggestionsCase, "description" | "rubric">

// the suggester under test. its output is a JSON object with the readable suggestions, as the topic editor shows them,
// and its metadata has the new suggestion count and the readable suggestion count
export const sourceSuggester: ApiProvider = { id: () => "source-suggester", callApi: suggestCaseSources }

// suggest one case's Sources through toSourceSuggestions, the function behind suggestSources
async function suggestCaseSources(_renderedPrompt: string, context?: CallApiContextParams): Promise<ProviderResponse> {
	// read the case's variables
	if (!context?.vars) {
		throw new Error("Missing source suggestion case")
	}
	const sourceSuggestionsVariables = context.vars as SourceSuggestionsVariables
	const { name, prompt, excludeSources } = sourceSuggestionsVariables

	// suggest up to the case's open slots
	const publisherHeadlinesByDomain = new Map<string, string[]>()
	const { suggestedSources, newSuggestionCount, readableSuggestionCount } = await toSourceSuggestions(
		{
			name,
			prompt,
			attachmentContext: "",
			excludeSources,
			limit: SUGGESTION_LIMIT,
		},
		publisherHeadlinesByDomain,
	)
	// Sample only the public feeds in this answer. Never add the evidence to the answer itself.
	const publisherHeadlines = suggestedSources.flatMap(({ sourceOption, value }) => {
		const headlines = publisherHeadlinesByDomain.get(value)
		return sourceOption === "googleNews" && headlines
			? [{ domain: value, headlines: headlines.slice(0, 5).map((headline) => headline.slice(0, 160)) }]
			: []
	})
	// Keep the feed text out of the grading template syntax.
	context.vars.publisherHeadlines = JSON.stringify(publisherHeadlines).replace(/\{(?=[{%#])/g, "\\u007b")
	return {
		output: JSON.stringify({ suggestedSources }),
		metadata: { newSuggestionCount, readableSuggestionCount, publisherHeadlines },
	}
}
