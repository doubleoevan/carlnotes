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
