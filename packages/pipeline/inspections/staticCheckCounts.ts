import { AsyncLocalStorage } from "node:async_hooks"

// keep the first full candidate handoff local to the activity
export const staticCheckCounts = new AsyncLocalStorage<Record<string, number>>()

/**
 * Records the first count of candidates and the time that their checks took.
 */
export function countCandidates(candidateCount: number, staticChecksStartedAtMs: number): void {
	const inspectionReadMetrics = staticCheckCounts.getStore()
	if (inspectionReadMetrics && inspectionReadMetrics.staticCheckCandidates === undefined) {
		inspectionReadMetrics.staticCheckCandidates = candidateCount
		inspectionReadMetrics.staticCheckMs = Math.round(performance.now() - staticChecksStartedAtMs)
	}
}

/**
 * Adds the candidates that a later step found to the recorded count.
 */
export function addCandidates(candidateCount: number): void {
	const inspectionReadMetrics = staticCheckCounts.getStore()
	if (inspectionReadMetrics) {
		inspectionReadMetrics.staticCheckCandidates = (inspectionReadMetrics.staticCheckCandidates ?? 0) + candidateCount
	}
}
