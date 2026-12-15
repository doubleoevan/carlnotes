import { AsyncLocalStorage } from "node:async_hooks"

// keep the first full candidate handoff local to the activity
export const staticCheckCounts = new AsyncLocalStorage<Record<string, number>>()
export function countCandidates(candidateCount: number, staticChecksStartedAtMs: number): void {
	const inspectionReadMetrics = staticCheckCounts.getStore()
	if (inspectionReadMetrics && inspectionReadMetrics.staticCheckCandidates === undefined) {
		inspectionReadMetrics.staticCheckCandidates = candidateCount
		inspectionReadMetrics.staticCheckMs = Math.round(performance.now() - staticChecksStartedAtMs)
	}
}
