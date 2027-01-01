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

// Use the historical allowance only for a read without a confirmed price.
const UNQUOTED_FINDING_BUDGET_CENTS = 50_000

/**
 * Reserve twice the confirmed price for finding issues and protect finishing work separately.
 */
export function toInspectionReservationCents(
	inspectionKind: InspectionKind,
	estimateCents?: number,
	_readMode?: "full" | "incremental",
): number {
	return toFindingLimitCents(estimateCents) + toInspectionKeptCents(inspectionKind)
}

/** Leave earlier unquoted runs their original fallback. */
export function toFindingLimitCents(estimateCents?: number | null): number {
	return estimateCents == null ? UNQUOTED_FINDING_BUDGET_CENTS : Math.max(0, estimateCents) * 2
}

/**
 * Returns what an Inspection's reservation keeps back from its finding pass: the least that its architecture read and
 * its checks may spend, and its recording's cents.
 */
export function toInspectionKeptCents(inspectionKind: InspectionKind): number {
	return INSPECTION_KINDS[inspectionKind].architectureAndCheckMinimumCents + INSPECTION_RECORDING_RESERVATION_CENTS
}

/**
 * Returns the unreserved budget an Inspection needs to start: its estimate, and never less than what its reservation
 * keeps back with the minimum estimate left for its finding pass.
 */
export function toInspectionStartCents(inspectionKind: InspectionKind, estimateCents: number): number {
	return Math.max(estimateCents, toInspectionKeptCents(inspectionKind) + MIN_INSPECTION_ESTIMATE_CENTS)
}

// use the largest prompt that still gets the lower price
export const OPENAI_SHORT_PROMPT_TOKEN_LIMIT = 272_000
export const GROK_SHORT_PROMPT_TOKEN_LIMIT = 199_999

// Weight each reader by recorded input, cache reads, cache writes and output. Price the script separately.
type InspectionModelCostRatios = {
	ordinaryRead: number
	largeRead: number
	script: number
	longContext?: { shortPromptTokenLimit: number; costRatio: number }
}
const grokCostRatios = {
	ordinaryRead: 0.251,
	largeRead: 0.602,
	script: 0.25,
	longContext: { shortPromptTokenLimit: GROK_SHORT_PROMPT_TOKEN_LIMIT, costRatio: 1.204 },
}
const INSPECTION_MODEL_COST_RATIOS: Record<InspectionModel, InspectionModelCostRatios> = {
	anthropicPremium: { ordinaryRead: 1, largeRead: 1, script: 1 },
	anthropicStandard: { ordinaryRead: 0.516, largeRead: 0.59, script: 0.5 },
	openaiPremium: {
		ordinaryRead: 1.032,
		largeRead: 1.179,
		script: 1,
		longContext: { shortPromptTokenLimit: OPENAI_SHORT_PROMPT_TOKEN_LIMIT, costRatio: 2.252 },
	},
	openaiStandard: {
		ordinaryRead: 0.258,
		largeRead: 0.295,
		script: 0.25,
		longContext: { shortPromptTokenLimit: OPENAI_SHORT_PROMPT_TOKEN_LIMIT, costRatio: 0.563 },
	},
	// Reserve at the Opus rate until the isolated proxy reports a Sonnet price.
	sonnet5_6: { ordinaryRead: 0.516, largeRead: 0.59, script: 0.5 },
	haiku5_5: { ordinaryRead: 0.0129, largeRead: 0.01475, script: 0.0125 },
	gemini4Carbon: { ordinaryRead: 0.516, largeRead: 0.59, script: 0.5 },
	grok4_7: grokCostRatios,
	grok4_6: grokCostRatios,
	glm5_3: { ordinaryRead: 0.164, largeRead: 0.342, script: 0.175 },
}

/**
 * Returns the relative script charge for a platform writer.
 */
export function inspectionScriptCostRatio(inspectionModel: InspectionModel): number {
	return INSPECTION_MODEL_COST_RATIOS[inspectionModel].script
}

// Preserve the existing non-reader allowance, including the independent title route.
const FIXED_REPORT_CENTS = 20

/**
 * Returns the subject size adjusted for the selected model's price and prompt length.
 */
export function toPriceWeightedInspectionBytes({
	inspectableBytes,
	inspectionModel,
	measuredPromptTokens,
}: {
	inspectableBytes: number
	inspectionModel: InspectionModel
	measuredPromptTokens?: number
}): number {
	const subjectBytes = Math.max(0, inspectableBytes)
	const { ordinaryRead, largeRead, longContext } = INSPECTION_MODEL_COST_RATIOS[inspectionModel]
	// give the recorded large read more weight as the subject grows
	const largeReadShare = Math.min(1, subjectBytes / 3_261_762)
	const readCostRatio = ordinaryRead + (largeRead - ordinaryRead) * largeReadShare
	// Estimate one subject's largest prompt from the observed 165,889 tokens in 3.26 MB.
	const largestPromptTokens = measuredPromptTokens ?? Math.ceil((subjectBytes * 165_889) / 3_261_762)
	return (
		subjectBytes *
		(longContext && largestPromptTokens > longContext.shortPromptTokenLimit ? longContext.costRatio : readCostRatio)
	)
}

// a default estimate's kind and inspectable bytes, the model that reads them, and the environment's default model,
// which writes the podcast episode script
type ToDefaultInspectionEstimateCentsOptions = {
	scopeBytes?: Record<string, number>
	inspectionKind: InspectionKind
	inspectableBytes: number
	inspectionModel: InspectionModel
	defaultInspectionModel: InspectionModel
}

/**
 * Returns the estimate in cents of a Topic with no succeeded Inspection, rounded up to a cent and at least the minimum.
 */
export function toDefaultInspectionEstimateCents({
	scopeBytes,
	inspectionKind,
	inspectableBytes,
	inspectionModel,
	defaultInspectionModel,
}: ToDefaultInspectionEstimateCentsOptions): number {
	// Keep the package minimum and non-reader charges independent of the selected model.
	const { defaultEstimateFixedCents, defaultEstimateCentsPerMegabyte, defaultEstimateScriptCents } =
		INSPECTION_KINDS[inspectionKind]
	const inspectionModelCostRatios = INSPECTION_MODEL_COST_RATIOS[inspectionModel]

	// the podcast episode script at the price of the kind's default model
	const scriptInspectionModel = toDefaultInspectionModel(inspectionKind, defaultInspectionModel)
	const scriptCostCents = defaultEstimateScriptCents * inspectionScriptCostRatio(scriptInspectionModel)

	// Price the bounded ranking and reporting work within the same minimum as other kinds.
	if (inspectionKind === "upgrades") {
		return Math.max(
			MIN_INSPECTION_ESTIMATE_CENTS,
			Math.ceil(defaultEstimateFixedCents - defaultEstimateScriptCents + scriptCostCents),
		)
	}

	// Price the reference reader and the default script independently.
	const subjectByteCounts = Object.values(scopeBytes ?? toProjectedSubjectBytes(inspectionKind, inspectableBytes))
	const totalSubjectBytes = subjectByteCounts.reduce((runningBytes, subjectBytes) => runningBytes + subjectBytes, 0)
	const weightedSubjectBytes = subjectByteCounts.reduce(
		(weightedBytes, subjectBytes) =>
			weightedBytes + toPriceWeightedInspectionBytes({ inspectableBytes: subjectBytes, inspectionModel }),
		0,
	)
	const weightedInspectionBytes = totalSubjectBytes ? (inspectableBytes * weightedSubjectBytes) / totalSubjectBytes : 0
	// Add the charges outside the variable subject work.
	const fixedReaderCents = defaultEstimateFixedCents - defaultEstimateScriptCents - FIXED_REPORT_CENTS
	const fixedEstimateCents =
		FIXED_REPORT_CENTS + fixedReaderCents * inspectionModelCostRatios.ordinaryRead + scriptCostCents
	const estimateCents =
		fixedEstimateCents + (defaultEstimateCentsPerMegabyte * weightedInspectionBytes) / BYTES_PER_MEGABYTE
	return Math.max(MIN_INSPECTION_ESTIMATE_CENTS, Math.ceil(estimateCents))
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
		scopeBytes,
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
	const toWeightedSubjectBytes = (subjectBytes: number): number =>
		toPriceWeightedInspectionBytes({ inspectableBytes: subjectBytes, inspectionModel: selectedInspectionModel })
	// the projected weighted bytes, and the succeeded reads to compare with
	const projectedWeightedBytes = Object.values(projectedSubjectBytes).reduce(
		(weightedByteCount, subjectBytes) => weightedByteCount + toWeightedSubjectBytes(subjectBytes),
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
		return Object.values(selectedSubjectBytes).some((subjectBytes) => subjectBytes > 0)
			? defaultEstimateCents
			: fixedEstimateCents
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
				return [(100 * subjectDollars) / toWeightedSubjectBytes(previousSubjectBytes)]
			}

			// a legacy total spread over its original subjects
			const previousWeightedBytes = Object.values(succeededInspectionCost.subjectBytes ?? {}).reduce(
				(weightedByteCount, priorSubjectBytes) => weightedByteCount + toWeightedSubjectBytes(priorSubjectBytes),
				0,
			)
			return previousWeightedBytes ? [(100 * (succeededInspectionCost.finderDollars ?? 0)) / previousWeightedBytes] : []
		})
		// the fitted rate for a subject absent from history
		const defaultCentsPerByte = projectedWeightedBytes
			? (defaultEstimateCents - fixedEstimateCents) / projectedWeightedBytes
			: 0
		const subjectCentsPerByte = centsPerWeightedByte.length ? mean(centsPerWeightedByte) : defaultCentsPerByte
		estimatedCents += toWeightedSubjectBytes(subjectBytes) * subjectCentsPerByte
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

export const MICROS_PER_CENT = 10_000

type FileReadSample = {
	missingBytes?: number
	writtenLeads?: number
	discoveryMicros?: number
	analysisMicros?: number
	resolvedLeads?: number
}
export type FileEstimateInput = {
	defaultInspectionModel?: InspectionModel
	inspectionKind: InspectionKind
	inspectionModel: InspectionModel
	analyzer: InspectionModel
	missingBytes: number
	missingFiles?: number
	knownLeads?: number
	actualLeads?: number
	// the sessions that the due leads need beyond the usual share, which the price of a lead includes
	extraLeadSessions?: number
	readCents?: number
	samples?: FileReadSample[]
	measuredPromptTokens?: number
}

// Use the pinned 40-file Opus measurement until the same Topic has complete receipts.
// The 19 judgments include tool sessions and guidance. The common reader processed 182,812 bytes.
const performanceSample = { files: 40, bytes: 182812, leads: 19, discoveryCents: 129.376054, judgmentCents: 267.58592 }

// The planning price of a lead on the premium Claude model: its judgment, and the second check of the share that
// becomes a finding. The shares come from 1,110 leads in public repositories.
const LEAD_JUDGMENT_CENTS = 8
const FINDING_CHECK_CENTS = 12
const CONFIRMED_LEAD_SHARES: Record<InspectionKind, number> = {
	performance: 0.25,
	quality: 0.4,
	security: 0.14,
	upgrades: 0,
}

// The planning price on the same model of a session in which the judge of a lead reads and searches with its tools. It
// comes from 155 sessions in public repositories.
const LEAD_SESSION_CENTS = 100

// The planning price on the same model of rechecking a stored finding before its second check.
const FINDING_RECHECK_CENTS = 6

/**
 * Returns the price in cents of the checks that an earlier Inspection left undone, a recheck and a second check for each
 * finding, on the model that makes them.
 */
export function toUncheckedFindingsCents(uncheckedFindingCount: number, checkModel: InspectionModel): number {
	const findingCents = (FINDING_RECHECK_CENTS + FINDING_CHECK_CENTS) * inspectionScriptCostRatio(checkModel)
	return Math.ceil(uncheckedFindingCount * findingCents)
}

// Project the number of judgments by file count when the caller knows it.
function projectedPerformanceLeads(missingBytes: number, missingFiles?: number): number {
	const { files, bytes, leads } = performanceSample
	const scale = missingFiles === undefined ? missingBytes / bytes : missingFiles / files
	return leads * scale
}

/** Price discovery once and each distinct due judgment once. Apply the floor only after comparing costs. */
export function fileReadEstimate(input: FileEstimateInput) {
	const { inspectionKind, inspectionModel, analyzer, actualLeads, knownLeads = 0, measuredPromptTokens } = input
	const { extraLeadSessions = 0 } = input
	const missingBytes = Math.max(0, input.missingBytes)
	const samples = (input.samples ?? []).slice(0, 3)
	const sampled =
		inspectionKind === "performance" && inspectionModel === "anthropicStandard" && analyzer === "anthropicStandard"
	// Derive weighted unit costs only from positive denominators for the same routes.
	const readSamples = samples.filter((sample) => sample.missingBytes && sample.discoveryMicros)
	const analysisSamples = samples.filter((sample) => sample.resolvedLeads && sample.analysisMicros)
	const bytes = readSamples.reduce((sum, item) => sum + (item.missingBytes ?? 0), 0)
	const judgments = analysisSamples.reduce((sum, item) => sum + (item.resolvedLeads ?? 0), 0)
	// Use planning priors until comparable complete measurements replace them.
	const readRate = bytes
		? readSamples.reduce((sum, item) => sum + (item.discoveryMicros ?? 0), 0) / bytes / MICROS_PER_CENT
		: 0
	// Price a lead by what the Topic's own leads cost, which includes the second checks of their findings.
	const leadCents = judgments
		? analysisSamples.reduce((sum, item) => sum + (item.analysisMicros ?? 0), 0) / judgments / MICROS_PER_CENT
		: sampled
			? performanceSample.judgmentCents / performanceSample.leads
			: (LEAD_JUDGMENT_CENTS + CONFIRMED_LEAD_SHARES[inspectionKind] * FINDING_CHECK_CENTS) *
				inspectionScriptCostRatio(analyzer)
	// Count only leads observed on files that needed a new read.
	const density = bytes
		? (readSamples.reduce((sum, item) => sum + (item.writtenLeads ?? 0), 0) / bytes) * BYTES_PER_MEGABYTE
		: { performance: 385, quality: 270, security: 200, upgrades: 5 }[inspectionKind]
	// Prefer the Topic's own measurements when they are available.
	const missingLeads =
		!bytes && sampled
			? projectedPerformanceLeads(missingBytes, input.missingFiles)
			: (density * missingBytes) / BYTES_PER_MEGABYTE
	const forecast = actualLeads ?? knownLeads + missingLeads
	// Preserve the script, report and fixed package work once across all subjects.
	const { defaultEstimateFixedCents, defaultEstimateScriptCents } = INSPECTION_KINDS[inspectionKind]
	const fixed =
		defaultEstimateFixedCents -
		defaultEstimateScriptCents +
		defaultEstimateScriptCents *
			inspectionScriptCostRatio(
				toDefaultInspectionModel(inspectionKind, input.defaultInspectionModel ?? "anthropicStandard"),
			)
	const weighted = toPriceWeightedInspectionBytes({
		inspectionModel,
		inspectableBytes: missingBytes,
		measuredPromptTokens: measuredPromptTokens ?? 20000,
	})
	const priorRead = sampled
		? (missingBytes * performanceSample.discoveryCents) / performanceSample.bytes
		: (weighted * 1600) / BYTES_PER_MEGABYTE
	const read = input.readCents ?? (bytes ? missingBytes * readRate : priorRead)
	// Add the sessions that the price of a lead doesn't include.
	const extraSessionCents = extraLeadSessions * LEAD_SESSION_CENTS * inspectionScriptCostRatio(analyzer)
	const calculatedCents = Math.ceil(fixed + read + forecast * leadCents + extraSessionCents)
	return { calculatedCents, estimateCents: Math.max(MIN_INSPECTION_ESTIMATE_CENTS, calculatedCents) }
}

// Calibrate a display interval without changing the amount reserved, confirmed or charged.
export function inspectionEstimateRange(
	inspectionKind: InspectionKind,
	estimateCents: number,
	history: SucceededInspectionCost[] = [],
) {
	const ratios = history.flatMap((row) =>
		row.estimatedCents && row.actualCents && row.actualCents > 0 ? [row.actualCents / row.estimatedCents] : [],
	)
	if (ratios.length >= 3) {
		return {
			estimateLowCents: Math.round(estimateCents * Math.min(...ratios)),
			estimateHighCents: Math.round(estimateCents * Math.max(...ratios)),
		}
	}
	// Only Performance has comparable resampled estimates in the original read receipts.
	if (inspectionKind !== "performance") {
		return {}
	}
	const fixed = INSPECTION_KINDS.performance.defaultEstimateFixedCents
	const weight = Math.max(0, estimateCents - fixed) / (36111 - fixed)
	return {
		estimateLowCents: Math.round(estimateCents - (36111 - 26583) * weight),
		estimateHighCents: Math.round(estimateCents + (46650 - 36111) * weight),
	}
}

/** Price a measured selection before the worker checks for reusable notes and Skill reviews. */
export function inspectionSelectionPrice({
	inspectionKind,
	inspectionModel,
	defaultInspectionModel,
	inspectableBytes,
	inspectableFileCount,
	canUseSharedReads,
	succeededInspectionCosts = [],
}: {
	inspectionKind: InspectionKind
	inspectionModel: InspectionModel
	defaultInspectionModel: InspectionModel
	inspectableBytes: number
	inspectableFileCount?: number
	canUseSharedReads?: boolean
	succeededInspectionCosts?: SucceededInspectionCost[]
}): { estimateCents: number; estimateLowCents?: number; estimateHighCents?: number } {
	// Use the same reader and analyzer as the finding pass.
	const estimateCents =
		inspectionModel === "anthropicStandard" && canUseSharedReads
			? fileReadEstimate({
					inspectionKind,
					inspectionModel,
					analyzer: inspectionModel,
					defaultInspectionModel,
					missingBytes: inspectableBytes,
					missingFiles: inspectableFileCount,
				}).estimateCents
			: toInspectionEstimateCents({
					inspectionKind,
					inspectionModel,
					defaultInspectionModel,
					inspectableBytes,
					succeededInspectionCosts,
				})
	return { estimateCents, ...inspectionEstimateRange(inspectionKind, estimateCents, succeededInspectionCosts) }
}
