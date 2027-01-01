import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { canSendLostRequestAgain, isFindingPassRole } from "@carlnotes/contracts/inspectionModelCalls"
import { and, count, eq, ne, not, type SQL, sql } from "drizzle-orm"
import { type DbHandle, type DbTransaction, db } from "./index"
import {
	InspectionLimitError,
	inspectionLineage,
	isRepeatableRequestOpen,
	reserveInspectionModelAttempt,
} from "./inspectionDispatchLimits"
import { pauseInspectionProvider } from "./inspectionExecution"
import { inspectionModelCalls, inspectionSteps, inspections } from "./schema/inspections"
import { podcastEpisodes } from "./schema/podcast"

// The lost responses that end the finding pass of one Inspection.
export const MAX_LOST_RESPONSES = 25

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

type InspectionSettlement = { status: "settled" | "pending" | "credited" | "ignored"; costDollars: number }

/** Settles the provider receipt in the transaction that accepts the step's reports. */
export async function settleInspectionAttempt(
	transaction: DbTransaction,
	measurement: InspectionModelAttempt,
	isSettledWithStep = true,
): Promise<InspectionSettlement> {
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
	const priorSettlement = toPriorSettlement(storedModelAttempt.recorded, measurement)
	if (priorSettlement) {
		return priorSettlement
	}
	// Keep a loss counted after its bill arrives.
	const isLostRequest = canSendLostRequestAgain(storedModelAttempt.recorded)
	const settledMeasurement = isLostRequest ? { ...measurement, isResponseLost: true } : measurement
	// Release the original hold exactly once, including duplicate invoices and late settlement.
	const settleFinderHold = async (costDollars: number): Promise<void> => {
		const { recorded, pendingCents } = storedModelAttempt
		if (!isFindingPassRole(recorded.role)) {
			return
		}
		// A closed request's hold left its row and stayed in the committed amount.
		const holdCents = pendingCents + (recorded.unbilledHoldCents ?? 0)
		await transaction
			.update(inspections)
			.set({
				finderCommittedCents: sql`${inspections.finderCommittedCents} - ${holdCents} + ${String(costDollars)}::numeric * 100`,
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
				.set({
					pendingCents: 0,
					measurement: { ...settledMeasurement, status: "duplicate", costDollars: 0, tokens: null },
				})
				.where(and(eq(inspectionModelCalls.inspectionId, inspectionId), eq(inspectionModelCalls.id, modelAttemptId)))
			return { status: "ignored", costDollars: 0 }
		}
	}
	// Keep an unknown outcome reserved through settlement.
	if (measurement.costDollars !== null) {
		await settleFinderHold(measurement.costDollars)
	}
	// Only measured usage releases the dispatch hold. A closed request moves it into its measurement.
	const closedRequestFields = await closeLostRequest(transaction, measurement, storedModelAttempt.pendingCents)
	await transaction
		.update(inspectionModelCalls)
		.set({
			measurement: { ...settledMeasurement, ...closedRequestFields },
			receipt,
			pendingCents: measurement.costDollars === null && !closedRequestFields ? undefined : 0,
		})
		.where(and(eq(inspectionModelCalls.inspectionId, inspectionId), eq(inspectionModelCalls.id, modelAttemptId)))
	// Apply each platform debit at the same boundary, including receipts that arrive before a result.
	if (
		inspectionRow?.revision != null &&
		!isSettledWithStep &&
		!isPaidByPlatformAlone(storedModelAttempt.recorded) &&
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

// check whether the owner never pays for this request: a lost one, or a closed one outside the finding pass. the owner
// pays for its repeat
function isPaidByPlatformAlone(recorded: InspectionModelAttempt): boolean {
	const isRequestClosed = recorded.unbilledHoldCents !== undefined
	return canSendLostRequestAgain(recorded) || (isRequestClosed && !isFindingPassRole(recorded.role))
}

// return the fields that close a lost request, so the pass can send it again. its hold stays in the committed amount
// until its bill is known. the last loss that an Inspection allows stays open. the caller holds the Inspection's lock
async function closeLostRequest(
	transaction: DbTransaction,
	measurement: InspectionModelAttempt,
	holdCents: number,
): Promise<Pick<InspectionModelAttempt, "status" | "unbilledHoldCents"> | undefined> {
	if (measurement.costDollars !== null || !canSendLostRequestAgain(measurement)) {
		return
	}
	// count the responses that this Inspection lost before
	const [lostResponses] = await transaction
		.select({ lostResponseCount: count() })
		.from(inspectionModelCalls)
		.where(
			and(
				eq(inspectionModelCalls.inspectionId, measurement.inspectionId),
				sql`(${inspectionModelCalls.measurement}->>'isResponseLost')::boolean`,
			),
		)
	const isLossLimitReached = (lostResponses?.lostResponseCount ?? 0) + 1 >= MAX_LOST_RESPONSES
	return isLossLimitReached ? undefined : { status: "failed", unbilledHoldCents: holdCents }
}

// return the settlement that this later outcome cannot change
function toPriorSettlement(
	recorded: InspectionModelAttempt,
	measurement: InspectionModelAttempt,
): InspectionSettlement | undefined {
	if (recorded.costDollars !== null) {
		return { status: recorded.status === "succeeded" ? "credited" : "ignored", costDollars: recorded.costDollars }
	}
	// A stopped worker's outcome without a bill cannot reopen a request that the next worker closed.
	const isRequestClosed = recorded.unbilledHoldCents !== undefined
	return isRequestClosed && measurement.costDollars === null ? { status: "ignored", costDollars: 0 } : undefined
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

/**
 * Closes the platform's repeatable requests that an earlier attempt, or an Inspection that this one continues, left open,
 * so that they can be sent again. The holds of the finding pass stay in the committed amount, because the provider may
 * bill them. A request that lost its response while its worker ran is left as its settlement stored it.
 */
export async function closeInterruptedInspectionAttempts(inspectionId: string): Promise<void> {
	const { measurement, pendingCents } = inspectionModelCalls
	// Close the requests without a charge. Remember each hold for a bill that arrives late.
	await db
		.update(inspectionModelCalls)
		.set({
			pendingCents: 0,
			measurement: sql`${measurement} || jsonb_build_object('status','failed','unbilledHoldCents',${pendingCents})`,
		})
		.where(and(isInLineage(inspectionId), isRepeatableRequestOpen, canCloseRequest))
}

/**
 * Checks whether an open request keeps every later Inspection from continuing this one, because it can't be closed.
 */
export async function hasBlockingInspectionAttempt(inspectionId: string): Promise<boolean> {
	const [blockingAttempt] = await db
		.select({ id: inspectionModelCalls.id })
		.from(inspectionModelCalls)
		.where(and(isInLineage(inspectionId), isRepeatableRequestOpen, not(canCloseRequest)))
		.limit(1)
	return !!blockingAttempt
}

// match the platform's requests without a bill, but none that a running worker lost
const canCloseRequest = sql`(${inspectionModelCalls.measurement}->>'payer'='platform'
	and ${inspectionModelCalls.measurement}->>'costDollars' is null
	and (${inspectionModelCalls.measurement}->>'isResponseLost')::boolean is not true)`

// match the requests of an Inspection and of every one that it continues
function isInLineage(inspectionId: string): SQL {
	return sql`${inspectionModelCalls.inspectionId} in (select id from ${inspectionLineage(inspectionId)})`
}

/**
 * Returns the highest step number that a finding request of this Inspection or its predecessors used.
 */
export async function loadLastFindingStep(inspectionId: string): Promise<number> {
	const [lastFindingStep] = await db
		.select({
			step: sql`coalesce(max((${inspectionModelCalls.measurement}->>'step')::integer),0)`.mapWith(Number),
		})
		.from(inspectionModelCalls)
		.innerJoin(inspectionLineage(inspectionId), sql`${inspectionModelCalls.inspectionId} = ancestry.id`)
		.where(sql`${inspectionModelCalls.measurement}->>'role' in ('finder','fileRead','analysis')`)
	return lastFindingStep?.step ?? 0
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
