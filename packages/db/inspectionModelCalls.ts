import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { and, eq, ne, type SQL, sql } from "drizzle-orm"
import { type DbHandle, type DbTransaction, db } from "./index"
import {
	customerCommittedCents,
	inspectionGrant,
	lockInspectionProvider,
	pauseInspectionProvider,
} from "./inspectionExecution"
import { inspectionModelCalls, inspectionSteps, inspections } from "./schema/inspections"
import { podcastEpisodes } from "./schema/podcast"

/** Record a dispatch before sending it. Finalization may repeat after a lost acknowledgement. */
export async function saveInspectionAttempt(measurement: InspectionModelAttempt, pendingCents = 0): Promise<void> {
	const { inspectionId } = measurement
	if (measurement.durationMs === null) {
		try {
			await reserveAttempt(measurement, pendingCents)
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
		.select({ recorded: inspectionModelCalls.measurement })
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
			await transaction
				.update(inspectionModelCalls)
				.set({ pendingCents: 0, measurement: { ...measurement, status: "duplicate", costDollars: 0, tokens: null } })
				.where(and(eq(inspectionModelCalls.inspectionId, inspectionId), eq(inspectionModelCalls.id, modelAttemptId)))
			return { status: "ignored", costDollars: 0 }
		}
	}
	// only measured usage releases the dispatch hold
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
				customerModelCents: sql`(select ceil(coalesce(sum((${inspectionModelCalls.measurement}->>'costDollars')::numeric),0)*100) from ${inspectionModelCalls} where ${inspectionModelCalls.inspectionId}=${inspectionId})`,
			})
			.where(eq(inspections.id, inspectionId))
	}
	return { status: measurement.costDollars === null ? "pending" : "settled", costDollars: measurement.costDollars ?? 0 }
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
	} else if (role === "finder" || logicalCallId.startsWith("result:")) {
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

// Follow only the linked predecessors and stop at a repeated id on a malformed historical chain.
function inspectionLineage(inspectionId: string): SQL {
	return sql`(
		with recursive lineage(id, parent, path) as (
			select id, resumed_from, array[id] from ${inspections} where id = ${inspectionId}
			union all
			select i.id, i.resumed_from, l.path || i.id
			from ${inspections} i join lineage l on i.id = l.parent
			where not (i.id = any(l.path))
		)
		select id, cardinality(path) as depth from lineage
	) as ancestry`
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

class InspectionLimitError extends Error {}
// Serialize dispatches within a run, including parallel chapter drafts. Fail closed on mismatched billing.
async function reserveAttempt(measurement: InspectionModelAttempt, pendingCents: number): Promise<void> {
	const { id: modelAttemptId, inspectionId, startedAt, payer: inspectionPayer } = measurement
	await db.transaction(async (transaction) => {
		// Use the same lock order as connection edits and initial reservations.
		const [owner] = await transaction
			.select({ id: inspections.ownerId })
			.from(inspections)
			.where(eq(inspections.id, inspectionId))
		if (inspectionPayer === "customer" && owner?.id) {
			await lockInspectionProvider(transaction, owner.id)
		}
		// read the remaining hold after acquiring the owner lock
		const [inspectionRow] = await transaction
			.select({
				customerHoldCents: inspections.customerHoldCents,
				revision: inspections.progressRevision,
				parent: inspections.resumedFrom,
				status: inspections.status,
				stage: inspections.stage,
				customerModelCents: inspections.customerModelCents,
				inspectionPayer: inspections.inspectionPayer,
			})
			.from(inspections)
			.where(eq(inspections.id, inspectionId))
			.for("update")
		if (!inspectionRow || inspectionRow.inspectionPayer !== inspectionPayer) {
			throw new Error("Inspection payer changed")
		}
		// A retry after a lost commit can reuse its own reservation.
		if (inspectionRow.revision != null) {
			assertOpenDispatch(inspectionRow.status, inspectionRow.stage, measurement.role)
			if (await isInspectionDispatchReserved(transaction, measurement, inspectionRow.parent)) {
				return
			}
		}
		await verifyAttemptLimit(transaction, inspectionId, inspectionRow, pendingCents, owner?.id)
		// the attempt id admits one physical dispatch
		const [reservedModelAttempt] = await transaction
			.insert(inspectionModelCalls)
			.values({ id: modelAttemptId, inspectionId, startedAt: new Date(startedAt), measurement, pendingCents })
			.onConflictDoNothing()
			.returning({ id: inspectionModelCalls.id })
		// a duplicate reservation cannot start another provider call
		if (!reservedModelAttempt) {
			throw new Error("Inspection attempt already reserved")
		}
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

// Count a metered error as paid work even if the gateway lost the response body.
const paidOrCompletedAttempt = sql`(${inspectionModelCalls.measurement}->>'status'='succeeded' or (${inspectionModelCalls.measurement}->>'costDollars')::numeric > 0)`

/** Fence an ambiguous dispatch across activity attempts before contacting either payer again. */
async function isInspectionDispatchReserved(
	transaction: DbTransaction,
	measurement: InspectionModelAttempt,
	parent: string | null,
): Promise<boolean> {
	// An attempt id is allocated before entering the retrying transaction.
	const { inspectionId, id: modelAttemptId, logicalCallId, role } = measurement
	const [existingAttempt] = await transaction
		.select({ id: inspectionModelCalls.id })
		.from(inspectionModelCalls)
		.where(and(eq(inspectionModelCalls.inspectionId, inspectionId), eq(inspectionModelCalls.id, modelAttemptId)))
	if (existingAttempt) {
		return true
	}

	// A rerun cannot spend through an outstanding invoice on a predecessor.
	if (parent) {
		const [priorAttempt] = await transaction
			.select({ id: inspectionModelCalls.id })
			.from(inspectionModelCalls)
			.innerJoin(inspectionLineage(parent), sql`${inspectionModelCalls.inspectionId} = ancestry.id`)
			// Block pending invoices across the chain and completed work for this step.
			.where(sql`(${inspectionModelCalls.pendingCents} > 0 or ${inspectionModelCalls.measurement}->>'status'='pending' or
               (${paidOrCompletedAttempt} and (
                 (${role}='finder' and ${inspectionModelCalls.measurement}->>'role'='finder' and ${inspectionModelCalls.measurement}->>'step'=${String(measurement.step)})
                 or (${logicalCallId} like 'result:%' and ${inspectionModelCalls.measurement}->>'logicalCallId'=${logicalCallId})
               )))`)
			.limit(1)
		// reject a repeated step and an outstanding invoice alike.
		if (priorAttempt) {
			throw new Error("Inspection outcome unconfirmed or already committed")
		}
	}
	// block an unresolved request or a logical finding step that a previous writer finished.
	const [blockingAttempt] = await transaction
		.select({ id: inspectionModelCalls.id })
		.from(inspectionModelCalls)
		.where(
			and(
				eq(inspectionModelCalls.inspectionId, inspectionId),
				sql`(
					((${inspectionModelCalls.measurement}->>'status'='pending' or ${inspectionModelCalls.pendingCents}>0) and not (
						${role}='chapter' and ${logicalCallId} like 'script:%' and ${inspectionModelCalls.measurement}->>'role'='chapter'
						and ${inspectionModelCalls.measurement}->>'logicalCallId' like 'script:%' and ${inspectionModelCalls.measurement}->>'logicalCallId'<>${logicalCallId}
						and ${inspectionModelCalls.measurement}->>'durationMs' is null
					)) or
					((${role}='finder' or ${logicalCallId} like 'result:%' or ${logicalCallId} like 'script:%')
						and ${inspectionModelCalls.measurement}->>'logicalCallId'=${logicalCallId} and ${paidOrCompletedAttempt})
				)`,
			),
		)
		.limit(1)
	if (blockingAttempt) {
		throw new Error("Inspection outcome unconfirmed or already committed")
	}
	return false
}

async function verifyAttemptLimit(
	transaction: DbTransaction,
	inspectionId: string,
	inspectionSpend: { customerHoldCents: number; customerModelCents: number },
	pendingCents: number,
	ownerId?: string,
): Promise<void> {
	const grant = await inspectionGrant(inspectionId, transaction)
	if (grant) {
		const [pendingAttempts] = await transaction
			.select({ cents: sql<number>`coalesce(sum(${inspectionModelCalls.pendingCents}),0)`.mapWith(Number) })
			.from(inspectionModelCalls)
			.where(eq(inspectionModelCalls.inspectionId, inspectionId))
		// include all outstanding requests on this Inspection
		if (
			!Number.isSafeInteger(pendingCents) ||
			pendingCents <= 0 ||
			inspectionSpend.customerModelCents + (pendingAttempts?.cents ?? 0) + pendingCents >
				inspectionSpend.customerHoldCents ||
			grant.ownerId !== ownerId ||
			// a chat can reserve the same owner's remaining allowance
			(await customerCommittedCents(transaction, grant.ownerId)) > grant.monthlyLimitCents
		) {
			throw new InspectionLimitError("Inspection model limit reached")
		}
	}
}

function assertOpenDispatch(status: string, stage: string, role: string): void {
	// reject delayed pass work when the report is already visible.
	const isEnrichment = ["fieldNotes", "findingTitles", "findingRanks", "outline", "chapter"].includes(role)
	if (status !== "running" && !(status === "succeeded" && stage === "recording" && isEnrichment)) {
		throw new Error("Inspection already ended")
	}
}
