import {
	DEFAULT_INSPECTION_MODEL,
	type InspectionKind,
	inspectionModels,
	type ReleasedInspectionModel,
} from "@carlnotes/contracts/enums"
import { inspectionSelectionPrice } from "@carlnotes/contracts/inspectionEstimates"
import { isInspectionModelAllowed, SECURITY_INSPECTION_MODEL } from "@carlnotes/contracts/inspectionProviders"
import { NEW_INSPECTION_COPY, type NewInspectionState } from "./newInspection"

const INSPECTION_MODEL_NAMES: Record<ReleasedInspectionModel, string> = {
	anthropicPremium: "Claude Fable 5.2",
	anthropicStandard: "Claude Opus 5.6",
	openaiPremium: "GPT-6.2 Astra",
	openaiStandard: "GPT-6.2 Sol",
}

// the props of each app's dropdown of the AI models that an Inspection can run on
export type InspectionModelSelectProps = ReturnType<typeof toInspectionModelField> & {
	label: string
	isDisabled: boolean
	onChange: (value: string) => void
}

/** Keep the owner's model selection when they switch back from Security's restricted model. */
export function toInspectionModelField(
	selection: Partial<Pick<NewInspectionState, "inspectionModel" | "inspectionKind" | "inspectionPreview" | "refusal">>,
): {
	value: ReleasedInspectionModel
	description?: string
	options: ReturnType<typeof toInspectionModelOptions>
} {
	const { inspectionKind = "performance", inspectionModel } = selection
	const isSecurityInspection = inspectionKind === "security"
	return {
		value: isSecurityInspection
			? SECURITY_INSPECTION_MODEL
			: (inspectionModel ?? toServerDefaultInspectionModel(selection)),
		description: isSecurityInspection ? NEW_INSPECTION_COPY.securityAiModelNotice : undefined,
		options: toInspectionModelOptions(inspectionKind),
	}
}

/**
 * Returns only the readers available to both apps.
 */
export function toInspectionModelOptions(inspectionKind: InspectionKind): {
	value: ReleasedInspectionModel
	label: string
	isDisabled: boolean
}[] {
	return inspectionModels
		.filter((inspectionModel) => isInspectionModelAllowed(inspectionKind, inspectionModel))
		.map((inspectionModel) => ({
			value: inspectionModel,
			label: INSPECTION_MODEL_NAMES[inspectionModel],
			isDisabled: false,
		}))
}

/** Offer a different model after a budget refusal as well as beside a valid estimate. */
export function canChooseInspectionModel({ inspectionPreview, refusal }: NewInspectionState): boolean {
	if (refusal?.isUsingCustomerModel || inspectionPreview?.isUsingCustomerModel) {
		return false
	}
	return refusal ? refusal.refusal === "short" : !!inspectionPreview
}

/** Reprice the measured selection immediately. The server checks its size and cost again on Start. */
export function withInspectionModel(
	newInspectionState: NewInspectionState,
	inspectionModel: ReleasedInspectionModel,
): NewInspectionState {
	// an earlier refusal needs a new preview before it can authorize a start
	const { inspectionPreview, inspectionKind = "performance" } = newInspectionState
	if (inspectionKind === "security" || !canChooseInspectionModel(newInspectionState)) {
		return newInspectionState
	}
	if (!inspectionPreview || newInspectionState.refusal) {
		return { ...newInspectionState, inspectionModel }
	}

	// use the same price for the estimate and the amount confirmed at creation
	const { estimateLowCents, estimateHighCents, overBudgetCents, ...selection } = inspectionPreview
	const price = inspectionSelectionPrice({
		inspectableFileCount: selection.inspectableFileCount,
		canUseSharedReads: selection.canUseSharedReads,
		inspectionKind,
		inspectableBytes: inspectionPreview.inspectableBytes,
		inspectionModel,
		defaultInspectionModel: toServerDefaultInspectionModel(newInspectionState),
	})
	return { ...newInspectionState, inspectionModel, inspectionPreview: { ...selection, ...price } }
}

/**
 * Show the server’s default. APIs that predate the default field always used Fable.
 */
function toServerDefaultInspectionModel({
	inspectionPreview,
	refusal,
}: Partial<Pick<NewInspectionState, "inspectionPreview" | "refusal">>): ReleasedInspectionModel {
	const latestResponse = refusal ?? inspectionPreview
	return latestResponse ? (latestResponse.defaultInspectionModel ?? "anthropicPremium") : DEFAULT_INSPECTION_MODEL
}
