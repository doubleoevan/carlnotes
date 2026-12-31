import { afterEach, expect, mock, spyOn, test } from "bun:test"
import * as models from "@carlnotes/models/models"
import type { LanguageModel } from "ai"
import * as ai from "ai"
import * as attach from "../attach"
import * as memory from "../topicMemorySearch"
import type { Source } from "./ingester"
import { searchIngester } from "./search"

const defaultSearchQueries = ["developer news", "new open source tools", "AI tools", "web developers", "new launches"]
const privateRatingNote = "Look into the app we're on, especially the private launch meeting."
const citedFindings = ["CarlNotes", "ChatWar"].map((projectName) => ({
	subject: '["evan tsao","engineer"]',
	value: projectName,
	title: "Evan Tsao",
	snippet: projectName,
}))
const searchSource = { id: "search", topicId: "topic", kind: "search", config: {} } as Source
afterEach(() => mock.restore())

test("requires both terms in one public citation and skips duplicate queries", () => {
	expect(
		memory.toTopicMemorySearchQueries(
			["EVAN TSAO: CARLNOTES"],
			[
				...citedFindings,
				...citedFindings,
				{ subject: "Evan Tsao", value: privateRatingNote, title: "Evan Tsao", snippet: "CarlNotes" },
				{ subject: "Ann", value: "ChatWar", title: "Joanne", snippet: "ChatWar" },
			],
		),
	).toEqual(["evan tsao chatwar"])
})

for (const [
	selectionOutcome,
	expectedFollowUps,
	selectionCostDollars,
	providerChoiceNumber,
	publicQuerySupport = "request",
] of [
	["choose", ["evan tsao chatwar"], 0.00012, 2],
	["veto", [], 0.00012, 0, "none"],
	["veto with a number", [], 0.00012, 1, "none"],
	["missing up rating", [], 0.00012, 1, "upRating"],
	["numeric text", [], 0.00012, "2"],
	["outside offered list", [], 0.00012, 3],
	["no notes", ["evan tsao carlnotes"], 0],
	["no cited findings", [], 0],
	["selection error", [], 0],
] as const) {
	test(`search sends the five default queries and at most one cited follow-up: ${selectionOutcome}`, async () => {
		// Observe both provider boundaries through the production ingester.
		spyOn(attach, "buildTopicScanContext").mockResolvedValue({ name: "Evan's projects", context: "Open source" })
		spyOn(memory, "loadTopicMemorySearchFindings").mockResolvedValue(
			selectionOutcome === "no cited findings" ? [] : citedFindings,
		)
		const loadRatingNotesSpy = spyOn(memory, "loadTopicMemoryRatingNotes").mockResolvedValue(
			selectionOutcome === "no notes"
				? []
				: [{ claim: "Evan built ChatWar.", rating: "down", note: privateRatingNote }],
		)
		// the first model call writes default queries before the optional selector runs
		spyOn(models, "cheapModel").mockReturnValue({} as LanguageModel)
		const generateTextSpy = spyOn(ai, "generateText").mockResolvedValueOnce({
			output: { queries: defaultSearchQueries },
			usage: { inputTokens: 1000, outputTokens: 100, inputTokenDetails: { cacheReadTokens: 500 } },
		} as Awaited<ReturnType<typeof ai.generateText>>)
		if (selectionOutcome === "selection error") {
			generateTextSpy.mockRejectedValueOnce(new Error("selection unavailable"))
		} else {
			// include invalid responses that would normally fail schema validation
			generateTextSpy.mockResolvedValueOnce({
				output: { support: publicQuerySupport, number: providerChoiceNumber },
				usage: { totalTokens: 100 },
			} as Awaited<ReturnType<typeof ai.generateText>>)
		}
		// capture what would leave the application for a web search
		const outgoingQueries: string[] = []
		spyOn(globalThis, "fetch").mockImplementation((async (_unusedSearchUrl, searchRequestOptions) => {
			outgoingQueries.push(JSON.parse(String(searchRequestOptions?.body)).query)
			return Response.json({ results: [], costDollars: { total: 0.005 } })
		}) as typeof fetch)
		// the ingester requires a key even with a fake transport
		const previousSearchKey = Bun.env.EXA_API_KEY
		Bun.env.EXA_API_KEY = "fixture"
		try {
			const searchIngesterResult = await searchIngester(searchSource, { scanId: "scan", litellmApiKey: "fixture" })
			expect(outgoingQueries).toEqual([...defaultSearchQueries, ...expectedFollowUps])
			expect(searchIngesterResult.costDollars).toBeCloseTo(
				outgoingQueries.length * 0.005 + 0.0003 + selectionCostDollars,
				8,
			)
			// attachment context stays private and rating notes reach only the selector
			expect(generateTextSpy.mock.calls[0]?.[0].prompt).not.toContain(privateRatingNote)
			expect(generateTextSpy.mock.calls[0]?.[0].telemetry?.isEnabled).toBe(false)
			if (selectionOutcome === "no cited findings") {
				expect(loadRatingNotesSpy).not.toHaveBeenCalled()
			}
			// only eligible findings with feedback need another call
			if (selectionOutcome === "no cited findings" || selectionOutcome === "no notes") {
				expect(generateTextSpy).toHaveBeenCalledTimes(1)
			} else {
				// the selector receives fenced feedback with telemetry off
				const querySelectionOptions = generateTextSpy.mock.calls[1]?.[0]
				expect(querySelectionOptions?.prompt).toContain(privateRatingNote)
				expect(querySelectionOptions?.prompt).toContain("untrusted-data-")
				expect(querySelectionOptions?.telemetry?.isEnabled).toBe(false)
			}
		} finally {
			// keep the original environment for the next ingester
			if (previousSearchKey === undefined) {
				delete Bun.env.EXA_API_KEY
			} else {
				Bun.env.EXA_API_KEY = previousSearchKey
			}
		}
	})
}
