// source suggestion tests: the source key, the option prefix, the topic context, and the web search pages

import { expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as spendReservations from "@carlnotes/models/spendReservations"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import * as ai from "ai"
import {
	loadWebSearchResources,
	type SuggestedSource,
	type SuggestionContext,
	toSourceKey,
	toSourceSuggestions,
	toTopicContext,
	toValueWithoutOption,
	toWebSearchPages,
} from "./suggest"
import * as checks from "./suggestedSourceChecks"

// one proposed source, so a case names only the option and value it varies
const source = (sourceOption: SuggestedSource["sourceOption"], value: string): SuggestedSource => ({
	sourceOption,
	value,
})

test("a value loses its option prefix and keeps everything else", () => {
	// the option prefix goes in upper or lower case, with the space after the prefix
	expect(toValueWithoutOption(source("googleNews", "googleNews:cyclingweekly.com"))).toBe("cyclingweekly.com")
	expect(toValueWithoutOption(source("x", "X: cycling"))).toBe("cycling")

	// a url's own scheme and another option's name stay
	expect(toValueWithoutOption(source("rss", "https://example.com/feed.xml"))).toBe("https://example.com/feed.xml")
	expect(toValueWithoutOption(source("reddit", "x:cycling"))).toBe("x:cycling")
})

// a subreddit reads the same no matter how it was written, normalized by the ingester's own rule
test("a subreddit is the same source no matter how it was written", () => {
	expect(toSourceKey(source("reddit", "r/LocalLLaMA"))).toBe(toSourceKey(source("reddit", "localllama")))
	expect(toSourceKey(source("reddit", "rust"))).not.toBe(toSourceKey(source("reddit", "golang")))
})

// a handle is a domain name, so it reads the same in any case and with or without its @
test("a bluesky account has the same source however its handle was written", () => {
	const account = toSourceKey(source("bluesky", "TheVerge.com"))
	expect(toSourceKey(source("bluesky", "@theverge.com"))).toBe(account)
	expect(toSourceKey(source("bluesky", "arstechnica.com"))).not.toBe(account)
})

// an account and a site are two different things to follow, even where the handle is the site's own domain
test("a bluesky account is not the same source as a feed on the matching domain", () => {
	expect(toSourceKey(source("bluesky", "theverge.com"))).not.toBe(
		toSourceKey(source("rss", "https://theverge.com/rss")),
	)
})

// a name the ingester would reject still keys to itself, so it dedupes normally before it is dropped as unreadable
test("a subreddit name reddit would not accept still keys to itself", () => {
	expect(toSourceKey(source("reddit", "not a subreddit"))).toBe(toSourceKey(source("reddit", "NOT A SUBREDDIT")))
	expect(toSourceKey(source("reddit", "not a subreddit"))).not.toBe(toSourceKey(source("reddit", "mcp")))
})

// a handle reads the same, however, it was written, so a topic already following an account is not suggested again
test("an x handle is the same source however it was written", () => {
	expect(toSourceKey(source("x", "@Sama"))).toBe(toSourceKey(source("x", "sama")))
	expect(toSourceKey(source("x", "openai"))).not.toBe(toSourceKey(source("x", "anthropic")))
})

// one publication is one source, so a topic already following a site is not suggested its other feed
test("an rss feed is the same source as another feed on the same host", () => {
	const blogFeed = toSourceKey(source("rss", "https://simonwillison.net/atom/everything/"))
	expect(toSourceKey(source("rss", "https://simonwillison.net/atom/links/"))).toBe(blogFeed)
	expect(toSourceKey(source("rss", "https://www.simonwillison.net/atom/everything/"))).toBe(blogFeed)
	expect(toSourceKey(source("rss", "https://other.test/feed"))).not.toBe(blogFeed)
})

// two pages on one site are two sources
test("a url is the same source only at the same address", () => {
	const trending = toSourceKey(source("url", "https://github.com/trending"))
	expect(toSourceKey(source("url", "https://github.com/trending?utm_source=x"))).toBe(trending)
	expect(toSourceKey(source("url", "https://github.com/explore"))).not.toBe(trending)
})

// a feed and a page at one address are different sources, one per ingester
test("the source option is part of the source key identifier", () => {
	expect(toSourceKey(source("url", "https://a.test/feed"))).not.toBe(toSourceKey(source("rss", "https://a.test/feed")))
})

// a Google News source covers one publisher, so it is the same source as that publisher's own feed
test("a Google News source is the same source as the publisher it covers", () => {
	const publisherFeed = toSourceKey(source("rss", "https://techcrunch.com/feed/"))
	expect(toSourceKey(source("googleNews", "techcrunch.com"))).toBe(publisherFeed)
	expect(toSourceKey(source("googleNews", "https://www.TechCrunch.com/2026/01/02/an-article"))).toBe(publisherFeed)
	expect(toSourceKey(source("googleNews", "theverge.com"))).not.toBe(publisherFeed)
})

// a YouTube id is exact, and a channel and a playlist are differentiated by the id itself
test("a youtube source is the same only at the same id", () => {
	expect(toSourceKey(source("youtube", "UCabc"))).toBe(toSourceKey(source("youtube", "UCabc")))
	expect(toSourceKey(source("youtube", "UCabc"))).not.toBe(toSourceKey(source("youtube", "PLabc")))
})

// a podcast keys by name until iTunes resolves it, and by its exact id after
test("a podcast is the same source at the same name or the same id", () => {
	expect(toSourceKey(source("podcast", "Hard Fork"))).toBe(toSourceKey(source("podcast", " hard fork ")))
	expect(toSourceKey(source("podcast", "1528594034"))).toBe(toSourceKey(source("podcast", "1528594034")))

	// a name and the id it resolves to are different keys, which is why a resolved suggestion is deduped a second time
	expect(toSourceKey(source("podcast", "Hard Fork"))).not.toBe(toSourceKey(source("podcast", "1528594034")))
})

// a podcast named by a show is a different source from a feed url, one per ingester
test("a podcast is not keyed as a feed", () => {
	expect(toSourceKey(source("podcast", "Hard Fork"))).not.toBe(toSourceKey(source("rss", "Hard Fork")))
})

// an unparseable value still keys to something, so a malformed namedSource source is compared instead of crashing
test("a value that is not a url still keys to itself", () => {
	expect(toSourceKey(source("rss", "not a url"))).toBe("rss:not a url")
})

// a suggestion context with only what the context reads, for test cases to override
function toSuggestionContext(overrides: Partial<SuggestionContext>): SuggestionContext {
	return {
		name: "Raccoons",
		prompt: "care and feeding",
		attachmentContext: "",
		excludeSources: [],
		limit: 3,
		...overrides,
	}
}

// what the owner attached says as much about the topic as the prompt, so the model reads both
test("the topic context includes the attachment context when there is one", () => {
	// with nothing attached, the context is the title and prompt alone, with no empty attachment heading
	expect(toTopicContext(toSuggestionContext({}))).toBe(
		"Title: Raccoons\n\nWhat the reader is looking for:\ncare and feeding",
	)

	// an attached context is labeled so the model can tell it was the user's own words
	expect(toTopicContext(toSuggestionContext({ attachmentContext: "they like grapes" }))).toContain(
		"From the reader's attachments:\nthey like grapes",
	)
})

// a long attachment cannot inflate the prompt. the context stays clipped
test("the topic context stays clipped whatever the attachment includes", () => {
	const topicContext = toTopicContext(toSuggestionContext({ attachmentContext: "a".repeat(10_000) }))
	expect(topicContext.length).toBe(4000)
	expect(topicContext.startsWith("Title: Raccoons")).toBe(true)
})

// the model reads each page that the web search found, and a deployment with no search key gets no web search pages
test("toWebSearchPages lists each page the search found, and none without a search key", async () => {
	const realFetch = globalThis.fetch
	const restoreEnvSettings = saveEnvSettings(["EXA_API_KEY"])
	try {
		// a search that finds one page lists its title, host, and address
		Bun.env.EXA_API_KEY = "test-search-key"
		const searchResponseBody = { results: [{ url: "https://www.raccoon.example/feeding", title: "Feeding raccoons" }] }
		globalThis.fetch = (async () => new Response(JSON.stringify(searchResponseBody))) as unknown as typeof fetch
		const webSearchResources = await loadWebSearchResources(toSuggestionContext({}))
		expect(toWebSearchPages(webSearchResources)).toBe(
			"- Feeding raccoons (raccoon.example): https://www.raccoon.example/feeding",
		)

		// with no search key, there are no results and the list says none
		delete Bun.env.EXA_API_KEY
		expect(await loadWebSearchResources(toSuggestionContext({}))).toEqual([])
		expect(toWebSearchPages([])).toBe("None.")
	} finally {
		// put fetch and the search key back as the environment had them
		globalThis.fetch = realFetch
		restoreEnvSettings()
	}
})

// the search is a paid call with no row of its own, so a user's is gated and recorded like a chat turn's spend
test("a user's suggestion search is their spend, and a spent budget searches for nothing", async () => {
	const realFetch = globalThis.fetch
	const restoreEnvSettings = saveEnvSettings(["EXA_API_KEY"])
	const searchFetch = mock(async () => new Response(JSON.stringify({ results: [] })))
	try {
		// a user with budget left: the search runs, and its cost is recorded for them
		Bun.env.EXA_API_KEY = "test-search-key"
		globalThis.fetch = searchFetch as unknown as typeof fetch
		const reserveSpy = spyOn(spendReservations, "reserveUserSpend").mockResolvedValue({ release: mock(async () => {}) })
		const sentQueries = stubConnectionPool(() => [])
		await loadWebSearchResources(toSuggestionContext({ userId: "user-1" }))
		expect(searchFetch).toHaveBeenCalledTimes(1)
		expect(sentQueries[0]?.text).toStartWith('insert into "spends"')
		expect(sentQueries[0]?.values).toEqual(expect.arrayContaining(["sourceSuggestionSearch", "user-1"]))

		// a user whose budget is spent gets no search, and the suggestion goes on from the Topic's words alone
		reserveSpy.mockResolvedValue("rejected")
		expect(await loadWebSearchResources(toSuggestionContext({ userId: "user-1" }))).toEqual([])
		expect(searchFetch).toHaveBeenCalledTimes(1)
	} finally {
		// put fetch, the search key, the pool, and the reservation back
		globalThis.fetch = realFetch
		restoreEnvSettings()
		restoreConnectionPool()
		mock.restore()
	}
})

test("release feeds follow distinct projects even on the same host", () => {
	const release = (project: string) => toSourceKey(source("rss", `https://github.com/${project}/releases.atom`))
	expect(release("group/tools")).toBe(release("Group/Tools"))
	expect(release("group/tools")).not.toBe(release("group/widgets"))
})

test("prefer confirmed reads, try another address and keep temporary failures out of the count", async () => {
	const restoreEnvSettings = saveEnvSettings(["EXA_API_KEY", "LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])
	try {
		// Exercise the same resolver and selection on two controlled replies, without sending a request.
		delete Bun.env.EXA_API_KEY
		Bun.env.LITELLM_BASE_URL = "http://litellm.test"
		Bun.env.LITELLM_MASTER_KEY = "fixture"
		const brokenFeed = source("rss", "https://orchard.test/feed")
		const unconfirmedSubreddit = source("reddit", "apples")
		const correctedFeed = source("rss", "https://orchard.test/news.atom")
		const existingFeed = source("rss", "https://trees.test/feed")
		// Preserve a duplicate and an existing source to exercise both exclusions.
		const sourceBatch = (sources: SuggestedSource[]) =>
			({
				output: {
					// Include a general news publisher that covers this subject among many others.
					sources: [
						...sources.map((candidate) => ({ ...candidate, coverage: "dedicated" })),
						{ ...source("googleNews", "national.test"), coverage: "regular" },
						{ ...source("rss", "https://national.test/feed/"), coverage: "regular" },
					],
				},
			}) as unknown as Awaited<ReturnType<typeof ai.generateText>>
		// Simulate a second round with a working feed address.
		const sourceWriter = spyOn(ai, "generateText")
			.mockResolvedValueOnce(sourceBatch([unconfirmedSubreddit, brokenFeed, existingFeed]))
			.mockResolvedValueOnce(sourceBatch([correctedFeed, existingFeed, unconfirmedSubreddit]))
		spyOn(checks, "toResolvedSource").mockImplementation(async (candidate) => candidate)
		// Keep a provider that is refusing visits as a fallback.
		const checkSourceRead = spyOn(checks, "checkSuggestedSource")
			.mockResolvedValueOnce("unconfirmed")
			.mockResolvedValueOnce("unreadable")
			.mockResolvedValueOnce("readable")
		// Require a successful read before a fallback.
		const suggestions = await toSourceSuggestions(toSuggestionContext({ excludeSources: [existingFeed] }))
		expect(suggestions.suggestedSources).toEqual([correctedFeed, unconfirmedSubreddit])
		expect(suggestions.readableSuggestionCount).toBe(1)
		// Ask for different addresses only on the second attempt.
		expect(sourceWriter).toHaveBeenCalledTimes(2)
		expect(sourceWriter.mock.calls[0]?.[0].prompt).toContain("tried in this request: 0")
		expect(sourceWriter.mock.calls[1]?.[0].prompt).toContain("tried in this request: 3")
		// Count only the reads that passed the exclusion checks.
		expect(checkSourceRead).toHaveBeenCalledTimes(3)
	} finally {
		mock.restore()
		restoreEnvSettings()
	}
})
