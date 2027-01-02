import { afterEach, expect, spyOn, test } from "bun:test"
import { stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { SCORE_OUTPUT_TOKENS } from "@carlnotes/models/models"
import { loadPromptFragment } from "@carlnotes/models/prompts/fragment"
import { toStablePromptIdentity } from "@carlnotes/models/prompts/write"
import { newBudget } from "@carlnotes/models/scanBudget"
import { buildScorePrompt, judgeResourceSafety, scoreResource } from "./resourceScoring"
import { meetsMemoryScore } from "./scorePolicy"
import { restoreScoringTest, scoringRequests, stubScoringReplies } from "./scoreTestFixtures"

afterEach(restoreScoringTest)
test("meetsMemoryScore keeps the threshold for Topic Memories", () => {
	expect(meetsMemoryScore(0.9)).toBe(true)
	expect(meetsMemoryScore(0.2)).toBe(false)
})

test("the scoring prompt requests safety and a full note once", async () => {
	const result = await buildScorePrompt("article body", "topic context")
	expect(result.prompt).toMatch(/Today is \d{4}-\d{2}-\d{2} \(UTC\)\./)
	expect(result.prompt).toContain("article body")
	expect(result.prompt).toContain("topic context")
	expect(result.prompt).toContain("Content close to the strong examples")
	expect(result.prompt).toContain("Content close to the weak examples scores lower")
	// Verify the bundled prompt without a registry.
	expect(result.prompt).toContain("isUnsafe")
	expect(result.prompt.match(/relevanceExplanation/g)).toHaveLength(1)
	expect(result.prompt).toContain("Never describe the reader's activity in the app")
	expect(result.prompt).not.toContain("premium-tier")
	expect(result.prompt).not.toContain("{{")
	expect(result.registryPrompt).toBeUndefined()
})

// the template's place for the rules about a major version stays empty for every other page
test("only a page about a major version asks for the short note", async () => {
	const majorReleasePrompt = await loadPromptFragment("scan-review-major-release")
	const [ordinaryScorePrompt, majorReleaseScorePrompt] = await Promise.all([
		buildScorePrompt("article body", "topic context", "earlier claims"),
		buildScorePrompt("article body", "topic context", "earlier claims", majorReleasePrompt),
	])
	expect(majorReleaseScorePrompt.prompt).toContain("one or two short sentences, in place of three to six")
	expect(majorReleaseScorePrompt.prompt).not.toContain("{{")

	// without the rules both prompts are the same to the letter
	const promptWithoutRules = majorReleaseScorePrompt.prompt.replace(`\n\n${majorReleasePrompt}`, "")
	expect(toStablePromptIdentity(promptWithoutRules)).toBe(toStablePromptIdentity(ordinaryScorePrompt.prompt))
	expect(ordinaryScorePrompt.prompt).toContain("earlier claims\n\nNow score the content")
})

test("a maker's long notes reach the model, and still fit its reserved input", async () => {
	const longReleaseNotes = `${"A new feature. ".repeat(1500)}Node 20 is no longer supported.`
	const longTopicContext = "topic context ".repeat(5000)
	const majorReleasePrompt = await loadPromptFragment("scan-review-major-release")
	const majorReleaseScorePrompt = await buildScorePrompt(
		longReleaseNotes,
		longTopicContext,
		"m".repeat(1800),
		majorReleasePrompt,
	)
	expect(majorReleaseScorePrompt.prompt).toContain("Node 20 is no longer supported.")

	// any other page is cut much earlier
	const ordinaryScorePrompt = await buildScorePrompt(longReleaseNotes, longTopicContext)
	expect(ordinaryScorePrompt.prompt).not.toContain("Node 20 is no longer supported.")
})

// Protect both safety outcomes and keep malformed calls out of public state.
test("unsafe content stops after one full score", async () => {
	stubScoringReplies([{ score: 0.9, isUnsafe: true, relevanceExplanation: "" }])
	const result = await scoreResource("explicit page", "topic", newBudget())
	expect(result.isUnsafe).toBeTrue()
	expect(scoringRequests.length).toBe(1)
})

test("discard any text accompanying an unsafe verdict", async () => {
	stubScoringReplies([{ score: 0.9, relevanceExplanation: "do not publish", isUnsafe: true }])
	const result = await scoreResource("page", "topic", newBudget())
	expect(result).toEqual({ score: 0.9, isUnsafe: true, relevanceExplanation: "" })
	expect(scoringRequests.length).toBe(1)
})

test("a missing safety judgment cannot become a safe Finding", async () => {
	stubScoringReplies([{ score: 0.2, relevanceExplanation: "an incomplete decision" }])
	const budget = newBudget()
	await expect(scoreResource("page", "topic", budget)).rejects.toThrow()
	expect(budget.stageCosts.scoringPremium).toBeGreaterThan(0)
	expect(scoringRequests.length).toBe(1)
})

test("a safe low score has a full note and one charge", async () => {
	const reply = { score: 0.2, relevanceExplanation: "The tests cover a different engine.", isUnsafe: false }
	stubScoringReplies([reply])
	const budget = newBudget()
	expect(await scoreResource("page", "topic", budget)).toEqual(reply)
	// Preserve both cost keys on an in-flight Scan.
	expect(scoringRequests.map((request) => request.model)).toEqual(["glm-5p4"])
	expect(budget.stageCosts.scoringCheap).toBe(0)
	expect(budget.stageCosts.scoringPremium).toBeGreaterThan(0)
})

test("charge both attempts when a blank note is recovered", async () => {
	const answer = { score: 0.2, isUnsafe: false, relevanceExplanation: "The depot opens on Friday." }
	spyOn(Bun, "sleep").mockResolvedValue(undefined)
	spyOn(console, "warn").mockImplementation(() => {})
	stubScoringReplies([answer, { ...answer, relevanceExplanation: "  " }, answer])
	const clean = newBudget(),
		retried = newBudget()
	// Compare with a clean answer using the same token receipt.
	await scoreResource("page", "topic", clean)
	expect(await scoreResource("page", "topic", retried)).toEqual(answer)
	expect(scoringRequests.length).toBe(3)
	expect(retried.spentDollars).toBeCloseTo(2 * clean.spentDollars, 9)
})

test("never publish a second blank or retry a blank past the Scan limit", async () => {
	spyOn(Bun, "sleep").mockResolvedValue(undefined)
	spyOn(console, "warn").mockImplementation(() => {})
	stubScoringReplies([{ score: 0.8, isUnsafe: false, relevanceExplanation: "" }])
	await expect(scoreResource("page", "topic", newBudget())).rejects.toThrow()
	expect(scoringRequests.length).toBe(2)
	// The first billed response exhausts this Scan.
	const tinyBudget = { ...newBudget(), limitDollars: 1e-12 }
	await expect(scoreResource("page", "topic", tinyBudget)).rejects.toThrow()
	expect(scoringRequests.length).toBe(3)
})

test("a link safety check still judges the page without asking for a note", async () => {
	const queries = stubConnectionPool(() => [])
	stubScoringReplies([{ score: 0.2, isUnsafe: true }])
	const link = { resourceId: "resource", resourceContent: "page", topicContext: "topic" }
	expect(await judgeResourceSafety(link)).toBeTrue()
	// Keep a failed check from changing the stored mark.
	expect(scoringRequests[0]?.model).toBe("cheap-model")
	expect(JSON.stringify(scoringRequests[0])).not.toContain("relevanceExplanation")
	stubScoringReplies([{ score: 0.9 }])
	await expect(judgeResourceSafety(link)).rejects.toThrow()
	expect(queries.filter((row) => row.text.startsWith('update "resources"'))).toHaveLength(1)
})

// enforce the same output bound that the paid section reserves
test("ordinary scoring bounds the full call and charges invalid output", async () => {
	stubScoringReplies([{}])
	const budget = newBudget()
	await expect(scoreResource("page", "topic", budget)).rejects.toThrow()

	// Apply the same output limit used in the reservation.
	expect(scoringRequests).toHaveLength(1)
	for (const request of scoringRequests) {
		expect(request.max_tokens ?? request.max_completion_tokens).toBe(SCORE_OUTPUT_TOKENS)
	}
	expect(scoringRequests[0]?.reasoning_effort).toBe("low")
	expect(budget.stageCosts.scoringPremium).toBeGreaterThan(0)
})

// large example titles cannot exceed the reserved prompt input
test("scoring bounds long Topic examples while retaining the full attachment context", async () => {
	const content = "x".repeat(8000)
	const context = `${"a".repeat(24_000)}attachment-end${"example title ".repeat(4000)}outside-boundary`
	const result = await buildScorePrompt(content, context)
	expect(result.prompt).toContain("attachment-end")
	expect(result.prompt).not.toContain("outside-boundary")
	expect(result.prompt.length).toBeLessThanOrEqual(48_000)
})

// bonus-bearing candidates still call the scoring models and record their page-grounded explanation
