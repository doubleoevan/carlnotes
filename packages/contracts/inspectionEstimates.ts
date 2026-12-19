// an Inspection's estimates and limits: the minimum estimate, the recording's reservation, the inspection size limit,
// what an Inspection reserves and needs to start, and the default estimate of a Topic with no succeeded Inspection

import type { InspectionKind, InspectionModel } from "./enums"
import { INSPECTION_KINDS } from "./inspectionKinds"
import { toDefaultInspectionModel } from "./inspectionProviders"

// every inspection estimate is at least this many cents, above what the smallest repositories' runs cost
export const MIN_INSPECTION_ESTIMATE_CENTS = 500

// what an Inspection's reservation holds from its recording stage on, for its podcast episode of up to 30 finding
// chapters and its topic video
export const INSPECTION_RECORDING_RESERVATION_CENTS = 1_500

// the inspection size limit. two slots read a selection this large inside half of every memory and time limit
export const INSPECTION_SIZE_LIMIT_BYTES = 345_000_000

// the tree size that a create refuses and a pin pauses at
export const INSPECTION_TREE_LIMIT_BYTES = 1_000_000_000

// a megabyte as the picker shows it
const BYTES_PER_MEGABYTE = 1_000_000

/**
 * Returns a byte count in megabytes of 1,000,000 bytes to one decimal, as "12.4 MB".
 */
export function toMegabyteText(bytes: number): string {
	return `${(bytes / BYTES_PER_MEGABYTE).toFixed(1)} MB`
}

/**
 * Returns a measured size against the inspection size limit, as "12.4 MB of 345.0 MB".
 */
export function toInspectionSizeText(bytes: number): string {
	return `${toMegabyteText(bytes)} of ${toMegabyteText(INSPECTION_SIZE_LIMIT_BYTES)}`
}

/**
 * Reserves the lower of the kind limit, 1.5 times the quote and any incremental limit, plus finishing funds.
 */
export function toInspectionReservationCents(
	inspectionKind: InspectionKind,
	estimateCents?: number,
	readMode?: "full" | "incremental",
): number {
	// Keep finishing funds outside the quote multiplier. Legacy reservations have no pinned quote.
	const { passCentLimit } = INSPECTION_KINDS[inspectionKind]
	const finderCeilingCents =
		estimateCents === undefined ? passCentLimit : Math.min(passCentLimit, Math.floor((3 * estimateCents) / 2))
	const reservedCents = Math.max(0, finderCeilingCents) + toInspectionKeptCents(inspectionKind)
	// Preserve the tighter incremental limit in both preview and admission.
	return readMode === "incremental" && estimateCents !== undefined
		? Math.min(reservedCents, toInspectionStartCents(inspectionKind, estimateCents) + estimateCents)
		: reservedCents
}

/**
 * Returns what an Inspection's reservation keeps back from its finding pass: the limit its architecture read and its
 * rechecks share, and its recording's cents.
 */
export function toInspectionKeptCents(inspectionKind: InspectionKind): number {
	return INSPECTION_KINDS[inspectionKind].architectureAndRecheckCentLimit + INSPECTION_RECORDING_RESERVATION_CENTS
}

/**
 * Returns the unreserved budget an Inspection needs to start: its estimate, and never less than what its reservation
 * keeps back with the minimum estimate left for its finding pass.
 */
export function toInspectionStartCents(inspectionKind: InspectionKind, estimateCents: number): number {
	return Math.max(estimateCents, toInspectionKeptCents(inspectionKind) + MIN_INSPECTION_ESTIMATE_CENTS)
}

// each model's input price against Claude Fable 5.2's, in short context and past OpenAI's long-context threshold.
// Fable and Astra share the same base rates, Opus costs half as much, and Sol a quarter. Past 272K prompt tokens OpenAI
// doubles Astra's and Sol's input prices, and the Claude models keep theirs
const INSPECTION_MODEL_COST_RATIOS: Record<InspectionModel, { shortContext: number; longContext: number }> = {
	anthropicPremium: { shortContext: 1, longContext: 1 },
	anthropicStandard: { shortContext: 0.5, longContext: 0.5 },
	openaiPremium: { shortContext: 1, longContext: 2 },
	openaiStandard: { shortContext: 0.25, longContext: 0.5 },
}

// OpenAI's long-context threshold in prompt tokens, and the inspectable bytes a session's prompt holds at it, at four
// bytes a token
export const LONG_CONTEXT_PROMPT_TOKENS = 272_000
const LONG_CONTEXT_INSPECTABLE_BYTES = LONG_CONTEXT_PROMPT_TOKENS * 4

// Preserve the existing non-reader allowance, including the independent title route.
const FIXED_REPORT_CENTS = 20

/**
 * Weights each context range by the selected reader’s model prices before rounding money.
 */
export function toPriceWeightedInspectionBytes(inspectableBytes: number, inspectionModel: InspectionModel): number {
	const shortContextBytes = Math.min(Math.max(0, inspectableBytes), LONG_CONTEXT_INSPECTABLE_BYTES)
	const inspectionModelRates = INSPECTION_MODEL_COST_RATIOS[inspectionModel]
	return (
		shortContextBytes * inspectionModelRates.shortContext +
		Math.max(0, inspectableBytes - shortContextBytes) * inspectionModelRates.longContext
	)
}

// a default estimate's kind and inspectable bytes, the model that reads them, and the environment's default model,
// which writes the podcast episode script
type ToDefaultInspectionEstimateCentsOptions = {
	inspectionKind: InspectionKind
	inspectableBytes: number
	inspectionModel: InspectionModel
	defaultInspectionModel: InspectionModel
}

/**
 * Returns the estimate in cents of a Topic with no succeeded Inspection, rounded up to a cent and at least the minimum.
 */
export function toDefaultInspectionEstimateCents({
	inspectionKind,
	inspectableBytes,
	inspectionModel,
	defaultInspectionModel,
}: ToDefaultInspectionEstimateCentsOptions): number {
	// Keep the package minimum and non-reader charges independent of the selected model.
	const { defaultEstimateFixedCents, defaultEstimateCentsPerMegabyte, defaultEstimateScriptCents } =
		INSPECTION_KINDS[inspectionKind]
	const aiModelCostRatios = INSPECTION_MODEL_COST_RATIOS[inspectionModel]

	// the podcast episode script at the price of the kind's default model
	const scriptInspectionModel = toDefaultInspectionModel(inspectionKind, defaultInspectionModel)
	const scriptCents = defaultEstimateScriptCents * INSPECTION_MODEL_COST_RATIOS[scriptInspectionModel].shortContext

	// Tech Stack scales by the chosen model only its allowance above the minimum, less the script
	if (inspectionKind === "upgrades") {
		const allowanceCents = defaultEstimateFixedCents - MIN_INSPECTION_ESTIMATE_CENTS - defaultEstimateScriptCents
		return MIN_INSPECTION_ESTIMATE_CENTS + Math.ceil(allowanceCents * aiModelCostRatios.shortContext + scriptCents)
	}

	// Price the reference reader and the default script independently.
	const priceWeightedBytes = toPriceWeightedInspectionBytes(inspectableBytes, inspectionModel)
	const fixedReaderCents = defaultEstimateFixedCents - defaultEstimateScriptCents - FIXED_REPORT_CENTS
	const fixedCents = FIXED_REPORT_CENTS + fixedReaderCents * aiModelCostRatios.shortContext + scriptCents
	const cents = fixedCents + (defaultEstimateCentsPerMegabyte * priceWeightedBytes) / BYTES_PER_MEGABYTE
	return Math.max(MIN_INSPECTION_ESTIMATE_CENTS, Math.ceil(cents))
}
