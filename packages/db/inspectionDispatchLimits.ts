import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { isFindingPassRole, repeatableInspectionCallRoles } from "@carlnotes/contracts/inspectionModelCalls"
import { and, eq, inArray, type SQL, sql } from "drizzle-orm"
import type { DbTransaction } from "./index"
import {
	customerCommittedCents,
	hasPendingInspectionScript,
	inspectionGrant,
	lockInspectionProvider,
	withInspectionReservation,
} from "./inspectionExecution"
import { loadInspectionMediaBilledUserId } from "./inspectionMedia"
import { inspectionModelCalls, inspections } from "./schema/inspections"

/**
 * Returns the linked Inspection ids and depths, stopping at the first repeated id in a malformed chain.
 */
export function inspectionLineage(inspectionId: string): SQL {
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

/** Redirect queued or resumed calls after a retention denial or an exhausted 5.6 retry. */
export class InspectionOpusFallbackRequired extends Error {
	constructor(readonly reason: NonNullable<InspectionModelAttempt["opusFallback"]>) {
		super("Inspection call requires the previous Opus release")
	}
}

export class InspectionLimitError extends Error {}

/** End the finding pass locally without treating refused admission as a provider outage. */
export class InspectionPassClosed extends Error {
	constructor(readonly reason: "budget" | "stopped") {
		super("Inspection finding pass closed")
	}
}

/**
 * Returns a wrapped Budget or Stop refusal without inspecting provider text.
 */
export function closedInspectionPass(error: unknown): InspectionPassClosed | undefined {
	for (let depth = 0; depth < 8 && error instanceof Error; depth++) {
		if (error instanceof InspectionPassClosed) {
			return error
		}
		// Follow wrapped dispatch errors to the original refusal.
		error = error.cause
	}
	return undefined
}
type InspectionFinderBudget = {
	findingBudgetCents: number | null
	committedCents: string | null
	stopRequestedAt: Date | null
	findingEndedAt: Date | null
	stage: string | null
}

function assertFinderOpen(callRole: string, inspectionRow: InspectionFinderBudget): void {
	// Fence dispatch even if a retry finds its already committed reservation.
	const isOutsideFindingStage = inspectionRow.findingBudgetCents !== null && inspectionRow.stage !== "finding"
	if (
		isFindingPassRole(callRole) &&
		(inspectionRow.stopRequestedAt || inspectionRow.findingEndedAt || isOutsideFindingStage)
	) {
		throw new InspectionPassClosed("stopped")
	}
}

// Serialize dispatches within a run, including parallel chapter drafts. Fail closed on mismatched billing.
async function verifyFinderLimit(
	transaction: DbTransaction,
	inspectionId: string,
	inspectionRow: InspectionFinderBudget,
	pendingCents: number,
): Promise<void> {
	if (inspectionRow.findingBudgetCents === null) {
		return
	}
	// Reconstruct existing reservations once for a workflow crossing a deployment.
	let committedCents = inspectionRow.committedCents
	if (committedCents == null) {
		const [priorCommitment] = await transaction
			.select({
				cents: sql<string>`coalesce(sum(coalesce((${inspectionModelCalls.measurement}->>'costDollars')::numeric*100,${inspectionModelCalls.pendingCents})),0)`,
			})
			.from(inspectionModelCalls)
			.where(
				and(
					eq(inspectionModelCalls.inspectionId, inspectionId),
					sql`${inspectionModelCalls.measurement}->>'role' in ('finder','fileRead','analysis')`,
				),
			)
		committedCents = priorCommitment?.cents ?? "0"
	}
	// Leave out the inherited work, because the limit of the Inspection before paid for it.
	const remainingCents = inspectionRow.findingBudgetCents - Number(committedCents)
	// Close the pass if nothing is left, or if the hold of this request doesn't fit.
	if (remainingCents <= 0) {
		throw new InspectionPassClosed("budget")
	}
	if (!Number.isSafeInteger(pendingCents) || pendingCents <= 0 || pendingCents > remainingCents) {
		throw new InspectionPassClosed("budget")
	}
	// Keep comparisons in Postgres at receipt precision. A refused dispatch rolls back its hold.
	const nextCents = sql`${committedCents}::numeric + ${pendingCents}`
	const [authorizedInspection] = await transaction
		.update(inspections)
		.set({ finderCommittedCents: nextCents })
		.where(and(eq(inspections.id, inspectionId), sql`${nextCents} <= ${inspectionRow.findingBudgetCents}`))
		.returning({ id: inspections.id })
	// Close the pass if the exact sum passes the limit.
	if (!authorizedInspection) {
		throw new InspectionPassClosed("budget")
	}
}

/**
 * Reserves one physical attempt against the open pass and its payer before dispatch.
 */
export async function reserveInspectionModelAttempt(
	measurement: InspectionModelAttempt,
	pendingCents: number,
): Promise<void> {
	const { id: modelAttemptId, inspectionId, startedAt, payer: inspectionPayer } = measurement
	await withInspectionReservation(inspectionId, async (transaction) => {
		// Use the same lock order as connection edits and initial reservations.
		const [billedUser] = await transaction
			.select({ id: inspections.billedUserId })
			.from(inspections)
			.where(eq(inspections.id, inspectionId))
		if (inspectionPayer === "customer" && billedUser?.id) {
			await lockInspectionProvider(transaction, billedUser.id)
		}
		// Read the current hold under the billed user's provider lock.
		const [inspectionRow] = await transaction
			.select({
				customerHoldCents: inspections.customerHoldCents,
				findingBudgetCents: inspections.findingBudgetCents,
				committedCents: inspections.finderCommittedCents,
				stopRequestedAt: inspections.stopRequestedAt,
				findingEndedAt: inspections.findingEndedAt,
				revision: inspections.progressRevision,
				parent: inspections.resumedFrom,
				status: inspections.status,
				isScriptPending: hasPendingInspectionScript,
				stage: inspections.stage,
				customerModelCents: inspections.customerModelCents,
				inspectionPayer: inspections.inspectionPayer,
			})
			.from(inspections)
			.where(eq(inspections.id, inspectionId))
			.for("update")
		// Verify the locked payer and the permission for this request.
		if (!inspectionRow || inspectionRow.inspectionPayer !== inspectionPayer) {
			throw new Error("Inspection payer changed")
		}
		assertFinderOpen(measurement.role, inspectionRow)
		await verifyScriptAccess(transaction, measurement, inspectionRow.isScriptPending)
		// Recheck the billed user's route after any wait for another request to finish.
		const providerGrant = await inspectionGrant(inspectionId, transaction)
		assertRetentionRoute(measurement, providerGrant?.requiresOpus55)
		// Reuse a hold only while the pass remains open.
		if (inspectionRow.revision != null) {
			assertOpenDispatch(inspectionRow.status, inspectionRow.stage, measurement.role, inspectionRow.isScriptPending)
			if (await isInspectionDispatchReserved(transaction, measurement, inspectionRow.parent)) {
				return
			}
		}
		// Reserve even a final no-tool turn against the funded ceiling, independent of the finishing hold.
		if (isFindingPassRole(measurement.role)) {
			await verifyFinderLimit(transaction, inspectionId, inspectionRow, pendingCents)
		}
		await verifyAttemptLimit(
			transaction,
			inspectionId,
			inspectionRow,
			pendingCents,
			providerGrant,
			billedUser?.id,
			inspectionRow.isScriptPending,
		)
		// Reserve one dispatch per attempt id.
		const [reservedModelAttempt] = await transaction
			.insert(inspectionModelCalls)
			.values({ id: modelAttemptId, inspectionId, startedAt: new Date(startedAt), measurement, pendingCents })
			.onConflictDoNothing()
			.returning({ id: inspectionModelCalls.id })
		// Refuse a second call on the same attempt.
		if (!reservedModelAttempt) {
			throw new Error("Inspection attempt already reserved")
		}
	})
}

// Admit a 5.5 retention recovery only after the same Inspection recorded the denial.
function assertRetentionRoute(measurement: InspectionModelAttempt, requiresOpus55 = false): void {
	const usesRetentionRoute = measurement.opusFallback === "data_retention" && measurement.modelId === "claude-opus-5-5"
	if (requiresOpus55 && !usesRetentionRoute) {
		throw new InspectionOpusFallbackRequired("data_retention")
	}
	// Refuse a retention override without an earlier denial.
	if (measurement.opusFallback === "data_retention" && !requiresOpus55) {
		throw new Error("Inspection model route changed")
	}
}

// Recheck the original owner's access on every route, including a queued retry.
async function verifyScriptAccess(
	transaction: DbTransaction,
	{ inspectionId, role }: InspectionModelAttempt,
	shouldVerifyPlan: boolean,
): Promise<void> {
	if (role !== "outline" && role !== "chapter") {
		return
	}
	if (!(await loadInspectionMediaBilledUserId(inspectionId, transaction, shouldVerifyPlan))) {
		throw Error("Inspection recording access changed")
	}
}

// Count a metered error as paid work even if the gateway lost the response body. A lost request of the platform never
// counts, because the pass sends it again before its bill is known.
const paidOrCompletedAttempt = sql`((${inspectionModelCalls.measurement}->>'status'='succeeded' or (${inspectionModelCalls.measurement}->>'costDollars')::numeric > 0)
	and not (${inspectionModelCalls.measurement}->>'payer'='platform' and coalesce((${inspectionModelCalls.measurement}->>'isResponseLost')::boolean,false)))`

/**
 * Matches an open request for the findings, their checks or their titles. A request after the report, such as one for the
 * podcast script, has no part in the Inspection that continues this one.
 */
export const isRepeatableRequestOpen = and(
	sql`(${inspectionModelCalls.pendingCents} > 0 or ${inspectionModelCalls.measurement}->>'status'='pending')`,
	inArray(sql`${inspectionModelCalls.measurement}->>'role'`, repeatableInspectionCallRoles),
)

/** Fence an ambiguous dispatch across activity attempts before contacting either payer again. */
async function isInspectionDispatchReserved(
	transaction: DbTransaction,
	measurement: InspectionModelAttempt,
	parentInspectionId: string | null,
): Promise<boolean> {
	// An attempt id is allocated before entering the retrying transaction.
	const { inspectionId, id: modelAttemptId, logicalCallId, role: callRole } = measurement
	const [existingAttempt] = await transaction
		.select({ measurement: inspectionModelCalls.measurement })
		.from(inspectionModelCalls)
		.where(and(eq(inspectionModelCalls.inspectionId, inspectionId), eq(inspectionModelCalls.id, modelAttemptId)))
	// Refuse a settled receipt even if a caller reuses the same id.
	if (existingAttempt) {
		const reservedAttempt = existingAttempt.measurement
		// Reject a retry that changes the identity of an existing reservation.
		if (
			reservedAttempt.status !== "pending" ||
			reservedAttempt.role !== callRole ||
			reservedAttempt.logicalCallId !== logicalCallId
		) {
			throw new Error("Inspection attempt already completed or mismatched")
		}
		// Reuse the original pending hold.
		return true
	}

	// A rerun cannot spend through an outstanding invoice on a predecessor.
	if (parentInspectionId) {
		const [priorAttempt] = await transaction
			.select({ id: inspectionModelCalls.id })
			.from(inspectionModelCalls)
			.innerJoin(inspectionLineage(parentInspectionId), sql`${inspectionModelCalls.inspectionId} = ancestry.id`)
			// Block pending invoices across the chain and completed work for this step.
			.where(sql`((${isRepeatableRequestOpen}) or
               (${paidOrCompletedAttempt} and (
                 (${callRole} in ('finder','fileRead','analysis') and ${inspectionModelCalls.measurement}->>'role' in ('finder','fileRead','analysis') and ${inspectionModelCalls.measurement}->>'step'=${String(measurement.step)})
                 or (${logicalCallId} like 'result:%' and ${inspectionModelCalls.measurement}->>'logicalCallId'=${logicalCallId})
               )))`)
			.limit(1)
		// Reject both outstanding invoices and completed steps.
		if (priorAttempt) {
			throw new Error("Inspection outcome unconfirmed or already committed")
		}
	}
	// Allow only active, distinct siblings from the same invocation of the bounded worker pool.
	// The finding roles share one batch. Guidance and rechecks run beside their own role alone.
	const storedRole = sql`${inspectionModelCalls.measurement}->>'role'`
	const sibling = sql`(((${callRole} in ('finder','fileRead','analysis') and ${storedRole} in ('finder','fileRead','analysis'))
  or (${callRole} in ('guidance','recheck') and ${storedRole}=${callRole}))
 and ${inspectionModelCalls.measurement}->>'parallelGroup'=${measurement.parallelGroup ?? null}::text
 and ${inspectionModelCalls.measurement}->>'logicalCallId'<>${logicalCallId}
 and ${inspectionModelCalls.measurement}->>'durationMs' is null) is true`
	// Permit parallel chapters only within one episode and edition.
	const chapterPattern = "^script:([^:]+)(?::([^:]+):(?:primary|fallback))?:chapter:([0-9]+):[0-9]+$"
	const chapter = callRole === "chapter" && logicalCallId.match(chapterPattern)
	const otherChapter = sql`regexp_match(${inspectionModelCalls.measurement}->>'logicalCallId', ${chapterPattern})`
	// Block outstanding charges for the same chapter across routes and drafts.
	const siblingChapter = chapter
		? sql`(${inspectionModelCalls.measurement}->>'role'='chapter' and ${inspectionModelCalls.measurement}->>'durationMs' is null
			and (${otherChapter})[1]=${chapter[1]} and (${otherChapter})[2] is not distinct from ${chapter[2] ?? null}::text
			and (${otherChapter})[3]<>${chapter[3]}) is true`
		: sql`false`
	// Block an unresolved or previously completed step.
	const priorAttempts = await transaction
		.select({ measurement: inspectionModelCalls.measurement, pendingCents: inspectionModelCalls.pendingCents })
		.from(inspectionModelCalls)
		.where(
			and(
				eq(inspectionModelCalls.inspectionId, inspectionId),
				sql`(
					((${inspectionModelCalls.measurement}->>'status'='pending' or ${inspectionModelCalls.pendingCents}>0) and not (
						${sibling} or ${siblingChapter}
					)) or
					((${callRole} in ('finder','fileRead','analysis') or ${logicalCallId} like 'result:%' or ${logicalCallId} like 'script:%')
						and ${inspectionModelCalls.measurement}->>'logicalCallId'=${logicalCallId}
						and (${paidOrCompletedAttempt} or ${inspectionModelCalls.measurement}->>'stopReason' in ('cyber_refusal','schema_enforcement_failed','data_retention')))
				)`,
			),
		)
		.limit(3)
	// allow at most two rejected primary replies before a terminal receipt
	if (priorAttempts.length && !canRecoverOpusCall(priorAttempts, measurement)) {
		throw new Error("Inspection outcome unconfirmed or already committed")
	}
	return false
}

// authorize only the next model of a confirmed rejection under the same Inspection lock
function canRecoverOpusCall(
	priorAttempts: { measurement: InspectionModelAttempt; pendingCents: number }[],
	request: InspectionModelAttempt,
): boolean {
	if (
		priorAttempts.length > 2 ||
		!priorAttempts.every(
			({ measurement, pendingCents }) =>
				// require a settled response from this exact step
				pendingCents === 0 &&
				measurement.status === "failed" &&
				measurement.costDollars !== null &&
				measurement.logicalCallId === request.logicalCallId &&
				measurement.role === request.role &&
				// reject successful answers, ambiguous gateway errors and failures of the alternate
				measurement.modelId === "claude-opus-5-6" &&
				!measurement.opusFallback &&
				measurement.stopReason &&
				measurement.stopReason !== "refusal",
		)
	) {
		return false
	}
	// Honor an Inspection-wide retention decision even after one settled schema failure.
	if (request.opusFallback === "data_retention") {
		return true
	}
	// a schema retry is the only permitted second call on 5.6
	const hasOnlySchemaFailures = priorAttempts.every((row) => row.measurement.stopReason === "schema_enforcement_failed")
	if (hasOnlySchemaFailures && priorAttempts.length === 1) {
		return request.modelId === "claude-opus-5-6" && !request.opusFallback
	}
	// resume on 5.5 after the second schema rejection or the first eligible refusal
	const reason =
		priorAttempts.find((row) => row.measurement.stopReason !== "schema_enforcement_failed")?.measurement.stopReason ??
		"schema_enforcement_failed"
	if (reason === "refusal") {
		return false
	}
	// redirect stale primary calls before reserving new money
	if (request.modelId === "claude-opus-5-6" && !request.opusFallback) {
		throw new InspectionOpusFallbackRequired(reason)
	}
	return request.modelId === "claude-opus-5-5" && request.opusFallback === reason
}

async function verifyAttemptLimit(
	transaction: DbTransaction,
	inspectionId: string,
	inspectionSpend: { customerHoldCents: number; customerModelCents: number },
	pendingCents: number,
	providerGrant: Awaited<ReturnType<typeof inspectionGrant>>,
	ownerId?: string,
	isScriptPending = false,
): Promise<void> {
	if (providerGrant) {
		const [pendingAttempts] = await transaction
			.select({ cents: sql<number>`coalesce(sum(${inspectionModelCalls.pendingCents}),0)`.mapWith(Number) })
			.from(inspectionModelCalls)
			.where(eq(inspectionModelCalls.inspectionId, inspectionId))
		// Include outstanding requests on this Inspection.
		if (
			!Number.isSafeInteger(pendingCents) ||
			pendingCents <= 0 ||
			// A completed recording releases its hold. Fund late attempts from the locked monthly allowance.
			(!isScriptPending &&
				inspectionSpend.customerModelCents + (pendingAttempts?.cents ?? 0) + pendingCents >
					inspectionSpend.customerHoldCents) ||
			providerGrant.ownerId !== ownerId ||
			// Account for chat reservations against the same owner allowance.
			(await customerCommittedCents(transaction, providerGrant.ownerId)) + (isScriptPending ? pendingCents : 0) >
				providerGrant.monthlyLimitCents
		) {
			throw new InspectionLimitError("Inspection model limit reached")
		}
	}
}

function assertOpenDispatch(
	inspectionStatus: string,
	inspectionStage: string,
	callRole: string,
	isScriptPending: boolean,
): void {
	if (isScriptPending && (callRole === "outline" || callRole === "chapter")) {
		return
	}
	// Reject late finder work after publication.
	const isEnrichment = ["fieldNotes", "findingTitles", "findingRanks", "outline", "chapter"].includes(callRole)
	if (
		inspectionStatus !== "running" &&
		!(inspectionStatus === "succeeded" && inspectionStage === "recording" && isEnrichment)
	) {
		throw new Error("Inspection already ended")
	}
}
