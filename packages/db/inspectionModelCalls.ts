import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { isFindingPassRole } from "@carlnotes/contracts/inspectionModelCalls"
import { and, eq, ne, sql } from "drizzle-orm"
import { type DbHandle, type DbTransaction, db } from "./index"
import { InspectionLimitError, inspectionLineage, reserveInspectionModelAttempt } from "./inspectionDispatchLimits"
import { pauseInspectionProvider } from "./inspectionExecution"
import { inspectionModelCalls, inspectionSteps, inspections } from "./schema/inspections"
import { podcastEpisodes } from "./schema/podcast"

/** Record a dispatch before sending it. Finalization may repeat after a lost acknowledgement. */
export async function saveInspectionAttempt(measurement: InspectionModelAttempt, pendingCents = 0): Promise<void> {
	const { inspectionId } = measurement
	if (measurement.durationMs === null) {
		try {
			await reserveInspectionModelAttempt(measurement, pendingCents)
		} catch (error) {
			// only an exhausted model allowance pauses the Inspection here
			if (error instanceof InspectionLimitError) {
				await pauseInspectionProvider(inspectionId, "limit")
			}
			throw error
		}

		return
	}

	// Serialize claims of the same receipt. Preserve the retry but never count the same invoice twice.
	await db.transaction((transaction) => settleInspectionAttempt(transaction, measurement, false))
}

/** Check whether a late receipt already settled this exact dispatch. */
export async function hasSettledInspectionAttempt({
	id,
	inspectionId,
	logicalCallId,
}: InspectionModelAttempt): Promise<boolean> {
	const [settled] = await db
		.select({ id: inspectionModelCalls.id })
		.from(inspectionModelCalls)
		.where(
			and(
				eq(inspectionModelCalls.inspectionId, inspectionId),
				eq(inspectionModelCalls.id, id),
				sql`${inspectionModelCalls.measurement}->>'logicalCallId'=${logicalCallId}`,
				sql`${inspectionModelCalls.measurement}->>'costDollars' is not null`,
			),
		)
	return !!settled
}

/** Settles the provider receipt in the transaction that accepts the step's reports. */
export async function settleInspectionAttempt(
	transaction: DbTransaction,
	measurement: InspectionModelAttempt,
	isSettledWithStep = true,
): Promise<{ status: "settled" | "pending" | "credited" | "ignored"; costDollars: number }> {
	const { id: modelAttemptId, inspectionId, receipt } = measurement
	// lock the parent first, including when a late platform receipt races publication.
	const [inspectionRow] = await transaction
		.select({ revision: inspections.progressRevision })
		.from(inspections)
		.where(eq(inspections.id, inspectionId))
		.for("update")
	// A late worker timeout cannot overwrite an already settled receipt or reopen its hold.
	const [storedModelAttempt] = await transaction
		.select({ recorded: inspectionModelCalls.measurement, pendingCents: inspectionModelCalls.pendingCents })
		.from(inspectionModelCalls)
		.where(and(eq(inspectionModelCalls.inspectionId, inspectionId), eq(inspectionModelCalls.id, modelAttemptId)))
		.for("update")
	// reject a receipt that belongs to another logical call
	if (!storedModelAttempt || storedModelAttempt.recorded.logicalCallId !== measurement.logicalCallId) {
		return { status: "ignored", costDollars: 0 }
	}
	if (storedModelAttempt.recorded.costDollars !== null) {
		return {
			status: storedModelAttempt.recorded.status === "succeeded" ? "credited" : "ignored",
			costDollars: storedModelAttempt.recorded.costDollars,
		}
	}
	// Release the original hold exactly once, including duplicate invoices and late settlement.
	const settleFinderHold = async (costDollars: number): Promise<void> => {
		if (!isFindingPassRole(storedModelAttempt.recorded.role)) {
			return
		}
		await transaction
			.update(inspections)
			.set({
				finderCommittedCents: sql`${inspections.finderCommittedCents} - ${storedModelAttempt.pendingCents} + ${String(costDollars)}::numeric * 100`,
			})
			.where(and(eq(inspections.id, inspectionId), sql`${inspections.finderCommittedCents} is not null`))
	}
	// a retried response may belong to a different attempt
	if (receipt) {
		await transaction.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${inspectionId}:${receipt}`},0))`)
		const [priorReceipt] = await transaction
			.select({ id: inspectionModelCalls.id })
			.from(inspectionModelCalls)
			.where(
				and(
					eq(inspectionModelCalls.inspectionId, inspectionId),
					eq(inspectionModelCalls.receipt, receipt),
					ne(inspectionModelCalls.id, modelAttemptId),
				),
			)
		// record a duplicate receipt at zero cost
		if (priorReceipt) {
			await settleFinderHold(0)
			// Record a duplicate without a second debit.
			await transaction
				.update(inspectionModelCalls)
				.set({ pendingCents: 0, measurement: { ...measurement, status: "duplicate", costDollars: 0, tokens: null } })
				.where(and(eq(inspectionModelCalls.inspectionId, inspectionId), eq(inspectionModelCalls.id, modelAttemptId)))
			return { status: "ignored", costDollars: 0 }
		}
	}
	// Keep an unknown outcome reserved through settlement.
	if (measurement.costDollars !== null) {
		await settleFinderHold(measurement.costDollars)
	}
	// Only measured usage releases the dispatch hold.
	await transaction
		.update(inspectionModelCalls)
		.set({ measurement, receipt, pendingCents: measurement.costDollars === null ? undefined : 0 })
		.where(and(eq(inspectionModelCalls.inspectionId, inspectionId), eq(inspectionModelCalls.id, modelAttemptId)))
	// Apply each platform debit at the same boundary, including receipts that arrive before a result.
	if (
		inspectionRow?.revision != null &&
		!isSettledWithStep &&
		measurement.payer === "platform" &&
		measurement.costDollars
	) {
		await creditInspectionUsage(
			transaction,
			measurement,
			measurement.costDollars.toFixed(6),
			storedModelAttempt.recorded.durationMs !== null,
		)
	}
	// Sum exact receipts before rounding once. A later tool write does not add a second charge.
	if (measurement.payer === "customer") {
		await transaction
			.update(inspections)
			.set({
				recoveryMetrics: retentionDecision(measurement),
				customerModelCents: sql`(select ceil(coalesce(sum((${inspectionModelCalls.measurement}->>'costDollars')::numeric),0)*100) from ${inspectionModelCalls} where ${inspectionModelCalls.inspectionId}=${inspectionId})`,
			})
			.where(eq(inspections.id, inspectionId))
	}
	return { status: measurement.costDollars === null ? "pending" : "settled", costDollars: measurement.costDollars ?? 0 }
}

// store the decision in the same transaction as the rejection, preserving other recovery notes
function retentionDecision(measurement: InspectionModelAttempt): ReturnType<typeof sql> | undefined {
	return measurement.stopReason === "data_retention"
		? sql`coalesce(${inspections.recoveryMetrics},'{}'::jsonb) || '{"opusRetentionFallback":1}'::jsonb`
		: undefined
}

async function creditInspectionUsage(
	transaction: DbTransaction,
	{ inspectionId, logicalCallId, role }: InspectionModelAttempt,
	cost: string,
	hasPriorResponse: boolean,
): Promise<void> {
	// A script key includes the episode that owns the draft.
	const podcastEpisodeId = /^script:([^:]+):/.exec(logicalCallId)?.[1]
	if (podcastEpisodeId) {
		await transaction
			.update(podcastEpisodes)
			.set({ cost: sql`${podcastEpisodes.cost}+${cost}` })
			.where(and(eq(podcastEpisodes.id, podcastEpisodeId), eq(podcastEpisodes.inspectionId, inspectionId)))
	} else if (isFindingPassRole(role) || logicalCallId.startsWith("result:")) {
		// charge the Inspection for the work outside recording
		await transaction
			.update(inspections)
			.set({ cost: sql`${inspections.cost}+${cost}` })
			.where(eq(inspections.id, inspectionId))
	}
	// Refresh the saved accounting when a receipt follows the validated payload.
	if (hasPriorResponse && (podcastEpisodeId || logicalCallId.startsWith("result:"))) {
		await transaction
			.update(inspectionSteps)
			.set({ cost })
			.where(and(eq(inspectionSteps.inspectionId, inspectionId), eq(inspectionSteps.stepKey, logicalCallId)))
	}
}

/** Recover only a previously validated output in this run's authorized resume chain. */
export async function readInspectionResult<T>(inspectionId: string, stepKey: string): Promise<T | undefined> {
	// Scope the lookup to the authorized resume chain.
	const [storedStep] = await db
		.select({ payload: inspectionSteps.payload })
		.from(inspectionSteps)
		.innerJoin(inspectionLineage(inspectionId), sql`${inspectionSteps.inspectionId} = ancestry.id`)
		.where(eq(inspectionSteps.stepKey, stepKey))
		// Use the closest validated result even when an older attempt finishes late.
		.orderBy(sql`ancestry.depth`)
		.limit(1)
	return storedStep?.payload as T | undefined
}

/** Record a structured output and its invoice together before returning to the calling activity. */
export async function saveInspectionResult(
	measurement: InspectionModelAttempt,
	payload: unknown,
	podcastEpisodeId?: string,
): Promise<void> {
	const { inspectionId, logicalCallId: stepKey } = measurement
	await db.transaction(async (transaction) => {
		// settle even if a stop or the reaper closed the report in the meantime.
		if (podcastEpisodeId && !stepKey.startsWith(`script:${podcastEpisodeId}:`)) {
			throw new Error("Inspection draft identity changed")
		}
		// use the invoice already on file if it got here first
		const settlement = await settleInspectionAttempt(transaction, measurement, false)
		const [inspectionRow] = await transaction
			.select({ topicId: inspections.topicId })
			.from(inspections)
			.where(eq(inspections.id, inspectionId))
		if (!inspectionRow?.topicId || settlement.status === "ignored") {
			return
		}
		// encrypt only the validated result and its usage.
		const cost = settlement.costDollars.toFixed(6)
		await transaction
			.insert(inspectionSteps)
			.values({ inspectionId, topicId: inspectionRow.topicId, revision: 0, stepKey, cost, payload })
			.onConflictDoNothing()
	})
}

// Tool measurements arrive after settlement and cannot change cost or release a pending charge.
export async function saveInspectionTools(
	{ id: modelAttemptId, inspectionId, tools }: InspectionModelAttempt,
	handle: DbHandle = db,
): Promise<void> {
	await handle
		.update(inspectionModelCalls)
		.set({ measurement: sql`jsonb_set(${inspectionModelCalls.measurement},'{tools}',${JSON.stringify(tools)}::jsonb)` })
		.where(and(eq(inspectionModelCalls.id, modelAttemptId), eq(inspectionModelCalls.inspectionId, inspectionId)))
}

// At a stage boundary no customer call should still be in flight. A lost worker may have left a hold.
export async function pauseUnsettledInspection(inspectionId: string): Promise<void> {
	const [pending] = await db
		.select({ id: inspectionModelCalls.id })
		.from(inspectionModelCalls)
		.where(and(eq(inspectionModelCalls.inspectionId, inspectionId), sql`${inspectionModelCalls.pendingCents} > 0`))
		.limit(1)
	// unresolved usage stops the next stage
	if (pending) {
		await pauseInspectionProvider(inspectionId, "unconfirmed")
	}
}
