// what an eval's Inspection model calls ran on: the models that served them, and the calls to an alias that the bound
// model does not run

import type { InspectionKind, InspectionModel } from "@carlnotes/contracts/enums"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { toInspectionModelAliases } from "@carlnotes/models/inspectionModelAliases"

/**
 * Returns the models that served the attempts, each by its returned model id or else its alias, and how many attempts
 * called an alias that the kind's bound model does not run.
 */
export function toInspectionModelCallReport({
	attempts,
	inspectionKind,
	inspectionModel,
}: {
	attempts: InspectionModelAttempt[]
	inspectionKind: InspectionKind
	inspectionModel?: InspectionModel
}): { modelIds: string[]; otherModelCallCount: number } {
	const boundAliases = Object.values(toInspectionModelAliases(inspectionKind, inspectionModel))
	return {
		modelIds: [...new Set(attempts.map((attempt) => attempt.modelId ?? attempt.alias))],
		otherModelCallCount: attempts.filter((attempt) => !boundAliases.includes(attempt.alias)).length,
	}
}
