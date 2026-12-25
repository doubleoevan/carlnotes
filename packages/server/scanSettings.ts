// the scan settings that read the environment: how many Scans one sweep may hand to Temporal, and how late a scheduled
// Scan may start before the sweep reports it

import { toPositiveInteger, toWholeNumber } from "./envSettings"

// how many Scans one sweep may hand to Temporal by default
const DEFAULT_SCAN_DISPATCH_LIMIT = 100

// how many minutes past its slot a waiting scheduled Scan may be before the sweep reports it, by default
const DEFAULT_SCAN_LATE_REPORT_MINUTES = 60

/**
 * Returns how many Scans one sweep may hand to Temporal, from SCAN_DISPATCH_LIMIT. Zero starts no scheduled Scan.
 */
export function scanDispatchLimit(): number {
	return toWholeNumber(Bun.env.SCAN_DISPATCH_LIMIT, DEFAULT_SCAN_DISPATCH_LIMIT)
}

/**
 * Returns how many minutes past its slot a scheduled Topic may wait before the sweep reports the wait, from
 * SCAN_LATE_REPORT_MINUTES. Zero reads as the default.
 */
export function scanLateReportMinutes(): number {
	return toPositiveInteger(Bun.env.SCAN_LATE_REPORT_MINUTES, DEFAULT_SCAN_LATE_REPORT_MINUTES)
}
