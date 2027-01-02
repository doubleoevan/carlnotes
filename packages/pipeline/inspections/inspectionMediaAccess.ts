import { db } from "@carlnotes/db"
import { PENDING_INSPECTION_SCRIPT_STEP_KEY } from "@carlnotes/db/inspectionExecution"
import { inspectionSteps } from "@carlnotes/db/schema/inspections"
import { and, eq } from "drizzle-orm"

export { loadInspectionMediaBilledUserId } from "@carlnotes/db/inspectionMedia"

export type PendingInspectionScript = true | { retryAt: number; delayMs: number }

/** Keeps the first request until written audio and its metadata commit together. */
export async function requestInspectionScript(inspectionId: string, topicId: string): Promise<void> {
	await db
		.insert(inspectionSteps)
		.values({ topicId, inspectionId, stepKey: PENDING_INSPECTION_SCRIPT_STEP_KEY, revision: 0, payload: true })
		.onConflictDoNothing()
}

/** Spaces out repeated workflow starts during a continuing provider outage. */
export async function deferInspectionScriptRetry(
	inspectionId: string,
	pendingScriptRetry?: PendingInspectionScript,
): Promise<void> {
	// Double the wait up to fifteen minutes without recreating a retired request.
	const delayMs =
		pendingScriptRetry && pendingScriptRetry !== true ? Math.min(pendingScriptRetry.delayMs * 2, 15 * 60_000) : 60_000
	const retryAtMs = Date.now() + delayMs
	await db
		.update(inspectionSteps)
		.set({ payload: { retryAt: retryAtMs, delayMs } })
		.where(
			and(
				eq(inspectionSteps.inspectionId, inspectionId),
				eq(inspectionSteps.stepKey, PENDING_INSPECTION_SCRIPT_STEP_KEY),
			),
		)
}
