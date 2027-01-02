import { and, eq, sql } from "drizzle-orm"
import type { DbHandle } from "./index"
import { inspectionChatAttempts } from "./schema/inspectionChat"
import { inspectionModelCalls as calls, inspections } from "./schema/inspections"

// Use the same UTC month for Inspection and chat charges.
const monthStart = sql`date_trunc('month',now(),'UTC')`

function customerCallTotals(handle: DbHandle, ownerId: string) {
	// Round the monthly cost once per Inspection and include older pending charges.
	const totals = handle
		.select({
			inspectionId: calls.inspectionId,
			settled:
				sql`ceil(coalesce(sum((${calls.measurement}->>'costDollars')::numeric) filter(where ${calls.startedAt}>=${monthStart}),0)*100)`.as(
					"settled",
				),
			pending: sql`sum(${calls.pendingCents})`.as("pending"),
		})
		.from(calls)
		.where(and(eq(calls.ownerId, ownerId), sql`(${calls.startedAt}>=${monthStart} or ${calls.pendingCents}>0)`))
		.groupBy(calls.inspectionId)
		.as("call_totals")

	// Keep the payer recorded at the start of each Inspection.
	return handle
		.select({ id: totals.inspectionId, settled: totals.settled, pending: totals.pending, unused: sql`0`.as("unused") })
		.from(totals)
		.innerJoin(inspections, eq(inspections.id, totals.inspectionId))
		.where(and(eq(inspections.billedUserId, ownerId), eq(inspections.inspectionPayer, "customer")))
}

function openCustomerHolds(handle: DbHandle, ownerId: string, replacedId?: string) {
	// Include recording and not-yet-dispatched Inspections even if they have no calls.
	return handle
		.select({
			id: inspections.id,
			settled: sql`0`.as("settled"),
			pending: sql`0`.as("pending"),
			unused: sql`${inspections.customerHoldCents}-${inspections.customerModelCents}`.as("unused"),
		})
		.from(inspections)
		.where(
			and(
				eq(inspections.billedUserId, ownerId),
				sql`${inspections.inspectionPayer}='customer' and ${inspections.customerHoldCents}>0`,
				sql`(${inspections.status}='running' or (${inspections.status}='succeeded' and ${inspections.stage}='recording' and ${inspections.progressRevision} is not null))`,
				sql`${inspections.id} is distinct from ${replacedId ?? null}`,
			),
		)
}

/** Count settled costs and outstanding obligations under the owner's provider lock. */
export async function customerCommittedCents(
	handle: DbHandle,
	ownerId: string,
	inspectionIdForHoldReplacement?: string,
): Promise<number> {
	// Combine the two small sets before comparing pending charges with unused holds.
	const obligations = customerCallTotals(handle, ownerId)
		.unionAll(openCustomerHolds(handle, ownerId, inspectionIdForHoldReplacement))
		.as("obligations")
	const perInspection = handle
		.select({
			cents: sql`sum(${obligations.settled})+greatest(sum(${obligations.pending}),sum(${obligations.unused}))`.as(
				"cents",
			),
		})
		.from(obligations)
		.groupBy(obligations.id)
		.as("per_inspection")

	// Add the per-Inspection amounts to the owner's independent chat costs.
	const [inspectionCommitment] = await handle
		.select({ cents: sql<number>`coalesce(sum(${perInspection.cents}),0)`.mapWith(Number) })
		.from(perInspection)
	// chat holds are independent of the Inspection whose report a member reads
	const [chatCommitment] = await handle
		.select({
			cents:
				sql<number>`coalesce(sum(${inspectionChatAttempts.pendingCents}),0) + ceil(coalesce(sum(${inspectionChatAttempts.costDollars}) filter (where ${inspectionChatAttempts.startedAt} >= ${monthStart}),0)*100)`.mapWith(
					Number,
				),
		})
		.from(inspectionChatAttempts)
		.where(
			and(
				eq(inspectionChatAttempts.ownerId, ownerId),
				sql`(${inspectionChatAttempts.startedAt} >= ${monthStart} or ${inspectionChatAttempts.pendingCents} > 0)`,
			),
		)
	return (inspectionCommitment?.cents ?? 0) + (chatCommitment?.cents ?? 0)
}
