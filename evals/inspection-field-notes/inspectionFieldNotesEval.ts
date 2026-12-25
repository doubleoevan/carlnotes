// the promptfoo eval of the field notes that an Inspection keeps about its repository, which makes real model calls.
// run the eval with: bun run eval:inspection-field-notes
import { toInspectionModelAliases } from "@carlnotes/models/inspectionModelAliases"
import {
	type InspectionFieldNotesOutput,
	toFieldNoteChanges,
} from "@carlnotes/pipeline/inspections/updateInspectionFieldNotes"
import type { Assertion, AssertionValueFunctionContext, GradingResult, TestCase } from "promptfoo"
import { toGradingResult } from "../evalChecks"
import { runEval, toRubricAssertions, toRubricGrader } from "../evalHarness"
import { INSPECTION_FIELD_NOTES_CASES, type InspectionFieldNotesCase } from "./inspectionFieldNotesCases"
import { type InspectionFieldNotesVariables, inspectionFieldNotesWriter } from "./inspectionFieldNotesProviders"
import { DURABLE_FACT_RUBRIC, GRADER_MODEL, MATERIAL_LABEL, OUTPUT_SHAPE_RUBRIC } from "./inspectionFieldNotesRubrics"

// the checks that every case gets and that need no model
const DETERMINISTIC_ASSERTIONS: Assertion[] = [
	{ type: "javascript", metric: "adds only field notes that the app keeps", value: gradeAddedFieldNotes },
	{ type: "javascript", metric: "names exactly the outdated field notes", value: gradeOutdatedFieldNotes },
]

// run every case. the grader is on a different model from the models that write the field notes
await runEval({
	name: "inspection-field-notes",
	description: "inspection field notes",
	provider: inspectionFieldNotesWriter,
	writerModels: [
		toInspectionModelAliases("performance", "anthropicPremium").inspection,
		toInspectionModelAliases("quality", "anthropicPremium").inspection,
		toInspectionModelAliases("security", "anthropicStandard").inspection,
	],
	grader: toRubricGrader(GRADER_MODEL),
	gatePassRate: 0.9,
	defaultAssertions: DETERMINISTIC_ASSERTIONS,
	testCases: INSPECTION_FIELD_NOTES_CASES.map(toTestCase),
	toCaseLine: (writerOutput) => writerOutput,
})

// one promptfoo test for a case. its variables, and the rubrics over its repository
function toTestCase(inspectionFieldNotesCase: InspectionFieldNotesCase): TestCase {
	const { description, rubric, ...inspectionFieldNotesVariables } = inspectionFieldNotesCase
	const rubricAssertions = toRubricAssertions({
		outputShapeRubric: OUTPUT_SHAPE_RUBRIC,
		caseRubrics: [
			{ metric: "every added field note is a durable fact that the material shows", rubric: DURABLE_FACT_RUBRIC },
			{ metric: description, rubric },
		],
		materialLabel: MATERIAL_LABEL,
		material: inspectionFieldNotesVariables.fieldNotesPromptInput,
	})
	return { description, vars: inspectionFieldNotesVariables, assert: rubricAssertions }
}

// fail the check if the app would drop an added field note, such as one that is overlong, repeated, or past the limit
function gradeAddedFieldNotes(writerOutput: string, assertionContext: AssertionValueFunctionContext): GradingResult {
	const { fieldNotesPromptInput } = assertionContext.vars as InspectionFieldNotesVariables
	const inspectionFieldNotesOutput: InspectionFieldNotesOutput = JSON.parse(writerOutput)
	const { fieldNotes, rejectedFieldNotes } = fieldNotesPromptInput
	const { addedTexts } = toFieldNoteChanges(inspectionFieldNotesOutput, fieldNotes, rejectedFieldNotes)
	const droppedFieldNoteCount = inspectionFieldNotesOutput.addedFieldNotes.length - addedTexts.length
	return toGradingResult(
		droppedFieldNoteCount ? `the app would drop ${droppedFieldNoteCount} of the added field notes` : undefined,
	)
}

// fail the check unless the outdated ids are the case's own
function gradeOutdatedFieldNotes(writerOutput: string, assertionContext: AssertionValueFunctionContext): GradingResult {
	const { expectedOutdatedFieldNoteIds } = assertionContext.vars as InspectionFieldNotesVariables
	const { outdatedFieldNoteIds }: InspectionFieldNotesOutput = JSON.parse(writerOutput)
	const hasExpectedOutdatedFieldNoteIds =
		outdatedFieldNoteIds.toSorted().join() === expectedOutdatedFieldNoteIds.toSorted().join()
	return toGradingResult(
		hasExpectedOutdatedFieldNoteIds ? undefined : `the outdated ids are ${outdatedFieldNoteIds.join(", ") || "none"}`,
	)
}
