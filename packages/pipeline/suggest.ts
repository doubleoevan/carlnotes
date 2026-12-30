// proposes Sources a Topic could follow, read from its own title, prompt, and attachments
import { toHostWithoutWww } from "@carlnotes/contracts/seo"
import { customSourceKeys, toPublisherDomain, toSourceValueLines } from "@carlnotes/contracts/sources"
import { toOneLineText } from "@carlnotes/contracts/text"
import { MAX_TOPIC_SOURCES } from "@carlnotes/contracts/topics"
import { EXA_COST_PER_SEARCH } from "@carlnotes/models/budget"
import { LOW_REASONING_PROVIDER_OPTIONS, scoreModel } from "@carlnotes/models/models"
import { PRIVATE_MODEL_OPTIONS } from "@carlnotes/models/privateModelOptions"
import { fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { runUserPaidCall } from "@carlnotes/models/userPaidCalls"
import { generateText, NoObjectGeneratedError, Output } from "ai"
import { z } from "zod"
import { isExaConfigured } from "./exaClient"
import type { NewResource } from "./ingest/ingester"
import { toCanonicalUrl } from "./ingest/normalize"
import { toSubredditName } from "./ingest/reddit"
import { parseResults, runSearch } from "./ingest/search"
import { checkSuggestedSource, isSectionFeed, toResolvedSource } from "./suggestedSourceChecks"

// one suggested Source: the custom source option it is added through, and its value
export type SuggestedSource = { sourceOption: (typeof customSourceKeys)[number]; value: string; name?: string }

// what one suggestion request reads, and the user who asks, whom its web search bills. an eval's request has no
// user, and its search bills nobody
export type SuggestionContext = {
	userId?: string
	// the Topic's own words, the sources it already has, and how many to suggest
	name: string
	prompt: string
	attachmentContext: string
	excludeSources: SuggestedSource[]
	limit: number
	litellmApiKey?: string
}

// how much of the topic's own text reaches the model, so a very long prompt cannot inflate the model call
const MAX_CONTEXT_CHARS = 4000

// how many extra sources to ask for beyond what the topic can hold, for suggestions that fail the readability check
const SUGGESTION_HEADROOM = 7
// Bound each draft, leaving room for a full list of addresses and a retry.
const MAX_CANDIDATES_PER_LIST = MAX_TOPIC_SOURCES + SUGGESTION_HEADROOM
const MAX_SUGGESTION_TOKENS = 4096
const SUGGESTION_TIMEOUT_MS = 30_000

// how many web search pages the model reads, and how much of the topic's text the search query takes
const MAX_WEB_SEARCH_PAGES = 10
const MAX_WEB_SEARCH_QUERY_CHARS = 300

// Use the same relevance test for ordinary suggestions and publisher feeds.
const sourceCoverageSchema = z.enum(["dedicated", "regular", "occasional", "static"])
const suggestionSchema = z.object({
	personOrOrganization: z.string(),
	newsPublishers: z
		.array(z.object({ domain: z.string(), coverage: sourceCoverageSchema }))
		.max(MAX_CANDIDATES_PER_LIST),
	updatePages: z.array(z.object({ url: z.string(), coverage: sourceCoverageSchema })).max(MAX_CANDIDATES_PER_LIST),
	sources: z
		.array(
			z.object({
				coverage: sourceCoverageSchema,
				sourceOption: z.enum(customSourceKeys),
				value: z.string(),
			}),
		)
		.max(MAX_CANDIDATES_PER_LIST),
})

// the readable suggestions up to the limit, the new suggestion count, and the readable suggestion count.
// a new suggestion resolved to nothing or passed the dedupe, and a readable suggestion also resolved and read
export type SourceSuggestions = {
	suggestedSources: SuggestedSource[]
	newSuggestionCount: number
	readableSuggestionCount: number
}

/**
 * Sources this topic could follow, suggested from its own words, minus anything it already has,
 * with confirmed reads ahead of sources that could not be checked.
 */
export async function suggestSources(suggestionContext: SuggestionContext): Promise<SuggestedSource[]> {
	const sourceSuggestions = await toSourceSuggestions(suggestionContext)
	return sourceSuggestions.suggestedSources
}

/**
 * Returns the readable suggestions up to the limit, with the new and the readable suggestion counts.
 * A caller checking the suggestions can collect public headlines without fetching a second feed.
 */
export async function toSourceSuggestions(
	suggestionContext: SuggestionContext,
	publisherHeadlinesByDomain?: Map<string, string[]>,
): Promise<SourceSuggestions> {
	// a topic that has added its limit of sources gets no suggestions
	if (suggestionContext.limit <= 0) {
		return { suggestedSources: [], newSuggestionCount: 0, readableSuggestionCount: 0 }
	}

	// Search once, even if the first attempt leaves too many empty slots.
	const webSearchResources = await loadWebSearchResources(suggestionContext)
	const excludedKeys = new Set(
		suggestionContext.excludeSources.flatMap((source) => [toSourceKey(source), toSourceAddress(source)]),
	)
	// Track individual attempts separately from the reader’s existing subscriptions.
	const triedSources: SuggestedSource[] = []
	const readableSources: SuggestedSource[] = []
	const unconfirmedSources: SuggestedSource[] = []
	let newSuggestionCount = 0
	// Ask for alternatives only when the host checks leave fewer than three choices.
	for (let attempt = 0; attempt < 2; attempt++) {
		const { candidates, personOrOrganization } = await generateSourceSuggestions(
			suggestionContext,
			webSearchResources,
			triedSources,
			attempt > 0,
		)
		// A failed request can still leave room for a retry.
		if (!candidates.length) {
			continue
		}
		const sourceChecks = await checkCandidates(
			candidates,
			excludedKeys,
			personOrOrganization,
			publisherHeadlinesByDomain,
		)
		// Exclude failed guesses along with the sources actually offered.
		triedSources.push(...candidates)
		newSuggestionCount += sourceChecks.newSuggestionCount
		readableSources.push(...sourceChecks.readableSources)
		unconfirmedSources.push(...sourceChecks.unconfirmedSources)
		if (readableSources.length >= Math.min(3, suggestionContext.limit)) {
			break
		}
	}

	// Keep temporary failures available behind confirmed reads. Never count them as successful reads.
	const suggestedSources = [...readableSources, ...unconfirmedSources].slice(0, suggestionContext.limit)
	return { suggestedSources, newSuggestionCount, readableSuggestionCount: readableSources.length }
}

// Resolve each name once. Keep distinct feed addresses for the same publisher until they have been read.
async function checkCandidates(
	candidates: SuggestedSource[],
	excludedKeys: Set<string>,
	personOrOrganization: string,
	publisherHeadlinesByDomain?: Map<string, string[]>,
) {
	const resolvedSources = await Promise.all(candidates.map(toResolvedSource))
	const batchAddresses = new Set<string>()
	const newSources = resolvedSources.filter((source): source is SuggestedSource => {
		if (!source || excludedKeys.has(toSourceKey(source))) {
			return false
		}
		// Avoid checking a feed twice when different pages advertised the same address.
		const sourceAddress = toSourceAddress(source)
		if (excludedKeys.has(sourceAddress) || batchAddresses.has(sourceAddress)) {
			return false
		}
		batchAddresses.add(sourceAddress)
		return true
	})
	// Try all the distinct addresses in parallel within the same lookup limit.
	const readResults = await Promise.all(
		newSources.map((source) => checkSuggestedSource(source, personOrOrganization, publisherHeadlinesByDomain)),
	)
	// Prefer a working address over a blocked one, counting each publisher only once.
	function selectSources(status: "readable" | "unconfirmed") {
		return newSources.filter((source, index) => {
			// Keep a homepage available if a feed fails, without offering both for one publisher.
			const sourceKey =
				source.sourceOption === "url" && /^https?:\/\/[^/?#]+\/?$/i.test(source.value)
					? toSourceKey({ sourceOption: "googleNews", value: source.value })
					: toSourceKey(source)
			if (readResults[index] !== status || excludedKeys.has(sourceKey)) {
				return false
			}
			// Reserve the publisher and the exact address before considering the next source.
			excludedKeys.add(sourceKey)
			excludedKeys.add(toSourceAddress(source))
			return true
		})
	}
	// Keep temporary failures separate from successful reads.
	const readableSources = selectSources("readable")
	const unconfirmedSources = selectSources("unconfirmed")
	const newSuggestionCount = newSources.length + resolvedSources.filter((source) => !source).length
	return { readableSources, unconfirmedSources, newSuggestionCount }
}

/**
 * Match feeds by publisher and GitHub feeds by project,
 * so a topic already following a publication is not offered a second feed from it under a different path.
 */
export function toSourceKey(source: SuggestedSource): string {
	// a subreddit reads the same no matter how it was written, and a YouTube id is exact
	if (source.sourceOption === "reddit") {
		return `reddit:${(toSubredditName(source.value) ?? source.value).toLowerCase()}`
	}
	if (source.sourceOption === "youtube") {
		return `youtube:${source.value}`
	}

	// a show is identified by its podcast id, which is exact
	if (source.sourceOption === "podcast") {
		return `podcast:${source.value.trim().toLowerCase()}`
	}

	// a Google News source covers one publisher, so it is the same source as that publisher's own feed
	if (source.sourceOption === "googleNews") {
		return `rss:${toPublisherDomain(source.value) ?? source.value.trim().toLowerCase()}`
	}

	// a bluesky account is named by its username, which is a domain name and reads the same in any case
	if (source.sourceOption === "bluesky") {
		return `bluesky:${source.value.replace(/^@/, "").toLowerCase()}`
	}

	// an x username is case-insensitive, and people write it with or without its @
	if (source.sourceOption === "x") {
		return `x:${source.value.replace(/^@/, "").toLowerCase()}`
	}

	// a page is identified by its whole address, and a feed is identified by its host
	const canonicalUrl = toCanonicalUrl(source.value)
	if (source.sourceOption === "url") {
		return `url:${canonicalUrl}`
	}
	// A release feed belongs to one project, not the hosting site.
	const project = canonicalUrl.match(
		/^https?:\/\/(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/releases\.atom(?:[/?#]|$)/i,
	)?.[1]
	return project ? `github-releases:${project.toLowerCase()}` : `rss:${toHostWithoutWww(canonicalUrl)}`
}

/**
 * The topic's own words for the model to read: its title, its prompt, and what its attachments say.
 */
export function toTopicContext(suggestionContext: SuggestionContext): string {
	// the attachment context is included, which says as much about the topic as the prompt
	const attachedWords = suggestionContext.attachmentContext
		? `\n\nFrom the reader's attachments:\n${suggestionContext.attachmentContext}`
		: ""
	return `Title: ${suggestionContext.name}\n\nWhat the reader is looking for:\n${suggestionContext.prompt}${attachedWords}`.slice(
		0,
		MAX_CONTEXT_CHARS,
	)
}

// the model's suggestions, before anything is filtered or confirmed. a failed call suggests nothing
async function generateSourceSuggestions(
	suggestionContext: SuggestionContext,
	webSearchResources: NewResource[],
	triedSources: SuggestedSource[],
	isRetry: boolean,
): Promise<{ candidates: SuggestedSource[]; personOrOrganization: string }> {
	const topicContext = toTopicContext(suggestionContext)
	const excludedSources = [...suggestionContext.excludeSources, ...triedSources]
		.map((source) => `- ${source.sourceOption}: ${source.value}`)
		.join("\n")

	// use the pages that a web search for the topic finds, and write the prompt with them
	const maxSuggestions = suggestionContext.limit + SUGGESTION_HEADROOM
	const webSearchPages = toWebSearchPages(webSearchResources)
	const { template, name, registryPrompt } = await fetchPromptTemplate("suggest-sources")
	const builtPrompt = {
		prompt: writePrompt(
			template,
			{ topicContext, excludedSources: excludedSources || "None.", webSearchPages },
			{
				maxSuggestions: String(maxSuggestions),
				attemptCount: String(triedSources.length),
				isRetry: String(isRetry),
				sourceValueLines: toSourceValueLines(),
			},
		),
		name,
		registryPrompt,
	}

	// a model that fails suggests nothing, which the editor reports as nothing found
	try {
		const { output } = await generateText({
			// Keep the first choices consistent. Allow more variety only when too few hosts responded.
			temperature: isRetry ? 0.75 : 0.45,
			maxOutputTokens: MAX_SUGGESTION_TOKENS,
			abortSignal: AbortSignal.timeout(SUGGESTION_TIMEOUT_MS),
			providerOptions: LOW_REASONING_PROVIDER_OPTIONS,
			model: scoreModel(suggestionContext.litellmApiKey),
			output: Output.object({ schema: suggestionSchema }),
			prompt: builtPrompt.prompt,
			...PRIVATE_MODEL_OPTIONS,
		})

		// Exclude single articles from the search results.
		const webSearchUrls = new Set(webSearchResources.map(({ url }) => toCanonicalUrl(url)))
		const isWebSearchResult = (suggestedSource: SuggestedSource): boolean =>
			suggestedSource.sourceOption === "url" && webSearchUrls.has(toCanonicalUrl(suggestedSource.value))
		// Keep an untried address available even after a long run of repeated guesses.
		const triedAddresses = new Set(triedSources.map(toSourceAddress))
		const updatePages = output.updatePages.map(({ url, coverage }) => ({
			sourceOption: "url" as const,
			value: url,
			coverage,
		}))
		const candidates = [...output.sources, ...toPublisherFeeds(output.newsPublishers), ...updatePages]
			// Skip a platform name offered in place of a specific community.
			.filter((source) => {
				if (
					source.sourceOption === "reddit" &&
					toSubredditName(toValueWithoutOption(source))?.toLowerCase() === "reddit" &&
					!/\breddit\b/i.test(topicContext)
				) {
					return false
				}
				// Require regular coverage at a minimum.
				if (source.coverage !== "regular") {
					return source.coverage === "dedicated"
				}
				// Require a close match for an entire publication, show or community.
				if (
					source.sourceOption === "googleNews" ||
					source.sourceOption === "podcast" ||
					source.sourceOption === "reddit"
				) {
					return false
				}
				// A section feed can have a narrower focus than the site it belongs to.
				return source.sourceOption !== "rss" || isSectionFeed(toValueWithoutOption(source))
			})
			// Prefer a direct feed to a publisher, page or show that can share its name with other shows.
			.toSorted(
				(left, right) =>
					Number(left.coverage !== "dedicated") - Number(right.coverage !== "dedicated") ||
					Number(left.sourceOption === "podcast") - Number(right.sourceOption === "podcast") ||
					Number(left.sourceOption === "url") - Number(right.sourceOption === "url") ||
					Number(left.sourceOption === "googleNews") - Number(right.sourceOption === "googleNews"),
			)
			.map((suggestedSource) => ({
				sourceOption: suggestedSource.sourceOption,
				value: toValueWithoutOption(suggestedSource),
			}))
			// Check each address once, even across attempts.
			.filter((source) => {
				const sourceAddress = toSourceAddress(source)
				if (!source.value || isWebSearchResult(source) || triedAddresses.has(sourceAddress)) {
					return false
				}
				triedAddresses.add(sourceAddress)
				return true
			})
			// Bound the number of new lookups for this attempt.
			.slice(0, maxSuggestions)
		return { candidates, personOrOrganization: output.personOrOrganization }
	} catch (error) {
		// Record a failed or truncated response without logging addresses or the Topic.
		const failureKind = NoObjectGeneratedError.isInstance(error)
			? error.finishReason
			: error instanceof DOMException && error.name === "TimeoutError"
				? "timeout"
				: "request"
		// Keep the next attempt available even if this one returned nothing.
		console.error("source suggestion generation failed", failureKind)
		return { candidates: [], personOrOrganization: "" }
	}
}

function toSourceAddress(source: SuggestedSource): string {
	// Treat a page and a feed at the same URL as one suggestion. Keep other feed paths available.
	return source.sourceOption === "rss" ? toSourceKey({ sourceOption: "url", value: source.value }) : toSourceKey(source)
}

// Pass publisher domains through the same checks as other feeds.
function toPublisherFeeds(newsPublishers: z.infer<typeof suggestionSchema>["newsPublishers"]) {
	return newsPublishers.flatMap(({ domain, coverage }) => {
		const value = toPublisherDomain(domain)
		return value ? [{ sourceOption: "googleNews" as const, value, coverage }] : []
	})
}

/**
 * Returns the suggestion's trimmed value without its option prefix, as in googleNews:example.com.
 */
export function toValueWithoutOption(suggestedSource: SuggestedSource): string {
	const value = suggestedSource.value.trim()
	const optionPrefix = `${suggestedSource.sourceOption.toLowerCase()}:`
	return value.toLowerCase().startsWith(optionPrefix) ? value.slice(optionPrefix.length).trim() : value
}

/**
 * Returns the pages that a web search for the topic finds, or none without a search key or after a failed search. The
 * search is the asking user's spend, and a user whose monthly budget is spent gets no search.
 */
export async function loadWebSearchResources({ name, prompt, userId }: SuggestionContext): Promise<NewResource[]> {
	// a deployment with no search key suggests from the topic's words alone
	if (!isExaConfigured()) {
		return []
	}

	// Look for ongoing publications in the same search as the title and start of the prompt.
	const searchTopic = (): ReturnType<typeof runSearch> =>
		runSearch(`${name} publications, news and podcasts: ${prompt}`.slice(0, MAX_WEB_SEARCH_QUERY_CHARS))
	try {
		if (!userId) {
			return parseResults(await searchTopic()).resources.slice(0, MAX_WEB_SEARCH_PAGES)
		}

		// the search is the user's spend, and a spent monthly budget searches for nothing
		const suggestionSearch = { userId, kind: "sourceSuggestionSearch", maxDollars: EXA_COST_PER_SEARCH } as const
		const paidSearch = await runUserPaidCall(suggestionSearch, async () => ({
			callResult: await searchTopic(),
			dollars: EXA_COST_PER_SEARCH,
		}))
		return paidSearch.status === "budgetSpent"
			? []
			: parseResults(paidSearch.callResult).resources.slice(0, MAX_WEB_SEARCH_PAGES)
	} catch {
		// a search that fails leaves the model with the topic's words alone
		console.error("source suggestion web search failed")
		return []
	}
}

/**
 * Lists each web search page's title, host, and address on its own line, or "None." if there are none.
 */
export function toWebSearchPages(webSearchResources: NewResource[]): string {
	const webSearchPageLines = webSearchResources.map((webSearchResource) => {
		const host = toHostWithoutWww(webSearchResource.url)
		const title = toOneLineText(webSearchResource.title ?? "") || host
		return `- ${title} (${host}): ${webSearchResource.url}`
	})
	return webSearchPageLines.join("\n") || "None."
}
