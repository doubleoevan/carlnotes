import { DEFAULT_INSPECTION_MODEL, type InspectionModel, inspectionModels } from "@carlnotes/contracts/enums"
import { toDefaultInspectionEstimateCents } from "@carlnotes/contracts/inspections"
import { NEW_INSPECTION_COPY, type NewInspectionKind, type NewInspectionState } from "./newInspection"

const INSPECTION_MODEL_NAMES: Record<InspectionModel, string> = {
	anthropicPremium: "Claude Fable 5.2",
	anthropicStandard: "Claude Opus 5.5",
	openaiPremium: "GPT-6.2 Astra",
	openaiStandard: "GPT-6.2 Sol",
}

// Only Opus is available for the Security preview.
export const SECURITY_INSPECTION_MODEL = "anthropicStandard"

/** Keep the owner's model selection when they switch back from the restricted preview. */
export function toInspectionModelField({ inspectionKind = "performance", inspectionModel }: NewInspectionState): {
	value: InspectionModel
	description?: string
	options: ReturnType<typeof toInspectionModelOptions>
} {
	const isSecurityInspection = inspectionKind === "security"
	return {
		value: isSecurityInspection ? SECURITY_INSPECTION_MODEL : (inspectionModel ?? DEFAULT_INSPECTION_MODEL),
		description: isSecurityInspection ? NEW_INSPECTION_COPY.securityAiModelNotice : undefined,
		options: toInspectionModelOptions(inspectionKind),
	}
}

/** Both apps keep unavailable choices visible. */
export function toInspectionModelOptions(inspectionKind: NewInspectionKind): {
	value: InspectionModel
	label: string
	isDisabled: boolean
}[] {
	return inspectionModels.map((value) => ({
		value,
		label: INSPECTION_MODEL_NAMES[value],
		isDisabled: inspectionKind === "security" && value !== SECURITY_INSPECTION_MODEL,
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
export function withInspectionModel(state: NewInspectionState, inspectionModel: InspectionModel): NewInspectionState {
	// an earlier refusal needs a new preview before it can authorize a start
	const { inspectionPreview, inspectionKind = "performance" } = state
	if (inspectionKind === "security") {
		return state
	}
	if (!inspectionPreview || state.refusal) {
		return { ...state, inspectionModel }
	}

	// use the same price for the estimate and the amount confirmed at creation
	const estimateCents = toDefaultInspectionEstimateCents(
		inspectionKind,
		inspectionPreview.inspectableBytes,
		inspectionModel,
	)
	return { ...state, inspectionModel, inspectionPreview: { ...inspectionPreview, estimateCents } }
}
