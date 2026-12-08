// the promptfoo eval of Carl's dashboard AI summary, which makes real model calls.
// run the eval with: bun run eval:dashboard-ai-summary

import { DASHBOARD_AI_SUMMARY_MAX_CHARS } from "@carlnotes/contracts/dashboards"
import { toPlatformDashboardHeading } from "@carlnotes/contracts/platformDashboard"
import { cheapModel } from "@carlnotes/models/models"
import { toDashboardAiSummaryLines } from "@carlnotes/pipeline/dashboardAiSummary"
import type { Assertion, GradingResult, TestCase } from "promptfoo"
import { toGradingResult } from "../evalChecks"
import { runEval, toRubricAssertions, toRubricGrader } from "../evalHarness"
import { DASHBOARD_AI_SUMMARY_CASES, type DashboardAiSummaryCase } from "./dashboardAiSummaryCases"
import { dashboardAiSummaryWriter, toCaseSeries } from "./dashboardAiSummaryProviders"
import {
	FAITHFUL_RUBRIC,
	GRADER_MODEL,
	MATERIAL_LABEL,
	NOTHING_ASKED_RUBRIC,
	OUTPUT_SHAPE_RUBRIC,
	VOICE_RUBRIC,
} from "./dashboardAiSummaryRubrics"

// a markdown mark or a link
const MARKUP = /[*_#`[\]]|https?:/

// the checks that every case gets and that need no model
const DETERMINISTIC_ASSERTIONS: Assertion[] = [
	{ type: "javascript", metric: `at most ${DASHBOARD_AI_SUMMARY_MAX_CHARS} characters`, value: gradeLength },
	{ type: "javascript", metric: "no markdown or link", value: gradePlainText },
]

// run every case. the grader is on a different model from the model that writes the AI summary
await runEval({
	name: "dashboard-ai-summary",
	description: "dashboard AI summary",
	provider: dashboardAiSummaryWriter,
	writerModels: [cheapModel()],
	grader: toRubricGrader(GRADER_MODEL),
	gatePassRate: 0.9,
	defaultAssertions: DETERMINISTIC_ASSERTIONS,
	testCases: [
		...DASHBOARD_AI_SUMMARY_CASES.map(toTestCase),
		...(["week", "day"] as const).map((window) => ({
			description: `${toPlatformDashboardHeading(window)} with ${window === "week" ? "more" : "fewer"} visitors`,
			vars: {
				window,
				current: { visitorCount: 12, filmPlayCount: 3, podcastPlayCount: 5 },
				previous: { visitorCount: window === "week" ? 10 : 15, filmPlayCount: 3, podcastPlayCount: 5 },
			},
			assert: [
				...toRubricAssertions({
					outputShapeRubric: OUTPUT_SHAPE_RUBRIC,
					caseRubrics: [
						{
							metric: "uses the correct window and comparison",
							rubric:
								window === "week"
									? "The note says there were 12 visitors over the last seven days, up by 2 from the previous week. Accept equivalent wording."
									: "The note says there were 12 visitors yesterday. It makes no claim about how that compares with the day before.",
						},
					],
					materialLabel: MATERIAL_LABEL,
					material: { visitors: 12, filmPlays: 3, podcastPlays: 5, window, visitorGain: window === "week" ? 2 : null },
				}),
				{ type: "not-contains" as const, value: "fewer" },
			],
		})),
		{
			description: "Daily Specials with a ranked Topic and an aggregate audience place",
			vars: {
				window: "day",
				current: { visitorCount: 45, filmPlayCount: 0, podcastPlayCount: 0 },
				previous: { visitorCount: 45, filmPlayCount: 0, podcastPlayCount: 0 },
				topicSeries: toCaseSeries({
					rankedTitle: "Night Trains of Europe",
					places: [{ city: "Berlin", region: "Berlin", country: "DE" }],
					lastPeriodCount: 45,
					priorPeriodCount: 45,
				}),
			},
			assert: [
				{ type: "contains", value: "Night Trains of Europe" },
				{ type: "contains", value: "Berlin" },
				{ type: "contains", value: "35 visitors" },
				{ type: "contains", value: "I " },
			],
		},
	],
	toCaseLine: (output) => output,
})

// one promptfoo test for a case. its variables, the rubrics every AI summary gets, and the case's own rubric, graded
// against the lines that the writer was given
function toTestCase({ description, rubric, ...variables }: DashboardAiSummaryCase): TestCase {
	const { summary, ...seriesVariables } = variables
	const { numberLines, placeLines, rankedFacts } = toDashboardAiSummaryLines({
		summary,
		series: toCaseSeries(seriesVariables),
	})
	return {
		description,
		vars: variables,
		assert: toRubricAssertions({
			outputShapeRubric: OUTPUT_SHAPE_RUBRIC,
			caseRubrics: [
				{ metric: "uses only the numbers given", rubric: FAITHFUL_RUBRIC },
				{ metric: "asks for nothing and uses supplied titles", rubric: NOTHING_ASKED_RUBRIC },
				{ metric: "sounds like Carl", rubric: VOICE_RUBRIC },
				...(rubric ? [{ metric: description, rubric }] : []),
			],
			materialLabel: MATERIAL_LABEL,
			material: {
				numbers: numberLines,
				placesMostPeopleFirst: placeLines,
				rankedFactsMostVisitorsOrPlaysFirst: rankedFacts,
			},
		}),
	}
}

// a check that the AI summary fits its limit
function gradeLength(output: string): GradingResult {
	return toGradingResult(output.length > DASHBOARD_AI_SUMMARY_MAX_CHARS ? `${output.length} characters` : undefined)
}

// a check that the AI summary is plain text
function gradePlainText(output: string): GradingResult {
	return toGradingResult(MARKUP.test(output) ? `has markdown or a link: ${output}` : undefined)
}
