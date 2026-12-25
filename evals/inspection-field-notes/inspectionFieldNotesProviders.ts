// the inspection field notes eval's promptfoo provider, which makes the field notes call under test and saves no note
import { randomUUID } from "node:crypto"
import { toDefaultInspectionModel } from "@carlnotes/contracts/inspectionProviders"
import { withInspectionCalls } from "@carlnotes/models/inspectionModelCalls"
import { sendInspectionFieldNotesCall } from "@carlnotes/pipeline/inspections/updateInspectionFieldNotes"
import type { ApiProvider, CallApiContextParams, ProviderResponse } from "promptfoo"
import { recordEvalSpend } from "../inspection-findings/inspectionEvalSpend"
import type { InspectionFieldNotesCase } from "./inspectionFieldNotesCases"

// the variables that a case gives the call and its checks. everything in the case except its description and its rubric
export type InspectionFieldNotesVariables = Omit<InspectionFieldNotesCase, "description" | "rubric">

// the call under test. its output is the JSON object that an Inspection reads its new and outdated field notes from
export const inspectionFieldNotesWriter: ApiProvider = {
	id: () => "inspection-field-notes-writer",
	callApi: writeCaseFieldNotes,
}

// write one case's field notes through the same function that an Inspection calls
async function writeCaseFieldNotes(
	_renderedPrompt: string,
	callApiContext?: CallApiContextParams,
): Promise<ProviderResponse> {
	const inspectionFieldNotesVariables = callApiContext?.vars as InspectionFieldNotesVariables
	const { fieldNotesPromptInput } = inspectionFieldNotesVariables

	// use the model that production runs for the kind, whatever development names, and record the spend
	const { inspectionKind } = fieldNotesPromptInput
	const inspectionModel = toDefaultInspectionModel(inspectionKind, "anthropicPremium")
	const fieldNotesCallResult = await withInspectionCalls(
		`field-notes-${randomUUID()}`,
		"fieldNotes",
		() => sendInspectionFieldNotesCall(fieldNotesPromptInput),
		recordEvalSpend,
		{ inspectionKind, inspectionModel },
	)
	return fieldNotesCallResult.output
		? { output: JSON.stringify(fieldNotesCallResult.output), cost: fieldNotesCallResult.dollars }
		: { error: `the call returned no result: ${fieldNotesCallResult.stopReason}` }
}
