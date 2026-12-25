// Repeat the three suites with the existing reliability rule.
export const workerSuites = ["full/worker-deploys", "incremental/worker-deploys"]
export const reliabilitySuites = [...workerSuites, "full/freight-gateway/quality"]
export const attemptsPerSuite = 3

// Count whole, independent attempts. Never pool labels or let two passes hide a missing third run.
export function passesReliabilityGate(attempts: readonly boolean[]): boolean {
	return attempts.length === attemptsPerSuite && attempts.filter(Boolean).length >= 2
}
