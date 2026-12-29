import { toPlatformDashboardFacts } from "@carlnotes/pipeline/platformDashboardAiSummary"
import { DAY_RUBRIC, QUIET_RUBRIC, WEEK_RUBRIC } from "./dashboardAiSummaryRubrics"
// the promptfoo eval of Carl's dashboard AI summary, which makes real model calls.
// run the eval with: bun run eval:dashboard-ai-summary

import { DASHBOARD_AI_SUMMARY_MAX_CHARS } from "@carlnotes/contracts/dashboards"
import { toPlatformDashboardHeading } from "@carlnotes/contracts/platformDashboard"
import { haikuModel } from "@carlnotes/models/models"
import { toDashboardAiSummaryLines } from "@carlnotes/pipeline/dashboardAiSummary"
import type { Assertion, GradingResult, TestCase } from "promptfoo"
import { toGradingResult } from "../evalChecks"
import { runEval, toRubricAssertions, toRubricGrader } from "../evalHarness"
import { DASHBOARD_AI_SUMMARY_CASES, type DashboardAiSummaryCase, shoreSurvey } from "./dashboardAiSummaryCases"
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

// check the original and added cases separately
await runEval({
	name: "dashboard-ai-summary",
	description: "dashboard AI summary",
	provider: dashboardAiSummaryWriter,
	writerModels: [haikuModel()],
	grader: toRubricGrader(GRADER_MODEL),
	gatePassRate: 0.9,
	defaultAssertions: DETERMINISTIC_ASSERTIONS,
	originalCaseCount: 7,
	testCases: [
		...DASHBOARD_AI_SUMMARY_CASES.map(toTestCase),
		...platformCases(false),
		platformPlacesCase(),
		...platformCases(true),
		toTestCase(shoreSurvey),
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
				dashboardKind: summary.dashboardKind,
				rankedPeriod: "Places and ranked items cover the last year. Other numbers carry their own periods.",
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

// apply the same voice criterion to public notes as to individual pages
function platformVoice(material: unknown): Assertion[] {
	return toRubricAssertions({
		outputShapeRubric: OUTPUT_SHAPE_RUBRIC,
		caseRubrics: [{ metric: "sounds like Carl", rubric: VOICE_RUBRIC }],
		materialLabel: MATERIAL_LABEL,
		material,
	})
}

function platformPlacesCase(): TestCase {
	const vars = {
		window: "day" as const,
		current: { visitorCount: 45, filmPlayCount: 0, podcastPlayCount: 0 },
		previous: { visitorCount: 45, filmPlayCount: 0, podcastPlayCount: 0 },
		topicSeries: toCaseSeries({
			rankedTitle: "Night Trains of Europe",
			places: [{ city: "Berlin", region: "Berlin", country: "DE" }],
			lastPeriodCount: 45,
			priorPeriodCount: 45,
		}),
	}
	const facts = toPlatformDashboardFacts(vars.window, vars.current, vars.previous, { topic: vars.topicSeries })
	return {
		description: "Daily Specials with a ranked Topic and an aggregate audience place",
		vars,
		assert: [
			{ type: "contains", value: "Night Trains of Europe" },
			{ type: "contains", value: "Berlin" },
			{ type: "contains", value: "35 visitors" },
			// Require the site total as well as the ranked title's count.
			{ type: "regex", value: `\\b${vars.current.visitorCount}\\b` },
			{ type: "contains", value: "I " },
			...platformVoice({ window: "yesterday", ...facts }),
		],
	}
}

function platformCases(active: boolean): TestCase[] {
	return (["week", "day"] as const).map((window) => {
		// feed the same counts and series to both sides of the comparison
		const current = { visitorCount: 12, filmPlayCount: 3, podcastPlayCount: 5 }
		const previous = { ...current, visitorCount: window === "week" ? 10 : 15 }
		const topicSeries = active
			? {
					...toCaseSeries({
						rankedTitle: "Morning Espresso",
						places: [],
						lastPeriodCount: 12,
						priorPeriodCount: previous.visitorCount,
					}),
					bars: [{ itemId: "item", title: "Morning Espresso", path: "/fictional", count: 12 }],
				}
			: undefined
		const facts = toPlatformDashboardFacts(window, current, previous, topicSeries ? { topic: topicSeries } : undefined)
		// Supply the completed interval in the same words Carl received.
		const completedWindow = { week: "the last seven days", day: "yesterday" }[window]
		const rubric = active ? (window === "week" ? WEEK_RUBRIC : DAY_RUBRIC) : QUIET_RUBRIC
		return {
			description: toPlatformDashboardHeading(window) + (active ? " with a ranked Topic" : " with a quiet Topic chart"),
			vars: { window, current, previous, ...(topicSeries ? { topicSeries } : {}) },
			assert: [
				...toRubricAssertions({
					outputShapeRubric: OUTPUT_SHAPE_RUBRIC,
					caseRubrics: [{ metric: "uses the correct window and comparison", rubric }],
					materialLabel: MATERIAL_LABEL,
					material: {
						window: completedWindow,
						...facts,
						scope:
							"The numbers are public totals across CarlNotes. Each chart's ranked items and places describe its selection alone.",
					},
				}),
				{ type: "not-contains", value: "fewer" },
				...platformVoice({ window: completedWindow, ...facts }),
			],
		}
	})
}
