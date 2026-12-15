import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { and, eq, ne, sql } from "drizzle-orm"
import { db } from "./index"
import {
	customerCommittedCents,
	inspectionGrant,
	lockInspectionProvider,
	pauseInspectionProvider,
} from "./inspectionExecution"
import { inspectionModelCalls as calls, inspections } from "./schema/inspections"

/** Record a dispatch before sending it. Finalization may repeat after a lost acknowledgement. */
export async function saveInspectionAttempt(measurement: InspectionModelAttempt, pendingCents = 0): Promise<void> {
	const { id, inspectionId, receipt } = measurement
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
	await db.transaction(async (tx) => {
		if (measurement.payer === "customer") {
			await tx.select({ id: inspections.id }).from(inspections).where(eq(inspections.id, inspectionId)).for("update")
		}
		// A late worker timeout cannot overwrite an already settled receipt or reopen its hold.
		const [attempt] = await tx
			.select({ cost: sql<string | null>`${calls.measurement}->>'costDollars'` })
			.from(calls)
			.where(and(eq(calls.inspectionId, inspectionId), eq(calls.id, id)))
			.for("update")
		if (!attempt || attempt.cost !== null) {
			return
		}
		// a retried response may belong to a different attempt
		if (receipt) {
			await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${inspectionId}:${receipt}`},0))`)
			const [prior] = await tx
				.select({ id: calls.id })
				.from(calls)
				.where(and(eq(calls.inspectionId, inspectionId), eq(calls.receipt, receipt), ne(calls.id, id)))
			// keep the duplicate in the audit trail at zero cost
			if (prior) {
				await tx
					.update(calls)
					.set({ pendingCents: 0, measurement: { ...measurement, status: "duplicate", costDollars: 0, tokens: null } })
					.where(and(eq(calls.inspectionId, inspectionId), eq(calls.id, id)))
				return
			}
		}
		// only measured usage releases the dispatch hold
		await tx
			.update(calls)
			.set({ measurement, receipt, pendingCents: measurement.costDollars === null ? undefined : 0 })
			.where(and(eq(calls.inspectionId, inspectionId), eq(calls.id, id)))
		// Sum exact receipts before rounding once. A later tool write does not add a second charge.
		if (measurement.payer === "customer") {
			await tx
				.update(inspections)
				.set({
					customerModelCents: sql`(select ceil(coalesce(sum((${calls.measurement}->>'costDollars')::numeric),0)*100) from ${calls} where ${calls.inspectionId}=${inspectionId})`,
				})
				.where(eq(inspections.id, inspectionId))
		}
	})
}

class InspectionLimitError extends Error {}
// Serialize dispatches within a run, including parallel chapter drafts. Fail closed on mismatched billing.
async function reserveAttempt(measurement: InspectionModelAttempt, pendingCents: number): Promise<void> {
	const { id, inspectionId, startedAt, payer } = measurement
	await db.transaction(async (tx) => {
		// Use the same lock order as connection edits and initial reservations.
		const [owner] = await tx
			.select({ id: inspections.ownerId })
			.from(inspections)
			.where(eq(inspections.id, inspectionId))
		if (payer === "customer" && owner?.id) {
			await lockInspectionProvider(tx, owner.id)
		}
		// read the remaining hold after acquiring the owner lock
		const [run] = await tx
			.select({
				hold: inspections.customerHoldCents,
				billed: inspections.customerModelCents,
				payer: inspections.inspectionPayer,
			})
			.from(inspections)
			.where(eq(inspections.id, inspectionId))
			.for("update")
		if (!run || run.payer !== payer) {
			throw new Error("Inspection payer changed")
		}
		// a customer dispatch must fit both the running hold and the monthly limit
		const grant = await inspectionGrant(inspectionId, tx)
		if (grant) {
			const [pending] = await tx
				.select({ cents: sql<number>`coalesce(sum(${calls.pendingCents}),0)`.mapWith(Number) })
				.from(calls)
				.where(eq(calls.inspectionId, inspectionId))
			// include all outstanding requests on this Inspection
			if (
				!Number.isSafeInteger(pendingCents) ||
				pendingCents <= 0 ||
				run.billed + (pending?.cents ?? 0) + pendingCents > run.hold ||
				grant.ownerId !== owner?.id ||
				// a chat can reserve the same owner's remaining allowance
				(await customerCommittedCents(tx, grant.ownerId)) > grant.monthlyLimitCents
			) {
				throw new InspectionLimitError("Inspection model limit reached")
			}
		}
		// the attempt id admits one physical dispatch
		const [created] = await tx
			.insert(calls)
			.values({ id, inspectionId, startedAt: new Date(startedAt), measurement, pendingCents })
			.onConflictDoNothing()
			.returning({ id: calls.id })
		// a duplicate reservation cannot start another provider call
		if (!created) {
			throw new Error("Inspection attempt already reserved")
		}
	})
}

// Tool measurements arrive after settlement and cannot change cost or release a pending charge.
export async function saveInspectionTools({ id, inspectionId, tools }: InspectionModelAttempt): Promise<void> {
	await db
		.update(calls)
		.set({ measurement: sql`jsonb_set(${calls.measurement},'{tools}',${JSON.stringify(tools)}::jsonb)` })
		.where(and(eq(calls.id, id), eq(calls.inspectionId, inspectionId)))
}

// At a stage boundary no customer call should still be in flight. A lost worker may have left a hold.
export async function pauseUnsettledInspection(inspectionId: string): Promise<void> {
	const [pending] = await db
		.select({ id: calls.id })
		.from(calls)
		.where(and(eq(calls.inspectionId, inspectionId), sql`${calls.pendingCents} > 0`))
		.limit(1)
	// unresolved usage stops the next stage
	if (pending) {
		await pauseInspectionProvider(inspectionId, "unconfirmed")
	}
}
