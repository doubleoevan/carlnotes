// the inspection setting that reads the environment: how many of an Inspection's long steps one inspection replica runs
// at once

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

export type InspectionFaultRates = Partial<Record<"storage" | "postgres" | "model", number>>

/** Checks the fault setting before any worker polls. */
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
