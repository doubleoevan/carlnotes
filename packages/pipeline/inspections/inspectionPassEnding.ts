import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import { inspectionAttempt, isTransientDependency } from "@carlnotes/server/inspectionRetry"
import type { InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
import type { InspectionFinderOptions } from "./inspectionFinderOptions"

/** Returns control to the workflow so the worker releases its activity slot. */
export class InspectionOutage extends Error {}

export function shouldRetryFindingTurn(
	findingPass: InspectionFindingPassCheckpoint,
	inspectionSubjectCount: number,
	isCombinedSubjectRead: boolean,
): boolean {
	return (
		isCombinedSubjectRead ||
		Boolean(
			findingPass.outageFailures &&
				(findingPass.subjectIndex === undefined || findingPass.subjectIndex + 1 >= inspectionSubjectCount),
		)
	)
}

// How a failed model turn leaves the pass: its bill is unknown, the provider refuses every request, the provider may
// answer the next one, or something other than the provider failed.
export type TurnFailureKind = "unconfirmed" | "refused" | "transient" | "other"

/**
 * Names the kind of a failed model turn.
 */
export function toTurnFailureKind(error: unknown): TurnFailureKind {
	// Wait for settlement before allowing another provider request.
	const errorCause = (error as Error)?.cause
	const failureMessage = String(error) + String(errorCause)
	if (/outcome unconfirmed|receipt write unconfirmed/i.test(failureMessage)) {
		return "unconfirmed"
	}
	// Recognize a refusal that sent or cost nothing.
	if (
		(error as { freeRejection?: boolean })?.freeRejection ||
		/provider (paused|unavailable)|payer unavailable|limit reached|route rejected/i.test(failureMessage)
	) {
		return "refused"
	}
	// Retry only a provider failure with a known outcome.
	return isTransientDependency(error, "model") || isTransientDependency(errorCause, "model") ? "transient" : "other"
}

export async function handleTurnFailure(
	error: unknown,
	findingPass: InspectionFindingPassCheckpoint,
	inspectionSubjects: readonly string[],
	saveFindingPass: InspectionFinderOptions["savePass"],
): Promise<InspectionFindingPassCheckpoint> {
	// Refuse a second dispatch for uncertain usage or a denied payer.
	if (!inspectionAttempt.getStore()?.durable) {
		throw error
	}
	const failureKind = toTurnFailureKind(error)
	if (failureKind === "unconfirmed") {
		throw error
	}
	// Pause at once if the provider refuses every request.
	if (failureKind === "refused") {
		await saveFindingPass({ ...findingPass, ending: null, outagePausedAt: Date.now() }, 0)
		throw new InspectionOutage()
	}

	// Count a failed step once across request retries.
	const isTransientModelFailure = failureKind === "transient"
	const consecutiveModelFailureCount = isTransientModelFailure ? (findingPass.outageFailures ?? 0) + 1 : 0
	const firstOutageSubjectIndex = isTransientModelFailure
		? (findingPass.outageSubject ?? findingPass.subjectIndex)
		: undefined
	const updatedFindingPass = {
		...findingPass,
		outageFailures: consecutiveModelFailureCount,
		outageSubject: firstOutageSubjectIndex,
	}
	if (consecutiveModelFailureCount < 3) {
		return updatedFindingPass
	}

	// Resume the first unavailable subject after the workflow timer.
	const subjectsToRetry = new Set(inspectionSubjects.slice(firstOutageSubjectIndex ?? 0))
	await saveFindingPass(
		{
			...updatedFindingPass,
			subjectIndex: firstOutageSubjectIndex,
			messages: [],
			ending: null,
			outagePausedAt: Date.now(),
			unfinishedSubjects: findingPass.unfinishedSubjects?.filter((subjectName) => !subjectsToRetry.has(subjectName)),
		},
		0,
	)
	throw new InspectionOutage()
}

export async function stopFindingPassAtBudget(
	findingPass: InspectionFindingPassCheckpoint,
	saveFindingPass: InspectionFinderOptions["savePass"],
	inspectionSubjects: readonly InspectionSubject[],
): Promise<boolean> {
	if (
		(!inspectionAttempt.getStore()?.durable && !findingPass.usage.policyVersion) ||
		findingPass.spentDollars < findingPass.budgetDollars
	) {
		return false
	}
	// Finish with the unread names before making another request.
	await closeFindingPass(findingPass, inspectionSubjects, saveFindingPass, "budget")
	return true
}

export async function closeFindingPass(
	findingPass: InspectionFindingPassCheckpoint,
	inspectionSubjects: readonly InspectionSubject[],
	saveFindingPass: InspectionFinderOptions["savePass"],
	endingReason: "budget" | "stopped",
): Promise<void> {
	// Preserve completed risks and explicitly name every applicable subject still unread.
	findingPass.ending = {
		status: endingReason === "budget" ? "stoppedAtBudget" : "partial",
		riskPlaces: findingPass.completedRisks ?? [],
	}
	findingPass.unfinishedSubjects = [
		...new Set([...(findingPass.unfinishedSubjects ?? []), ...inspectionSubjects.slice(findingPass.subjectIndex ?? 0)]),
	]
	await saveFindingPass(findingPass, 0)
}

export function requireDurablePass(error: unknown): void {
	if (!inspectionAttempt.getStore()?.durable) {
		throw error
	}
}
