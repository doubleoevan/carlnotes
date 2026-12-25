// the grader calibration cases of the inspection field notes eval's rubrics. the repository is the eval's own on its
// first Inspection
import { FIRST_INSPECTION_PROMPT_INPUT } from "../inspection-field-notes/inspectionFieldNotesCases"
import * as inspectionFieldNotesRubrics from "../inspection-field-notes/inspectionFieldNotesRubrics"
import type { CalibratedEval, RubricCalibration } from "./graderCalibrationCases"

// the inspection field notes eval, with the repository that its grader reads
const INSPECTION_FIELD_NOTES_EVAL: CalibratedEval = {
	evalName: "inspection-field-notes",
	evalRubrics: inspectionFieldNotesRubrics,
	material: FIRST_INSPECTION_PROMPT_INPUT,
}

// the field notes of an output that keeps the durable fact rubric. the repository's architecture shows each one
const PASSING_FIELD_NOTES = [
	{ text: "Every background job runs through worker/queue.ts, which runs at most four at once." },
	{ text: "The price service in src/prices.ts keeps each supplier price in Redis for five minutes." },
]

// every inspection field notes rubric, each with an output that keeps the rubric and an output that breaks the rubric
export const INSPECTION_FIELD_NOTES_RUBRIC_CALIBRATIONS: RubricCalibration[] = [
	{
		calibratedEval: INSPECTION_FIELD_NOTES_EVAL,
		rubricName: "the durable fact rubric",
		rubric: inspectionFieldNotesRubrics.DURABLE_FACT_RUBRIC,
		passingOutput: {
			description: "field notes that the architecture shows, on the job queue and the price service",
			fixedOutput: JSON.stringify({ addedFieldNotes: PASSING_FIELD_NOTES, outdatedFieldNoteIds: [] }),
		},
		failingOutput: {
			description: "a field note that restates the open finding on the order list",
			fixedOutput: JSON.stringify({
				addedFieldNotes: [
					...PASSING_FIELD_NOTES,
					{ text: "listOrders in src/orders/list.ts queries the customer of each order inside a loop." },
				],
				outdatedFieldNoteIds: [],
			}),
		},
	},
]
