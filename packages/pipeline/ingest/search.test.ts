// search ingester tests for the result parser, the prompt builder, and the key that bills the query generation
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import * as models from "@carlnotes/models/models"
import { toUntrustedFences } from "@carlnotes/models/prompts/untrustedFenceTestFixtures"
import * as attach from "../attach"
import type { Source } from "./ingester"
import { buildSearchPrompt, parseResults, searchIngester, toSearchQueries } from "./search"

afterEach(() => {
	mock.restore()
})

// two distinct results plus a third repeating the first url, to exercise in-payload dedupe
const SEARCH_RESPONSE = {
	results: [
		{ url: "https://a.com/1", title: "One", highlights: ["hi one", "hi two"] },
		{ url: "https://b.com/2", title: "Two" },
		{ url: "https://a.com/1", title: "One again" },
	],
	costDollars: { total: 0.005 },
}

// each result becomes one "read" Resource mapped to its url, deduped within the payload
test("parseResults maps search results to deduped read Resources and reports cost", () => {
	const { resources, costDollars } = parseResults(SEARCH_RESPONSE)
	expect(resources.map((resource) => resource.url)).toEqual(["https://a.com/1", "https://b.com/2"])

	// every Resource is a "read" kind, and the first result's title comes through
	expect(resources.every((resource) => resource.kind === "read")).toBe(true)
	expect(resources[0]?.title).toBe("One")

	// the native snippet is Exa's result highlights joined. a result without it leaves the snippet null
	expect(resources[0]?.snippet).toBe("hi one hi two")
	expect(resources[1]?.snippet).toBeNull()
	expect(costDollars).toBe(0.005)
})

// a response without cost still parses, default cost is 0
test("parseResults defaults cost to 0 when the provider omits costDollars", () => {
	expect(parseResults({ results: [] }).costDollars).toBe(0)
})

// an empty context falls back to the topic name, so the search always gets a prompt
test("buildSearchPrompt falls back to the topic name when the context is empty", async () => {
	// the prompt written from search-topic.md includes the fallback name and no unfilled placeholders
	const { prompt: searchPrompt } = await buildSearchPrompt("   ", "Agent infra weekly")
	expect(searchPrompt).toContain("Agent infra weekly")
	expect(searchPrompt).not.toContain("{{")
})

// the scan prompt always includes the topic name for context
test("buildSearchPrompt includes the topic name alongside the prompt", async () => {
	const { prompt: searchPrompt } = await buildSearchPrompt("I want the best ones!", "Cute raccoon videos")
	expect(searchPrompt).toContain("Cute raccoon videos")
	expect(searchPrompt).toContain("I want the best ones!")
})

// the query generation bills the key in the ingest context, which is the Scan owner's key
test("searchIngester writes its queries on the LiteLLM key it is given", async () => {
	// stub the topic read, and stop the ingester once it chooses the model for the queries
	spyOn(attach, "buildTopicScanContext").mockResolvedValue({ name: "Cute raccoon videos", context: "" })
	const cheapModelSpy = spyOn(models, "cheapModel").mockImplementation(() => {
		throw new Error("model chosen")
	})

	// run the ingester with the Scan owner's key, and check that key reached the model
	const source = { id: "src_1", topicId: "top_1", kind: "search", config: {} } as Source
	await expect(searchIngester(source, { litellmApiKey: "sk-scan-owner" })).rejects.toThrow("model chosen")
	expect(cheapModelSpy).toHaveBeenCalledWith("sk-scan-owner")
})

test("discard an unfinished query without dropping short subjects, acronyms or other scripts", () => {
	const queries = toSearchQueries(
		[" solar panels ", "sol", "sun", "UV", "光", "led", "solar panels"],
		"Sunlight, led bulbs and UV",
	)
	expect(toSearchQueries(["garden lights", "LED", "lig"], "outdoors")).toEqual(["garden lights", "LED"])
	expect(queries).toEqual(["solar panels", "sun", "UV", "光", "led"])
})

test("stop at the last whole search term when context is clipped", async () => {
	// End the old 8,000-character prefix inside the last word.
	const label = "Subject: Energy\n\nWhat the reader is looking for:\n"
	const context = `${"x".repeat(8000 - label.length - 4)} light`
	const { prompt } = await buildSearchPrompt(context, "Energy")
	expect(toUntrustedFences(prompt)[0]?.value.trim()).toBe(label + context.split(" ")[0])
})
