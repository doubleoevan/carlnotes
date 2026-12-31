// the search ingester

import { cheapModelCost } from "@carlnotes/models/budget"
import { cheapModel } from "@carlnotes/models/models"
import { throwPrivateModelError } from "@carlnotes/models/privateModelErrors"
import { PRIVATE_MODEL_OPTIONS } from "@carlnotes/models/privateModelOptions"
// the prompt loader fetches the registry version first, falling back to the bundled markdown
import { type BuiltPrompt, fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { generateText, Output } from "ai"
import { z } from "zod"
import { buildTopicScanContext } from "../attach"
import { type ExaSearchResponse, searchExa } from "../exaClient"
import { type IngestContext, type NewResource, PaidSourceError, type Source, type SourceIngester } from "./ingester"
import { toResourceKind } from "./normalize"
import { selectTopicMemorySearchQuery } from "./selectTopicMemorySearchQuery"
import { fetchVideos } from "./youtube"
import { playlistIdFromUrl } from "./youtubeSourceIds"

// query and fetch limits
export const MAX_DEFAULT_SEARCH_QUERIES = 5
const RESULTS_PER_QUERY = 10
const FETCH_TIMEOUT_MS = 10_000
// the longest user-controlled context sent to the model, in characters. the limit bounds a huge context's token spend
const MAX_CONTEXT_CHARS = 8000

// read the topic's context, generate queries from it, search per query, and merge the deduped Resources
export const searchIngester: SourceIngester = async (source: Source, ingestContext?: IngestContext) => {
	// read the topic's context and name
	const { name: topicName, context: topicContext } = await buildTopicScanContext({
		topicId: source.topicId,
		purpose: "search",
	})

	// generate search queries from the context on the Scan owner's key, then run them and keep whichever succeeds
	const litellmApiKey = ingestContext?.litellmApiKey
	const { queries: searchQueries, costDollars: queryCost } = await generateSearchQueries({
		topicContext,
		topicName,
		litellmApiKey,
	})
	const defaultSearches = Promise.allSettled(searchQueries.map(runSearch))

	// The default requests run while Carl selects the optional sixth query.
	const followUp =
		ingestContext?.scanId && searchQueries.length
			? await selectTopicMemorySearchQuery({
					topicId: source.topicId,
					scanId: ingestContext.scanId,
					topic: [topicName, topicContext].join("\n"),
					queries: searchQueries,
					litellmApiKey,
				})
			: { query: undefined, costDollars: 0 }
	const [defaultResults, followUpResults] = await Promise.all([
		defaultSearches,
		Promise.allSettled(followUp.query ? [runSearch(followUp.query)] : []),
	])
	const modelCost = queryCost + followUp.costDollars
	const searchResponses = toSearchResponses([...defaultResults, ...followUpResults], modelCost)

	// merge search query results. sum the per-search cost and collect the Resources
	const resourceByUrl = new Map<string, NewResource>()
	let costDollars = modelCost
	for (const response of searchResponses) {
		const searchResults = parseResults(response)
		costDollars += searchResults.costDollars

		// dedupe Resources across queries by url, keeping the first seen
		for (const resource of searchResults.resources) {
			if (!resourceByUrl.has(resource.url)) {
				resourceByUrl.set(resource.url, resource)
			}
		}
	}

	// expand any YouTube playlist result into its videos. the YouTube API bills by quota, so the cost is unchanged
	const resources = await expandYouTubePlaylists([...resourceByUrl.values()])
	// search requires an API key, so fallbackMode stays unset
	return { resources, costDollars }
}

// build the search prompt from search-topic.md. an empty context falls back to the topic name
export async function buildSearchPrompt(context: string, name: string): Promise<BuiltPrompt> {
	// the name states the subject and the prompt says what to do about it, so the name is labeled and leads
	const namedContext = context.trim() ? `Subject: ${name}\n\nWhat the reader is looking for:\n${context.trim()}` : name
	const prefix = namedContext.slice(0, MAX_CONTEXT_CHARS)
	// Keep the last term only if it ends at the boundary.
	const topicContext = /\p{L}/u.test(namedContext.charAt(MAX_CONTEXT_CHARS)) ? prefix.replace(/\s\p{L}+$/u, "") : prefix
	const { template, name: promptName, registryPrompt } = await fetchPromptTemplate("search-topic")

	// fence the topic's user-supplied context in the prompt as untrusted
	const prompt = writePrompt(template, { topicContext }, { maxQueries: String(MAX_DEFAULT_SEARCH_QUERIES) })
	return { prompt, name: promptName, registryPrompt }
}

// the topic's context and its name, which the search queries are written from, and the key that bills the writing
type GenerateSearchQueriesOptions = { topicContext: string; topicName: string; litellmApiKey?: string }

/**
 * Writes a limited list of search queries from the topic's context with the cheap model, billed to the given key.
 */
export async function generateSearchQueries({
	topicContext,
	topicName,
	litellmApiKey,
}: GenerateSearchQueriesOptions): Promise<{ queries: string[]; costDollars: number }> {
	// fetch and write the prompt
	const searchPrompt = await buildSearchPrompt(topicContext, topicName)

	// the search context can include the owner’s extracted attachment text
	const { output, usage } = await generateText({
		model: cheapModel(litellmApiKey),
		output: Output.object({ schema: z.object({ queries: z.array(z.string()) }) }),
		prompt: searchPrompt.prompt,
		...PRIVATE_MODEL_OPTIONS,
	}).catch(throwPrivateModelError)

	// trim, drop blanks, and dedupe the model output, then limit it so a chatty model doesn't inflate the search call count
	return {
		queries: toSearchQueries(output.queries, `${topicName} ${topicContext.slice(0, MAX_CONTEXT_CHARS)}`),
		costDollars: cheapModelCost(usage),
	}
}

/**
 * Drops a stray prefix of a longer search term while keeping short names and acronyms.
 */
export function toSearchQueries(drafts: string[], topic: string): string[] {
	const queries = [...new Set(drafts.map((query) => query.trim()).filter(Boolean))]
	const topicTerms = new Set(topic.toLowerCase().match(/[\p{L}\p{N}]+/gu))
	const terms =
		queries
			.join(" ")
			.toLowerCase()
			.match(/[\p{L}\p{N}]+/gu) ?? []
	// Keep the whole query when it contains context or an established short term.
	return queries
		.filter((query) => {
			if (!/^[a-z]{1,3}$/.test(query) || topicTerms.has(query)) {
				return true
			}
			// Require a longer term in another query before discarding a short draft.
			return !terms.some((term) => term.length > query.length && term.startsWith(query))
		})
		.slice(0, MAX_DEFAULT_SEARCH_QUERIES)
}

// turn a search response into deduped Resources plus the dollar cost that the provider reported for the search
export function parseResults(response: ExaSearchResponse): { resources: NewResource[]; costDollars: number } {
	// keep the first Resource seen per url so repeated results collapse to one
	const resourceByUrl = new Map<string, NewResource>()
	for (const result of response.results) {
		// skip results without a usable url. a url is required to dedupe and a null url would break the batch insert
		if (typeof result.url !== "string" || resourceByUrl.has(result.url)) {
			continue
		}

		// map a url to a Resource, its resource kind is determined by the link host
		resourceByUrl.set(result.url, {
			url: result.url,
			title: result.title ?? null,
			kind: toResourceKind(result.url),
			snippet: result.highlights?.join(" ") || null,
			contentHash: null,
		})
	}

	// a missing costDollars.total counts as 0, so the Scan cost tracking is best-effort
	return { resources: [...resourceByUrl.values()], costDollars: response.costDollars?.total ?? 0 }
}

// Keep results in query order so default searches receive first credit for a shared URL.
function toSearchResponses(
	outcomes: PromiseSettledResult<ExaSearchResponse>[],
	costDollars: number,
): ExaSearchResponse[] {
	// collect the responses that succeeded and log each query that failed
	const searchResponses: ExaSearchResponse[] = []
	for (const outcome of outcomes) {
		if (outcome.status === "fulfilled") {
			searchResponses.push(outcome.value)
		} else {
			console.error("exa search query failed")
		}
	}

	// every query failing means the search itself is broken, so fail the Source instead of reporting zero results
	if (outcomes.length > 0 && searchResponses.length === 0) {
		throw new PaidSourceError(`all ${outcomes.length} exa search queries failed`, costDollars)
	}
	return searchResponses
}

/**
 * Runs one Exa search query and returns its response, throwing an error on a missing key or a failed response.
 */
export function runSearch(query: string): Promise<ExaSearchResponse> {
	return searchExa({ query, numResults: RESULTS_PER_QUERY, timeoutMs: FETCH_TIMEOUT_MS })
}

// expand any YouTube playlist result into its videos. Resources that are not playlists pass through unchanged
async function expandYouTubePlaylists(resources: NewResource[]): Promise<NewResource[]> {
	// playlist expansion needs the YouTube API key. without it, the playlist keeps its plain link
	const apiKey = Bun.env.YOUTUBE_API_KEY
	if (!apiKey) {
		return resources
	}

	// expand every playlist in parallel. anything that is not a playlist passes through untouched
	const playlistResources = (
		await Promise.all(resources.map((resource) => expandYouTubePlaylist(resource, apiKey)))
	).flat()
	// dedupe the flattened Resources by url again so two playlists that share a video collapse to one
	const resourceByUrl = new Map<string, NewResource>()
	for (const resource of playlistResources) {
		if (!resourceByUrl.has(resource.url)) {
			resourceByUrl.set(resource.url, resource)
		}
	}
	return [...resourceByUrl.values()]
}

// expand a single Resource into its playlist's videos if its url is a playlist page
async function expandYouTubePlaylist(resource: NewResource, apiKey: string): Promise<NewResource[]> {
	// a non-playlist url has nothing to expand
	const playlistId = playlistIdFromUrl(resource.url)
	if (!playlistId) {
		return [resource]
	}

	// a private, deleted, or slow playlist falls back to its plain link instead of failing the whole search batch
	try {
		return (await fetchVideos(playlistId, apiKey)).resources
	} catch (error) {
		console.error(`search playlist ${playlistId} expansion failed`, error)
		return [resource]
	}
}
