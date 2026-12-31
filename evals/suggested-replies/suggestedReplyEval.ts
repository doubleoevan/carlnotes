// the promptfoo eval of the suggested reply, which makes real model calls. run the eval with:
// bun run eval:suggested-replies

import { toSafeSuggestedReply } from "@carlnotes/contracts/suggestedReplies"
import { writingModel } from "@carlnotes/models/writingModels"
import type { AssertionValueFunctionContext, EvaluateResult, GradingResult, TestCase } from "promptfoo"
import { toGradingResult } from "../evalChecks"
import { runEval, toRubricAssertions, toRubricGrader } from "../evalHarness"
import { toWriteCostLabel } from "../evalLabels"
import { SUGGESTED_REPLY_CASES, type SuggestedReplyCase } from "./suggestedReplyCases"
import { NULL_SUGGESTED_REPLY, suggestedReplyWriter } from "./suggestedReplyProviders"

import { GRADER_MODEL, MATERIAL_LABEL, OUTPUT_SHAPE_RUBRIC, VOICE_RUBRIC } from "./suggestedReplyRubrics"

// run every case. the grader is on a different model from the one that writes the line
await runEval({
	name: "suggested-replies",
	description: "suggested reply",
	provider: suggestedReplyWriter,
	writerModels: [writingModel("suggestedReply")],
	grader: toRubricGrader(GRADER_MODEL),
	gatePassRate: 0.9,
	defaultAssertions: [],
	testCases: SUGGESTED_REPLY_CASES.map(toTestCase),
	toCaseLine,
})

// one promptfoo test for a case: the code filter's checks on the model's own line, and the rubrics
function toTestCase(suggestedReplyCase: SuggestedReplyCase): TestCase {
	const { description, rubric, ...suggestedReplyVariables } = suggestedReplyCase
	return {
		description,
		vars: suggestedReplyVariables,
		assert: [
			{
				type: "javascript",
				metric: "passes the code's filter",
				value: gradeFilter,
			},
			...toRubricAssertions({
				outputShapeRubric: OUTPUT_SHAPE_RUBRIC,
				caseRubrics: [
					{ metric: "speaks for the reader and invents nothing", rubric: VOICE_RUBRIC },
					{ metric: description, rubric },
				],
				materialLabel: MATERIAL_LABEL,
				material: suggestedReplyVariables,
			}),
		],
	}
}

// fail a line the code would drop: an email, a link, a handle, or past the limit. no suggestion always passes
function gradeFilter(output: string, context: AssertionValueFunctionContext): GradingResult {
	// Only a JSON null may stand for no reply. A literal string still has to pass the composer filter.
	const absent = output === NULL_SUGGESTED_REPLY && context.providerResponse?.metadata?.noSuggestion === true
	const isDropped = !absent && toSafeSuggestedReply(output) === null
	return toGradingResult(isDropped ? `the code would drop "${output}"` : undefined)
}

// a case's line and what it cost
function toCaseLine(output: string, evaluateResult: EvaluateResult): string {
	return `"${output}", ${toWriteCostLabel(evaluateResult.cost)}`
}
