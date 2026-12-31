export type PairedDifference = { mean: number; low: number; high: number }
type ScoringComparison = {
	deliveredF2: PairedDifference
	precision: PairedDifference
	guardrails: PairedDifference[]
	extraDollarsPerThirty: number
	isConfirmation: boolean
}

const TIE_MARGIN = 0.02
const ROUNDING_ERROR = 1e-12

/** Compare single minus pair on untouched Topics after the safety and completion checks. */
export function chooseScoringPolicy(comparison: ScoringComparison): "single" | "pair" | "confirm" {
	// use the means at the inclusive boundary and the interval only for demonstrated losses
	const deciding = [comparison.deliveredF2, comparison.precision]
	if (
		!Number.isFinite(comparison.extraDollarsPerThirty) ||
		[...deciding, ...comparison.guardrails].some(invalidInterval)
	) {
		throw Error("Incomplete paired comparison")
	}
	// Keep a demonstrated loss outside the tie rule.
	if (comparison.guardrails.some((change) => change.mean < -TIE_MARGIN - ROUNDING_ERROR || change.high < 0)) {
		return "pair"
	}

	// permit more than the tie allowance for a clear improvement
	const losses = deciding.filter((change) => change.mean < -TIE_MARGIN - ROUNDING_ERROR)
	if (losses.length === 0) {
		const clearGain = deciding.some((change) => change.mean > TIE_MARGIN + ROUNDING_ERROR && change.low > 0)
		return clearGain || comparison.extraDollarsPerThirty <= 0.15 + ROUNDING_ERROR ? "single" : "pair"
	}

	// inspect an uncertain lead once on a fresh sample
	return comparison.isConfirmation || losses.some((change) => change.high < 0) ? "pair" : "confirm"
}

function invalidInterval(change: PairedDifference): boolean {
	return ![change.mean, change.low, change.high].every(Number.isFinite) || change.low > change.high
}

type ExposureCounts = {
	missedUnsafe: ReadonlySet<string>
	unsupportedClaims: number
	falseFlags: number
	duplicateLeaks: number
}

/** Check the identity and number of safety misses as well as published claims. */
export function needsScoringRepair(baseline: ExposureCounts, candidate: ExposureCounts): boolean {
	const missedNewPage = [...candidate.missedUnsafe].some((page) => !baseline.missedUnsafe.has(page))
	// Check total failures independently of page identity.
	return (
		candidate.missedUnsafe.size > baseline.missedUnsafe.size ||
		missedNewPage ||
		candidate.unsupportedClaims > baseline.unsupportedClaims ||
		candidate.falseFlags > baseline.falseFlags ||
		candidate.duplicateLeaks > baseline.duplicateLeaks
	)
}

type WorkloadMeasurement = {
	passedAllGates: boolean
	originalPassRate: number
	repeats: number
	criticalFailures: ReadonlySet<string>
	averageQuality: number
	meanDollars: number
	meanDurationMs: number
}

/** Require comparable complete repeats and an observed benefit before switching writers. */
export function qualifiesWorkload(baseline: WorkloadMeasurement, candidate: WorkloadMeasurement): boolean {
	// keep the original cases and the added controls independent
	if (
		!candidate.passedAllGates ||
		candidate.repeats !== 3 ||
		baseline.repeats !== 3 ||
		candidate.originalPassRate < baseline.originalPassRate
	) {
		return false
	}
	// Block a new critical failure even if another one disappears.
	if ([...candidate.criticalFailures].some((key) => !baseline.criticalFailures.has(key))) {
		return false
	}
	// require valid paired costs and times even when the quality mean improves
	for (const run of [candidate, baseline]) {
		const measurements = [run.originalPassRate, run.averageQuality, run.meanDollars, run.meanDurationMs]
		if (measurements.some((value) => !Number.isFinite(value) || value < 0)) {
			return false
		}
	}
	// Require a measured benefit on at least one dimension.
	return (
		candidate.averageQuality > baseline.averageQuality ||
		candidate.meanDollars < baseline.meanDollars ||
		candidate.meanDurationMs < baseline.meanDurationMs
	)
}
