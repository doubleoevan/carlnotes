// an Inspection's estimates and limits: the minimum estimate, the recording's reservation, the inspection size limit,
// what an Inspection reserves and needs to start, the default estimate of a Topic with no succeeded Inspection, and the
// estimate from comparable complete reads

import type { InspectionKind, InspectionModel } from "./enums"
import { INSPECTION_KINDS } from "./inspectionKinds"
import { toDefaultInspectionModel } from "./inspectionProviders"
import type { SucceededInspectionCost } from "./inspectionRepositories"

// every inspection estimate is at least this many cents, above what the smallest repositories' runs cost
const MIN_INSPECTION_ESTIMATE_CENTS = 500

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
 * Returns the capped finding pass allowance plus the funds reserved for finishing the Inspection.
 */
export function toInspectionReservationCents(
	inspectionKind: InspectionKind,
	estimateCents?: number,
	_readMode?: "full" | "incremental",
): number {
	const { passCentLimit } = INSPECTION_KINDS[inspectionKind]
	const guard = estimateCents === undefined ? passCentLimit : Math.min(passCentLimit, Math.max(0, estimateCents) * 2)
	return guard + toInspectionKeptCents(inspectionKind)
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

	// Price the bounded ranking and reporting work within the same minimum as other kinds.
	if (inspectionKind === "upgrades") {
		return Math.max(
			MIN_INSPECTION_ESTIMATE_CENTS,
			Math.ceil(defaultEstimateFixedCents - defaultEstimateScriptCents + scriptCents),
		)
	}

	// Price the reference reader and the default script independently.
	const priceWeightedBytes = toPriceWeightedInspectionBytes(inspectableBytes, inspectionModel)
	const fixedReaderCents = defaultEstimateFixedCents - defaultEstimateScriptCents - FIXED_REPORT_CENTS
	const fixedCents = FIXED_REPORT_CENTS + fixedReaderCents * aiModelCostRatios.shortContext + scriptCents
	const cents = fixedCents + (defaultEstimateCentsPerMegabyte * priceWeightedBytes) / BYTES_PER_MEGABYTE
	return Math.max(MIN_INSPECTION_ESTIMATE_CENTS, Math.ceil(cents))
}

/**
 * Prices each subject by weighted bytes and adds finishing costs. Tech Stack uses up to three complete totals.
 */
export function toInspectionEstimateCents({
	inspectionKind,
	inspectionModel,
	defaultInspectionModel,
	succeededInspectionCosts,
	inspectableBytes,
	scopeBytes,
}: {
	scopeBytes?: Record<string, number>
	inspectionKind: InspectionKind
	inspectionModel?: InspectionModel
	defaultInspectionModel: InspectionModel
	succeededInspectionCosts: SucceededInspectionCost[]
	inspectableBytes: number
}): number {
	// the selected model's default estimate
	const selectedInspectionModel = inspectionModel ?? toDefaultInspectionModel(inspectionKind, defaultInspectionModel)
	const defaultEstimateCents = toDefaultInspectionEstimateCents({
		inspectionKind,
		inspectableBytes,
		inspectionModel: selectedInspectionModel,
		defaultInspectionModel,
	})
	// a Tech Stack Inspection: the mean of the last three succeeded totals
	if (inspectionKind === "upgrades") {
		const succeededCostsCents = succeededInspectionCosts
			.slice(0, 3)
			.map((succeededInspectionCost) => succeededInspectionCost.totalCostDollars * 100)
		return succeededCostsCents.length
			? Math.max(MIN_INSPECTION_ESTIMATE_CENTS, Math.ceil(mean(succeededCostsCents)))
			: defaultEstimateCents
	}
	// the planned subjects at their expected sizes, and the fixed part of the estimate
	const projectedSubjectBytes = toProjectedSubjectBytes(inspectionKind, inspectableBytes)
	const selectedSubjectBytes = scopeBytes ?? projectedSubjectBytes
	const fixedEstimateCents = toDefaultInspectionEstimateCents({
		inspectionKind,
		inspectableBytes: 0,
		inspectionModel: selectedInspectionModel,
		defaultInspectionModel,
	})
	const priceSubjectBytes = (subjectBytes: number): number =>
		toPriceWeightedInspectionBytes(subjectBytes, selectedInspectionModel)
	// the projected weighted bytes, and the succeeded reads to compare with
	const projectedWeightedBytes = Object.values(projectedSubjectBytes).reduce(
		(weightedByteCount, subjectBytes) => weightedByteCount + priceSubjectBytes(subjectBytes),
		0,
	)
	const comparableInspectionCosts = succeededInspectionCosts
		.filter(
			(succeededInspectionCost) =>
				succeededInspectionCost.finderDollars !== undefined &&
				succeededInspectionCost.subjectBytes &&
				Object.values(succeededInspectionCost.subjectBytes).some((subjectBytes) => subjectBytes > 0) &&
				succeededInspectionCost.finderDollars > 0 &&
				succeededInspectionCost.totalCostDollars >= succeededInspectionCost.finderDollars,
		)
		.slice(0, 3)
	// with no comparable read, the default estimate, or the fixed part alone for an empty selection
	if (!comparableInspectionCosts.length) {
		return Object.values(selectedSubjectBytes).some((bytes) => bytes > 0) ? defaultEstimateCents : fixedEstimateCents
	}
	const finishingCostsCents = comparableInspectionCosts.map(
		(succeededInspectionCost) =>
			(succeededInspectionCost.totalCostDollars - (succeededInspectionCost.finderDollars ?? 0)) * 100,
	)
	// one rate for each shared subject, or the complete total of a known legacy roster
	let estimatedCents = mean(finishingCostsCents)
	for (const [inspectionSubject, subjectBytes] of Object.entries(selectedSubjectBytes)) {
		if (!subjectBytes) {
			continue
		}
		// a unit cost from each comparable read
		const centsPerWeightedByte = comparableInspectionCosts.flatMap((succeededInspectionCost) => {
			const previousSubjectBytes = succeededInspectionCost.subjectBytes?.[inspectionSubject] ?? 0
			if (!previousSubjectBytes) {
				return []
			}
			// a measured zero-dollar subject stays free
			const subjectDollars = succeededInspectionCost.subjectDollars?.[inspectionSubject]
			if (subjectDollars !== undefined && subjectDollars >= 0) {
				return [(100 * subjectDollars) / priceSubjectBytes(previousSubjectBytes)]
			}

			// a legacy total spread over its original subjects
			const previousWeightedBytes = Object.values(succeededInspectionCost.subjectBytes ?? {}).reduce(
				(weightedByteCount, priorSubjectBytes) => weightedByteCount + priceSubjectBytes(priorSubjectBytes),
				0,
			)
			return previousWeightedBytes ? [(100 * (succeededInspectionCost.finderDollars ?? 0)) / previousWeightedBytes] : []
		})
		// the fitted rate for a subject absent from history
		const defaultRate = projectedWeightedBytes
			? (defaultEstimateCents - fixedEstimateCents) / projectedWeightedBytes
			: 0
		const subjectRate = centsPerWeightedByte.length ? mean(centsPerWeightedByte) : defaultRate
		estimatedCents += priceSubjectBytes(subjectBytes) * subjectRate
	}
	// round once after combining all subjects
	return Math.max(MIN_INSPECTION_ESTIMATE_CENTS, Math.ceil(Number(estimatedCents.toFixed(6))))
}

// preserve a documented mix for each kind if only the repository tree is available
function toProjectedSubjectBytes(inspectionKind: InspectionKind, inspectableBytes: number): Record<string, number> {
	const subjectFractions: Record<string, number> = {
		databaseQueries: 0.599,
		frontendRenderingAndBundle: 0.099,
		concurrencyAndJobs: 0.347,
		aiCalls: 0.122,
		capacityAndDeploys: 0.087,
		agentReadiness: 0.732,
		accessControl: 0.932,
		inputHandling: 0.932,
		cryptography: 0.538,
		configuration: 0.9,
		secrets: 0.925,
		injection: 0.888,
	}
	return Object.fromEntries(
		INSPECTION_KINDS[inspectionKind].subjects.map((subjectName) => [
			subjectName,
			Math.ceil(inspectableBytes * (subjectFractions[subjectName] ?? 1)),
		]),
	)
}

function mean(numbers: number[]): number {
	return numbers.reduce((runningTotal, sampleValue) => runningTotal + sampleValue, 0) / numbers.length
}
