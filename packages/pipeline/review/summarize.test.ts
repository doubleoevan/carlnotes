// summarize tests for the report's failure isolation and the prompt it grounds in the scan's own totals
import { afterEach, expect, mock, test } from "bun:test"
import { newBudget } from "@carlnotes/models/scanBudget"
import { quietErrorReports } from "@carlnotes/server/monitoringTestFixtures"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
// the scan report prompt input reuses the source outcome shape the scan hands over
import {
	buildScanReportPrompt,
	type ScannedSource,
	summarizeTopicScan,
	toTopicScanSummary,
	withoutEmptyFindingsHeading,
} from "./summarize"
import type { TopicContext } from "./topicContext"
import { emptyReviewOutcome } from "./track"

// the proxy settings and the real fetch a stubbed report call replaces
const restoreEnvSettings = saveEnvSettings(["LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])
const originalFetch = globalThis.fetch

// put back the spies, the proxy settings, and fetch
afterEach(() => {
	mock.restore()
	restoreEnvSettings()
	globalThis.fetch = originalFetch
})

// an AI report that fails returns an empty summary
test("toScanSummary yields an empty summary when the report throws an error", async () => {
	// a successful AI report is returned untouched
	expect(await toTopicScanSummary("scan-1", async () => "a dated report")).toBe("a dated report")

	// a thrown AI report returns an empty summary
	expect(await toTopicScanSummary("scan-1", async () => Promise.reject(new Error("model unavailable")))).toBe("")
})

// buildScanReportPrompt writes the report prompt from summarize-topic-scan.md over the scan's totals, sources, and costs
test("buildScanReportPrompt grounds the report prompt in the scan's data", async () => {
	// one kept finding with its user-facing note
	const keptFinding = {
		title: "One",
		url: "https://a.com/1",
		relevanceScore: 0.91,
		relevanceExplanation: "agent news",
		isNew: true,
	}

	// per-cause drop counts plus the failed count. the deferred count is set but never reported
	const reviewOutcome = {
		keptFindings: [keptFinding],
		filteredCounts: {
			"duplicate content": 2,
			"near-duplicate": 1,
			"below relevance threshold": 4,
			"unsafe content": 1,
			"no text to score": 0,
		},
		deferredCount: 1,
		failedCount: 0,
	}

	// the spend breakdown the cost line renders, ingestion included, and four sources with different outcomes
	const stageCosts = { ingestion: 0.005, embedding: 0.01, fetch: 0.02, scoringCheap: 0.03, scoringPremium: 0.0634 }
	const budget = { ...newBudget(), spentDollars: 0.1284, stageCosts }
	const scannedSources: ScannedSource[] = [
		{ sourceKind: "rss", status: "ok" },
		{ sourceKind: "search", status: "failed", reason: "exa search returned 500" },
		{ sourceKind: "reddit", status: "fallback", fallbackMode: "reddit-rss" },
		{ sourceKind: "package_registries", status: "ok" },
	]

	// render the report prompt over the sample scan
	const { prompt: reportPrompt } = await buildScanReportPrompt({
		topicName: "LLM tooling",
		topicContext: "agents and prompt engineering",
		date: "July 21, 2026",
		// the grounded data blocks
		reviewOutcome,
		scannedSources,
		budget,
	})

	// the date, kept finding, drop causes, and source outcomes are all included in the prompt
	expect(reportPrompt).toContain("July 21, 2026")
	expect(reportPrompt).toContain("https://a.com/1")
	expect(reportPrompt).toContain("agent news")
	expect(reportPrompt).toContain("1 kept, 8 filtered, 9 total")
	expect(reportPrompt).toContain("duplicate content: 2")
	expect(reportPrompt).toContain("rss: ok")

	// a failed Source names why it failed, and one that fell back names the access mode it fell back to
	expect(reportPrompt).toContain("search: failed — exa search returned 500")
	expect(reportPrompt).toContain("reddit: fallback — fell back to reddit-rss")

	// a source kind of several words reads as words, because Carl repeats it in his note
	expect(reportPrompt).toContain("package registries: ok")

	// the Scan's limits never reach the user's note
	expect(reportPrompt).not.toContain("spend limit")
	expect(reportPrompt).not.toContain("deferred")

	// the report beats survive rendering and no placeholder is left unfilled
	expect(reportPrompt).toContain("worth flagging")
	expect(reportPrompt).not.toContain("{{")
})

// a quiet scan links nothing, so a findings heading with no list under it never reaches the user
test("withoutEmptyFindingsHeading drops a dangling heading and keeps a real list", () => {
	// the heading alone at the end goes, in each shape the model writes it
	expect(withoutEmptyFindingsHeading("Nothing kept today.\n\nFindings:")).toBe("Nothing kept today.")
	expect(withoutEmptyFindingsHeading("Nothing kept today.\n\n**Findings:**")).toBe("Nothing kept today.")
	expect(withoutEmptyFindingsHeading("Nothing kept today.\n\n## Findings")).toBe("Nothing kept today.")

	// a report that is only the heading strips to nothing, which the caller reads as a failed call
	expect(withoutEmptyFindingsHeading("Findings:")).toBe("")

	// a heading with links under it stays whole, and so does a report that never wrote one
	const withFindings = "Two worth reading.\n\nFindings:\n\n- [One](https://a.com/1)"
	expect(withoutEmptyFindingsHeading(withFindings)).toBe(withFindings)
	expect(withoutEmptyFindingsHeading("Nothing kept today.")).toBe("Nothing kept today.")
})

test("a spent budget makes one report attempt and leaves the summary empty", async () => {
	// the proxy names a spent budget in a 429's body
	Bun.env.LITELLM_BASE_URL = "http://litellm.test"
	Bun.env.LITELLM_MASTER_KEY = "master"
	let reportCallCount = 0
	globalThis.fetch = (async () => {
		reportCallCount++
		return new Response('{"error":{"type":"budget_exceeded"}}', { status: 429 })
	}) as unknown as typeof fetch

	// the report fails once, and the Scan keeps an empty summary
	const reportErrorSpy = quietErrorReports()
	const topicContext = { name: "Grinders", text: "Burr grinders" } as TopicContext
	const summary = await toTopicScanSummary("scan-1", () =>
		summarizeTopicScan(topicContext, emptyReviewOutcome(), [], newBudget()),
	)
	expect(summary).toBe("")
	expect(reportCallCount).toBe(1)
	expect(reportErrorSpy).toHaveBeenCalledTimes(1)
})
