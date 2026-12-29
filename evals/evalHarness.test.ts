import { toPercentLabel } from "./evalLabels"
// eval harness tests: the gate and its interval, and the rubric assertions

import { expect, test } from "bun:test"
import { evaluate } from "promptfoo"
import { toGateResult, toRubricAssertions } from "./evalHarness"

test("an eval below its gate is named below it, and a report-only eval never is", () => {
	// 10 of 12 is 83 percent, below a 90 percent gate, with an interval that holds the pass rate
	const belowGateResult = toGateResult({ passedRunCount: 10, runCount: 12, gatePassRate: 0.9 })
	expect(belowGateResult.isBelowGate).toBe(true)
	expect(belowGateResult.gateText).toBe("below its 90% gate")
	expect(belowGateResult.intervalLow).toBeLessThan(belowGateResult.passRate)
	expect(belowGateResult.intervalHigh).toBeGreaterThan(belowGateResult.passRate)

	// every run passed, so the rate clears a full gate and the interval stays inside 0 to 1
	expect(toPercentLabel(395 / 396)).toBe("<100%")
	const fullGateResult = toGateResult({ passedRunCount: 12, runCount: 12, gatePassRate: 1 })
	expect(fullGateResult.isBelowGate).toBe(false)
	expect(fullGateResult.intervalHigh).toBe(1)
	expect(fullGateResult.intervalLow).toBeGreaterThan(0.7)

	// a report-only eval has no gate to fall below, even at no passes
	const reportOnlyGateResult = toGateResult({ passedRunCount: 0, runCount: 6, gatePassRate: null })
	expect(reportOnlyGateResult).toMatchObject({ isBelowGate: false, gateText: "report only" })
})

test("a rubric assertion puts the output's shape before the rubric and the writer's material after it", () => {
	// build one rubric assertion, then check that the shape comes first and the material last
	const [rubricAssertion] = toRubricAssertions({
		outputShapeRubric: "The output is a reply.",
		caseRubrics: [{ metric: "stays short", rubric: " Fail a long reply. " }],
		materialLabel: "The question",
		material: { question: "Which grinder?" },
	})
	expect(rubricAssertion).toEqual({
		type: "llm-rubric",
		metric: "stays short",
		transform: expect.any(String),
		value: 'The output is a reply. Fail a long reply.\n\nThe question:\n{\n  "question": "Which grinder?"\n}',
	})
})

test("rubrics receive exact strings and reject an invalid negative grade", async () => {
	// exercise the real assertion path without a provider account
	Bun.env.PROMPTFOO_DISABLE_TELEMETRY = "true"
	const raw = [
		"null",
		"false",
		"42",
		'"quoted"',
		"[1,null]",
		'{"x":[null]}',
		"   ",
		"plain",
		"line\nbreak",
		"<Output>",
		"  001  ",
	]
	const messages: string[] = []
	const [assertion] = toRubricAssertions({
		outputShapeRubric: "Reply.",
		caseRubrics: [{ metric: "truth", rubric: "Check." }],
		materialLabel: "Context",
		material: {},
	})
	if (!assertion) {
		throw Error("Missing assertion")
	}
	const grader = {
		id: () => "fake",
		callApi: async (prompt: string) => {
			messages.push(JSON.parse(prompt).at(-1).content)
			return {
				output: prompt.includes("unparseable") ? "oops" : JSON.stringify({ reason: "ok", score: 1, pass: true }),
			}
		},
	}
	// keep the negated example separate from affirmative controls
	const result = await evaluate(
		{
			prompts: ["example"],
			providers: [{ id: () => "fixture", callApi: async (_prompt, ctx) => ({ output: String(ctx?.vars?.answer) }) }],
			defaultTest: { options: { provider: grader } },
			tests: [
				...raw.map((answer) => ({ vars: { answer }, assert: [assertion] })),
				{ vars: { answer: "unparseable" }, assert: [{ ...assertion, type: "not-llm-rubric" }] },
			],
			writeLatestResults: false,
		},
		{ cache: false },
	)
	const summary = await result.toEvaluateSummary()
	for (const answer of raw) {
		expect(messages.some((text) => text.startsWith(`<Output>\n${answer}\n</Output>\n<Rubric>`))).toBe(true)
	}
	expect(summary.stats.successes).toBe(raw.length)
	expect(summary.results.at(-1)?.success).toBe(false)
}, 15000)
