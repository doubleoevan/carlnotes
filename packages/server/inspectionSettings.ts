// the inspection settings that read the environment: the default model, how many of an Inspection's long steps run at
// once on a replica, where the source reader's binary is and the faults that a test run injects

import { DEFAULT_INSPECTION_MODEL, inspectionModels, type ReleasedInspectionModel } from "@carlnotes/contracts/enums"

/**
 * Returns the model that DEFAULT_INSPECTION_MODEL names, or Claude Opus 5.6 if unset. An unknown name throws an error.
 */
export function defaultInspectionModel(
	inspectionModelSetting = Bun.env.DEFAULT_INSPECTION_MODEL,
): ReleasedInspectionModel {
	if (inspectionModelSetting === undefined || inspectionModelSetting === "") {
		return DEFAULT_INSPECTION_MODEL
	}

	// a set value must name an inspection model
	const inspectionModel = inspectionModels.find(
		(candidateInspectionModel) => candidateInspectionModel === inspectionModelSetting,
	)
	if (!inspectionModel) {
		throw new Error(`DEFAULT_INSPECTION_MODEL must be one of ${inspectionModels.join(", ")}`)
	}
	return inspectionModel
}

/** Enable routing only after every main worker polls the enrichment queue. */
export function isInspectionEnrichmentQueueEnabled(): boolean {
	return Bun.env.INSPECTION_ENRICHMENT_QUEUE_ENABLED === "true"
}

/** Record dedicated preview routing only after inspection workers poll the queue. */
export function isLargeInspectionPreviewQueueEnabled(): boolean {
	return Bun.env.INSPECTION_LARGE_PREVIEW_QUEUE_ENABLED === "true"
}

// two finding passes at once on a replica by default. a pass holds its slot for up to eight hours
const DEFAULT_INSPECTION_CONCURRENCY = 2

/**
 * Returns how many of an Inspection's long steps run at once on an inspection replica, from INSPECTION_CONCURRENCY, 2
 * if unset. Anything but a whole number above zero throws an error.
 */
export function inspectionConcurrency(value = Bun.env.INSPECTION_CONCURRENCY): number {
	if (value === undefined || value === "") {
		return DEFAULT_INSPECTION_CONCURRENCY
	}

	// a set value must be a whole number above zero
	const concurrency = Number(value)
	if (!Number.isSafeInteger(concurrency) || concurrency < 1) {
		throw new Error(`INSPECTION_CONCURRENCY must be a whole number above zero, not "${value}"`)
	}
	return concurrency
}

/**
 * Returns the path in SOURCE_READER_PATH of another source reader binary, or undefined to run the built binary.
 */
export function sourceReaderPath(value = Bun.env.SOURCE_READER_PATH): string | undefined {
	return value || undefined
}

export type InspectionFaultRates = Partial<Record<"storage" | "postgres" | "model", number>>

/**
 * Returns the INSPECTION_FAULT_RATES fault rates. Throws an error for an invalid rate or outside development and test.
 */
export function inspectionFaultRates(environment: Record<string, string | undefined> = Bun.env): InspectionFaultRates {
	// keep fault injection off unless explicitly configured locally
	const value = environment.INSPECTION_FAULT_RATES
	if (value === undefined) {
		return {}
	}

	// reject every configured value in production, including zero
	const deployment = environment.DOPPLER_ENVIRONMENT ?? environment.NODE_ENV
	if (environment.NODE_ENV === "production" || !["dev", "development", "test"].includes(deployment ?? "")) {
		throw new Error("Inspection fault injection requires development or test")
	}

	// validate each probability before accepting the setting
	const rates: unknown = JSON.parse(value)
	if (!rates || typeof rates !== "object" || Array.isArray(rates)) {
		throw new Error("Invalid Inspection fault rates")
	}
	// validate each boundary against the allowed range.
	for (const [name, rate] of Object.entries(rates)) {
		if (!["storage", "postgres", "model"].includes(name) || typeof rate !== "number" || !(rate >= 0 && rate <= 1)) {
			throw new Error("Invalid Inspection fault rate")
		}
	}
	return rates
}

// Publish these lists only with current, reviewed new-flow receipts.
function qualifiedAnalyzers(): readonly ReleasedInspectionModel[] {
	return ["anthropicStandard"]
}
function qualifiedReaders(): readonly ReleasedInspectionModel[] {
	return ["anthropicStandard"]
}

/** Set script pricing from the configured default, bypassing ordinary overrides for Security. */
export function inspectionScriptModel(
	kind: import("@carlnotes/contracts/enums").InspectionKind,
): ReleasedInspectionModel {
	return kind === "security" ? "anthropicStandard" : defaultInspectionModel()
}

// Restrict file reuse to a verified pair. Customer deployments qualify independently of a platform alias.
export function canShareInspectionReads(
	model: import("@carlnotes/contracts/enums").InspectionModel,
	payer: "platform" | "customer",
) {
	return (
		payer === "platform" &&
		qualifiedReaders().some((reader) => reader === model) &&
		qualifiedAnalyzers().some((analyzer) => analyzer === model)
	)
}
