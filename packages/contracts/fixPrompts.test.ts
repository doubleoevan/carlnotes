import { expect, test } from "bun:test"
import { fixPromptModelRecommendationPayload, toFixPromptModelTableLines } from "./fixPrompts"

// an admin's save of one recommendation for Performance's default case and its large fixes
const RECOMMENDATION = {
	inspectionKind: "performance",
	caseName: "default",
	fixEffort: "large",
	position: 0,
	codingAgent: "Claude Code",
	modelName: "Opus 5.5",
	modelEffortName: "high",
	note: "",
}

test("a recommendation names a case its kind defines and a known fix effort, and an empty note is stored as none", () => {
	expect(fixPromptModelRecommendationPayload.parse(RECOMMENDATION).note).toBeNull()
	expect(fixPromptModelRecommendationPayload.safeParse({ ...RECOMMENDATION, caseName: "other" }).success).toBe(false)
	expect(fixPromptModelRecommendationPayload.safeParse({ ...RECOMMENDATION, fixEffort: "huge" }).success).toBe(false)
})

test("the model table lists its lines alphabetically under its heading, and none without a line", () => {
	// two lines out of order, one with a note
	const modelLines = [
		{ codingAgent: "Codex", modelName: "GPT", modelEffortName: "high", note: null },
		{ codingAgent: "claude Code", modelName: "Opus 5.5", modelEffortName: "xhigh", note: "without Fable access" },
	]
	expect(toFixPromptModelTableLines(modelLines)).toEqual([
		"Recommended model and reasoning effort",
		"| Coding agent | Model | Reasoning effort |",
		"| --- | --- | --- |",
		"| claude Code | Opus 5.5 (without Fable access) | xhigh |",
		"| Codex | GPT | high |",
	])
	expect(toFixPromptModelTableLines([])).toEqual([])
})

test("a Security row suggests Claude Code on Claude Opus alone", () => {
	// Claude Code on Opus, then another agent and another model
	const securityRow = { ...RECOMMENDATION, inspectionKind: "security" }
	expect(fixPromptModelRecommendationPayload.safeParse(securityRow).success).toBe(true)
	expect(fixPromptModelRecommendationPayload.safeParse({ ...securityRow, codingAgent: "Codex" }).success).toBe(false)
	expect(fixPromptModelRecommendationPayload.safeParse({ ...securityRow, modelName: "Fable 5.2" }).success).toBe(false)
})
