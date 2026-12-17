import { inspectionReadKeys, inspectionStepDurations } from "@carlnotes/contracts/inspectionMeasurements"
import type { InspectionStage } from "@carlnotes/contracts/inspections"
import { toInspectionWorkflowId } from "@carlnotes/contracts/inspectionWork"
import { db } from "@carlnotes/db"
import { inspections } from "@carlnotes/db/schema/inspections"
import { recordInspectionMeasurements } from "@carlnotes/server/monitoringTracing"
import { and, eq, sql } from "drizzle-orm"

// compute offsets at the same write as the stage change
export function closeInspectionStage(nextInspectionStage?: InspectionStage): ReturnType<typeof sql> {
	const storedStageDurationsMs = sql`coalesce(${inspections.stageDurationsMs},'{}'::jsonb)`
	// lock the current row before sampling one boundary for the offset and duration
	const inspectionRowLock = sql`select 1 from ${inspections} as current_run where current_run.id = ${inspections.id} for update`
	const stageBoundaryQuery = sql`select clock_timestamp() as changed_at from (${inspectionRowLock}) as held`

	// keep a late statement from moving the previous offset backwards
	const previousOffsetMs = sql`coalesce((${storedStageDurationsMs}->>'offset')::bigint,0)`
	const inspectionElapsedMs = sql`greatest(${previousOffsetMs},0,floor(extract(epoch from (changed_at-${inspections.startedAt}))*1000))`
	const closingStage = sql`case when ${inspections.status}='succeeded' and ${inspections.stage}='recording' then 'email' else ${inspections.stage}::text end`
	const stageDurationMs = sql`(${inspectionElapsedMs}-${previousOffsetMs})`
	return sql`case when ${inspections.stage}::text=${nextInspectionStage ?? ""} or ${inspections.stage}='done' then ${storedStageDurationsMs}
 else (select ${storedStageDurationsMs} || jsonb_build_object(${closingStage},coalesce((${storedStageDurationsMs}->>${closingStage})::bigint,0)+${stageDurationMs},'offset',${inspectionElapsedMs})
 from (${stageBoundaryQuery}) as transition) end`
}

// reserve a sequence before starting a read so late completions cannot replace a newer one
export async function beginInspectionRead(inspectionId: string): Promise<number | undefined> {
	const [inspectionRow] = await db
		.update(inspections)
		.set({
			updatedAt: sql`${inspections.updatedAt}`,
			sourceReadMetrics: sql`coalesce(${inspections.sourceReadMetrics},'{}'::jsonb) || jsonb_build_object('readAttemptCount',coalesce((${inspections.sourceReadMetrics}->>'readAttemptCount')::int,0)+1)`,
		})
		.where(and(eq(inspections.id, inspectionId), eq(inspections.status, "running")))
		.returning({ metrics: inspections.sourceReadMetrics })
	return inspectionRow?.metrics?.readAttemptCount
}

type InspectionReadMetrics = Record<string, number>

/** Keeps the latest complete map separate from any interrupted attempt. */
export function mergeInspectionReadMetrics(
	storedReadMetrics: InspectionReadMetrics,
	readAttemptNumber: number,
	observedReadMetrics: InspectionReadMetrics,
): InspectionReadMetrics {
	// ignore repeated completions and superseded attempts
	if (storedReadMetrics.readAttemptCount !== readAttemptNumber) {
		return storedReadMetrics
	}

	// accept late static counts only for the current read
	if (storedReadMetrics.lastMerged === readAttemptNumber) {
		return mergeStaticCheckMetrics(storedReadMetrics, observedReadMetrics)
	}

	// classify the new attempt by its confirmed parse count
	const mergedReadMetrics: InspectionReadMetrics = { ...storedReadMetrics, lastMerged: readAttemptNumber }
	const isCompleteRead =
		observedReadMetrics.filesParsed !== undefined &&
		Number.isSafeInteger(observedReadMetrics.filesParsed) &&
		observedReadMetrics.filesParsed >= 0

	// increment the matching counter and retain the observed fields
	const readOutcomeCountKey = isCompleteRead ? "completedReadCount" : "failedReadCount"
	mergedReadMetrics[readOutcomeCountKey] = (mergedReadMetrics[readOutcomeCountKey] ?? 0) + 1
	copyReadMetrics(mergedReadMetrics, observedReadMetrics, isCompleteRead)

	// accumulate elapsed time across failed and completed attempts
	if (
		observedReadMetrics.parseWallMs !== undefined &&
		Number.isSafeInteger(observedReadMetrics.parseWallMs) &&
		observedReadMetrics.parseWallMs >= 0
	) {
		mergedReadMetrics.totalParseWallMs = (mergedReadMetrics.totalParseWallMs ?? 0) + observedReadMetrics.parseWallMs
	}

	// keep the largest valid peak across attempts
	if (
		observedReadMetrics.peakResidentBytes !== undefined &&
		Number.isSafeInteger(observedReadMetrics.peakResidentBytes) &&
		observedReadMetrics.peakResidentBytes > 0
	) {
		// compare the current peak with the stored maximum
		mergedReadMetrics.maxPeakResidentBytes = Math.max(
			mergedReadMetrics.maxPeakResidentBytes ?? 0,
			observedReadMetrics.peakResidentBytes,
		)
	}
	return mergedReadMetrics
}

/** Persists measured numbers even when a child dies before it returns a map. */
export async function saveInspectionReadMetrics(
	inspectionId: string,
	readAttemptNumber: number | undefined,
	observedReadMetrics: InspectionReadMetrics,
): Promise<void> {
	recordInspectionMeasurements(observedReadMetrics)
	if (!readAttemptNumber) {
		return
	}
	await db.transaction(async (transaction) => {
		// guard the merge against retries and worker handoffs
		const [inspectionRow] = await transaction
			.select({ metrics: inspections.sourceReadMetrics })
			.from(inspections)
			.where(eq(inspections.id, inspectionId))
			.for("update")

		// ignore deleted inspections and missing read state
		if (!inspectionRow?.metrics) {
			return
		}

		// merge with the row held by this transaction
		const mergedReadMetrics = mergeInspectionReadMetrics(inspectionRow.metrics, readAttemptNumber, observedReadMetrics)

		// persist only a changed measurement set
		if (mergedReadMetrics !== inspectionRow.metrics) {
			await transaction
				.update(inspections)
				.set({ sourceReadMetrics: mergedReadMetrics, updatedAt: sql`${inspections.updatedAt}` })
				.where(eq(inspections.id, inspectionId))
		}
	})
}

function copyReadMetrics(
	mergedReadMetrics: InspectionReadMetrics,
	observedReadMetrics: InspectionReadMetrics,
	isCompleteRead: boolean,
): void {
	for (const readMetricKey of inspectionReadKeys) {
		// clear stale fields when replacing a whole observation
		const observedMeasurement = observedReadMetrics[readMetricKey]
		const isValidMeasurement =
			observedMeasurement !== undefined && Number.isSafeInteger(observedMeasurement) && observedMeasurement >= 0

		// preserve the last complete read when a retry fails
		if (isCompleteRead || !mergedReadMetrics.completedReadCount) {
			if (isValidMeasurement) {
				mergedReadMetrics[readMetricKey] = observedMeasurement
			} else {
				delete mergedReadMetrics[readMetricKey]
			}
		}

		// keep interrupted measurements in their own fields
		if (!isCompleteRead) {
			// remove unavailable fields from the partial result
			if (isValidMeasurement) {
				mergedReadMetrics[`partial_${readMetricKey}`] = observedMeasurement
			} else {
				delete mergedReadMetrics[`partial_${readMetricKey}`]
			}
		}
	}
}

// retain the map measurement while later static checks run
function mergeStaticCheckMetrics(
	storedReadMetrics: InspectionReadMetrics,
	observedReadMetrics: InspectionReadMetrics,
): InspectionReadMetrics {
	// merge only measured static check values
	let mergedReadMetrics = storedReadMetrics
	for (const staticCheckMetricKey of ["staticCheckMs", "staticCheckCandidates"]) {
		// validate each field before replacing a stored value
		const observedMeasurement = observedReadMetrics[staticCheckMetricKey]
		if (
			observedMeasurement !== undefined &&
			Number.isSafeInteger(observedMeasurement) &&
			observedMeasurement >= 0 &&
			observedMeasurement !== storedReadMetrics[staticCheckMetricKey]
		) {
			// copy the stored metrics only when a check changes
			mergedReadMetrics = { ...mergedReadMetrics, [staticCheckMetricKey]: observedMeasurement }
		}
	}
	return mergedReadMetrics
}

/** Records the first terminal timeline without replacing stage intervals on redelivery. */
export async function saveInspectionSteps(
	workflowId: string,
	workflowStages: readonly { name: string; start: number; end: number }[],
): Promise<Record<string, number>> {
	// accept only the canonical inspection workflow ID
	const inspectionId = workflowId.slice(toInspectionWorkflowId("").length)
	if (
		toInspectionWorkflowId(inspectionId) !== workflowId ||
		!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(inspectionId)
	) {
		return {}
	}

	// measure each activity from its first schedule to its last completion
	const inspectionStepDurationsMs: Record<string, number> = {}
	for (const workflowStage of workflowStages) {
		const stepDurationKey = inspectionStepDurations[workflowStage.name]
		const stepDurationMs = workflowStage.end - workflowStage.start
		if (typeof stepDurationKey === "string" && Number.isSafeInteger(stepDurationMs) && stepDurationMs >= 0) {
			inspectionStepDurationsMs[stepDurationKey] = stepDurationMs
		}
	}

	// preserve existing keys atomically if a worker delivers a timeline twice
	if (Object.keys(inspectionStepDurationsMs).length) {
		const [reported] = await db
			.update(inspections)
			.set({
				// keep the product timestamp unchanged on a telemetry-only write
				updatedAt: sql`${inspections.updatedAt}`,
				stageDurationsMs: sql`${JSON.stringify(inspectionStepDurationsMs)}::jsonb || coalesce(${inspections.stageDurationsMs},'{}'::jsonb)`,
			})
			.where(eq(inspections.id, inspectionId))
			.returning({ observations: inspections.recoveryMetrics })
		// attach only completed observations to the final trace.
		Object.assign(inspectionStepDurationsMs, reported?.observations)
	}
	return inspectionStepDurationsMs
}
