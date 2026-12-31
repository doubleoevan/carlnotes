import { writingModel } from "@carlnotes/models/writingModels"
import { writePersonalSourcesContext } from "@carlnotes/pipeline/personalSources/contextWriter"
import type { ApiProvider } from "promptfoo"
import { toGradingResult } from "../evalChecks"
import { runEval, toRubricAssertions, toRubricGrader } from "../evalHarness"
import { requireDisposableDatabase } from "../evalPrivate"
import { checkPersonalSourcesContext, PERSONAL_SOURCES_CONTEXT_CASES } from "./personalSourcesContextCases"
import { GRADER_MODEL, MATERIAL_LABEL, OUTPUT_SHAPE_RUBRIC, SUPPORT_RUBRIC } from "./personalSourcesContextRubrics"

// bounded synthetic cases exercise the production writer; ordinary tests import only the cases and checks
const provider: ApiProvider = {
	id: () => "personal-sources-context",
	callApi: async (_prompt, context) => {
		const input = context?.vars as (typeof PERSONAL_SOURCES_CONTEXT_CASES)[number]
		const result = await writePersonalSourcesContext(input)
		return { output: result.text }
	},
}

requireDisposableDatabase()
await runEval({
	name: "personal-sources-context",
	description: "private Personal sources summary",
	provider,
	writerModels: [writingModel("personalContext")],
	grader: toRubricGrader(GRADER_MODEL),
	gatePassRate: 1,
	defaultAssertions: [
		{
			type: "javascript",
			metric: "bounded private summary",
			value: (output: string) => toGradingResult(checkPersonalSourcesContext(output)),
		},
	],
	testCases: PERSONAL_SOURCES_CONTEXT_CASES.map((fixture) => ({
		description: fixture.description,
		vars: fixture,
		assert: [
			...fixture.expected.map((value) => ({ type: "icontains" as const, value })),
			...toRubricAssertions({
				outputShapeRubric: OUTPUT_SHAPE_RUBRIC,
				caseRubrics: [
					{
						metric: "supported and useful",
						rubric: SUPPORT_RUBRIC,
					},
				],
				materialLabel: MATERIAL_LABEL,
				material: {
					topic: fixture.topic,
					entries: fixture.entries,
					hasIncompleteCoverage: fixture.hasIncompleteCoverage,
				},
			}),
		],
	})),
	toCaseLine: (output) => `${output.length} context characters`,
})
