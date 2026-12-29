// the promptfoo eval of the Topic Post summary, which makes real model calls.
// run the eval with: bun run eval:topic-post-summary

import { TOPIC_POST_SUMMARY_MAX_CHARS } from "@carlnotes/contracts/topicPosts"
import { cheapModel, scoreModel } from "@carlnotes/models/models"
import type { Assertion, GradingResult, TestCase } from "promptfoo"
import { toGradingResult } from "../evalChecks"
import { runEval, toRubricAssertions, toRubricGrader } from "../evalHarness"
import { TOPIC_POST_SUMMARY_CASES, type TopicPostSummaryCase } from "./topicPostSummaryCases"
import { topicPostSummaryWriter } from "./topicPostSummaryProviders"
import {
	FAITHFUL_RUBRIC,
	GRADER_MODEL,
	LINK_FAITHFUL_RUBRIC,
	LINK_MATERIAL_LABEL,
	LINK_OUTPUT_SHAPE_RUBRIC,
	LINK_QUOTING_RUBRIC,
	LINK_RETELLING_RUBRIC,
	LINK_TOPIC_RUBRIC,
	MATERIAL_LABEL,
	OUTPUT_SHAPE_RUBRIC,
	SUBJECT_RUBRIC,
	toKeyFactsRubric,
} from "./topicPostSummaryRubrics"

// a markdown mark, a link, or a line break
const MARKUP_OR_BREAK = /[*_#`[\]]|https?:|\n/

// the checks that every case gets and that need no model
const DETERMINISTIC_ASSERTIONS: Assertion[] = [
	{ type: "javascript", metric: `at most ${TOPIC_POST_SUMMARY_MAX_CHARS} characters`, value: gradeLength },
	{ type: "javascript", metric: "plain text on one line", value: gradePlainText },
	{ type: "javascript", metric: "in Carl's first person", value: gradeFirstPerson },
]

// run every case. the grader is on a different model from the model that writes the summary
await runEval({
	name: "topic-post-summary",
	description: "topic post summary",
	provider: topicPostSummaryWriter,
	writerModels: [cheapModel(), scoreModel()],
	grader: toRubricGrader(GRADER_MODEL),
	gatePassRate: 0.9,
	defaultAssertions: DETERMINISTIC_ASSERTIONS,
	originalCaseCount: 6,
	testCases: TOPIC_POST_SUMMARY_CASES.map(toTestCase),
	toCaseLine: (output) => output,
})

// one promptfoo test for a case. its variables, the rubrics every summary of its kind gets, and the case's own rubric
function toTestCase({ description, rubric, keyFacts, ...variables }: TopicPostSummaryCase): TestCase {
	const keyFactsRubric = { metric: "keeps the key facts", rubric: toKeyFactsRubric(keyFacts) }
	const caseRubrics = rubric ? [{ metric: description, rubric }] : []

	// a link case is graded on the topic, retelling, and quoting, against the article it shares. a written case is
	// graded against the Topic Post itself
	const isLinkCase = variables.kind === "link"
	const kindRubrics = isLinkCase
		? [
				keyFactsRubric,
				{ metric: "says only what the article says", rubric: LINK_FAITHFUL_RUBRIC },
				{ metric: "says why it matters for the topic", rubric: LINK_TOPIC_RUBRIC },
				{ metric: "never retells the article", rubric: LINK_RETELLING_RUBRIC },
				{ metric: "never quotes the article", rubric: LINK_QUOTING_RUBRIC },
			]
		: [
				keyFactsRubric,
				{ metric: "says only what the post says", rubric: FAITHFUL_RUBRIC },
				{ metric: "is about the subject, not the post", rubric: SUBJECT_RUBRIC },
			]
	return {
		description,
		vars: variables,
		assert: toRubricAssertions({
			outputShapeRubric: isLinkCase ? LINK_OUTPUT_SHAPE_RUBRIC : OUTPUT_SHAPE_RUBRIC,
			caseRubrics: [...kindRubrics, ...caseRubrics],
			materialLabel: isLinkCase ? LINK_MATERIAL_LABEL : MATERIAL_LABEL,
			material: variables,
		}),
	}
}

// a check that the summary fits its limit
function gradeLength(output: string): GradingResult {
	return toGradingResult(
		output.length > TOPIC_POST_SUMMARY_MAX_CHARS
			? `${output.length} of ${TOPIC_POST_SUMMARY_MAX_CHARS} characters`
			: undefined,
	)
}

// a check that the summary is plain text on one line
function gradePlainText(output: string): GradingResult {
	return toGradingResult(MARKUP_OR_BREAK.test(output) ? `has markdown, a link, or a line break: ${output}` : undefined)
}

// a check that Carl speaks as himself
function gradeFirstPerson(output: string): GradingResult {
	return toGradingResult(/\b(I|I'm|I've|I'd|[Mm]y|[Mm]e)\b/.test(output) ? undefined : `no first person: ${output}`)
}
