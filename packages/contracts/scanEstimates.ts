// a scan Topic's estimate for one Scan: the average of its latest Scan costs, its owner's, or the default

import { toMeanCostCents } from "./plans"

// production's median cost of a succeeded Scan with what it led to, from 395 Scans in the 30 days before 2026-12-10
export const DEFAULT_SCAN_ESTIMATE_CENTS = 138

// how many of the latest succeeded Scans an estimate averages
export const ESTIMATE_AVERAGED_SCAN_COUNT = 10

/**
 * Returns one Scan's estimate in cents: the average of the Topic's latest Scan costs, else of its owner's other
 * Topics' latest Scan costs, else the default.
 */
export function toScanEstimateCents({
	topicScanCostDollars,
	ownerScanCostDollars,
}: {
	topicScanCostDollars: number[]
	ownerScanCostDollars: number[]
}): number {
	// the first list that holds a Scan sets the estimate
	const scanCostDollars = topicScanCostDollars.length > 0 ? topicScanCostDollars : ownerScanCostDollars
	return Math.round(toMeanCostCents(scanCostDollars) ?? DEFAULT_SCAN_ESTIMATE_CENTS)
}
