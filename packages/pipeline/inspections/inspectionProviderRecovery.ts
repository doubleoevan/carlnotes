import { toInspectionWorkflowId } from "@carlnotes/contracts/inspectionWork"
import { db } from "@carlnotes/db"
import { customerInspectionGrant, loadInspectionPayer } from "@carlnotes/db/inspectionBillingPin"
import { hasPendingInspectionScript } from "@carlnotes/db/inspectionExecution"
import { hasInspectionPlan } from "@carlnotes/db/inspectionPlan"
import {
	inspectionConnections as connections,
	githubRepositoryGrants as grants,
	inspectionRepositories,
} from "@carlnotes/db/schema/inspectionRepositories"
import { inspectionModelCalls as calls, inspections } from "@carlnotes/db/schema/inspections"
import { releaseUserSpendReservation } from "@carlnotes/models/spendReservations"
import { retryOperation } from "@carlnotes/server/inspectionRetry"
import { reportError } from "@carlnotes/server/monitoring"
import { and, eq, isNotNull, isNull, or, sql } from "drizzle-orm"
import { readWorkflowStatus } from "../temporalClient"
import { changeInspectionConnection } from "./inspectionConnection"
import { sendInspectionRepositoryNotice } from "./inspectionRepositoryPause"
import { restartInspection } from "./restartInspection"

/**
 * Preserves the paused read and sends the owner a single provider notice.
 */
export async function preserveProviderCheckpoint(inspectionId: string, keepReservation = false): Promise<boolean> {
	const [run] = await db
		.select({
			billedUserId: inspections.billedUserId,
			topicId: inspections.topicId,
			reason: inspections.providerPause,
			pausedAt: inspections.providerPausedAt,
		})
		.from(inspections)
		.where(
			and(
				eq(inspections.id, inspectionId),
				eq(inspections.status, "running"),
				eq(inspections.inspectionPayer, "customer"),
				isNotNull(inspections.providerPause),
			),
		)
	if (!run?.topicId || !run.reason || !run.pausedAt) {
		if (keepReservation) {
			await notifyPlatformOutage(inspectionId)
		}
		return false
	}
	// Release only a legacy hold that no active workflow will renew.
	if (!keepReservation) {
		await retryOperation({
			boundary: "reservation",
			operation: "release",
			run: () =>
				releaseUserSpendReservation({ userId: run.billedUserId, reservationId: toInspectionWorkflowId(inspectionId) }),
		})
	}
	await sendInspectionRepositoryNotice({
		topicId: run.topicId,
		githubOwner: "selected",
		githubName: "repository",
		deliveryId: `${inspectionId}/provider`,
		notice: { noticeKind: "providerPaused", reason: run.reason },
	})
	return true
}

// Send one notice during an outage on a platform route.
async function notifyPlatformOutage(inspectionId: string): Promise<void> {
	const [row] = await db
		.select({ topicId: inspections.topicId })
		.from(inspections)
		.where(
			and(
				eq(inspections.id, inspectionId),
				eq(inspections.status, "running"),
				eq(inspections.inspectionPayer, "platform"),
			),
		)
	if (row?.topicId) {
		await sendInspectionRepositoryNotice({
			topicId: row.topicId,
			githubOwner: "selected",
			githubName: "repository",
			deliveryId: `${inspectionId}/provider`,
			notice: { noticeKind: "providerPaused", reason: "rate", platform: true },
		})
	}
}

/**
 * Verifies the original connection before clearing a provider pause.
 */
export async function retryPausedProvider(inspectionId: string, outageWaitMs?: number): Promise<void> {
	if (outageWaitMs) {
		await verifyPausedProvider(inspectionId)
	}
}

/** Recheck the pinned grant for a retrying Inspection or a pending recording. */
export async function verifyPausedProvider(inspectionId: string): Promise<void> {
	// Apply the repository and receipt checks before probing the provider.
	const [pausedInspection] = await verifiedPauses(inspectionId)
	if (!pausedInspection?.pausedAt || !pausedInspection.reason) {
		return
	}
	// Renew expired evidence through the same version-checked connection as the scheduled refresh.
	if (
		pausedInspection.isConnectionStale ||
		!pausedInspection.checkedAt ||
		Date.now() - pausedInspection.checkedAt.getTime() >= 86400000
	) {
		const refreshed = await changeInspectionConnection(
			pausedInspection.billedUserId,
			{ action: "refresh", version: pausedInspection.connectionVersion },
			AbortSignal.timeout(30000),
		).then(
			() => true,
			() => false,
		)
		if (!refreshed) {
			return
		}
	}
	// Require the original grant. Late scripts recheck monthly funds when reserving each dispatch.
	const providerGrant = await verifiedProviderGrant(pausedInspection)
	if (!providerGrant) {
		return
	}
	// Require the hold to remain settled through the conditional update.
	await db
		.update(inspections)
		.set({ providerPause: null, providerPausedAt: null, credentialVersion: providerGrant.version })
		.where(
			and(
				eq(inspections.id, inspectionId),
				or(eq(inspections.status, "running"), hasPendingInspectionScript),
				eq(inspections.providerPausedAt, pausedInspection.pausedAt),
				eq(inspections.providerPause, pausedInspection.reason),
				noPendingCharges,
			),
		)
}

const noPendingCharges = sql`not exists(select 1 from ${calls} where ${calls.inspectionId}=${inspections.id} and ${calls.pendingCents}>0)`
const pauseFields = {
	checkedAt: connections.checkedAt,
	isConnectionStale: connections.stale,
	connectionVersion: connections.version,
	inspectionId: inspections.id,
	billedUserId: inspections.billedUserId,
	stage: inspections.stage,
	cost: inspections.cost,
	customerHoldCents: inspections.customerHoldCents,
	status: inspections.status,
	findingBudgetCents: inspections.findingBudgetCents,
	readEstimateCents: inspections.readEstimateCents,
	inspectionKind: inspections.inspectionKind,
	modelId: inspections.providerModelId,
	provider: inspections.provider,
	pausedAt: inspections.providerPausedAt,
	reason: inspections.providerPause,
	repositoryId: inspectionRepositories.githubRepositoryId,
}
async function verifiedPauses(
	inspectionId?: string,
): Promise<{ [K in keyof typeof pauseFields]: import("drizzle-orm").GetColumnData<(typeof pauseFields)[K]> }[]> {
	// Require a fresh connection check for a legacy restart. Active workflows probe the same provider.
	return db
		.select(pauseFields)
		.from(inspections)
		.innerJoin(connections, eq(connections.ownerId, inspections.billedUserId))
		.innerJoin(
			inspectionRepositories,
			and(
				eq(inspectionRepositories.topicId, inspections.topicId),
				eq(inspectionRepositories.ownerId, inspections.billedUserId),
			),
		)
		.leftJoin(
			grants,
			and(
				eq(grants.id, inspectionRepositories.githubGrantId),
				eq(grants.ownerId, inspectionRepositories.ownerId),
				eq(grants.githubRepositoryId, inspectionRepositories.githubRepositoryId),
				isNull(grants.revokedAt),
			),
		)
		.where(
			and(
				inspectionId
					? or(eq(inspections.status, "running"), hasPendingInspectionScript)
					: eq(inspections.status, "running"),
				eq(inspections.inspectionPayer, "customer"),
				isNotNull(inspections.providerPause),
				inspectionId ? eq(inspections.id, inspectionId) : isNull(inspections.progressRevision),
				isNull(inspectionRepositories.pauseReason),
				or(
					and(isNull(inspectionRepositories.githubGrantId), eq(inspectionRepositories.repositoryVisibility, "public")),
					isNotNull(grants.id),
				),
				inspectionId ? eq(connections.provider, inspections.provider) : eq(connections.stale, false),
				inspectionId
					? undefined
					: or(
							eq(inspections.providerPause, "unconfirmed"),
							sql`${connections.checkedAt} > ${inspections.providerPausedAt}`,
						),
				noPendingCharges,
			),
		)
}

type PausedRun = Awaited<ReturnType<typeof verifiedPauses>>[number]
async function verifiedProviderGrant(
	pausedInspection: PausedRun,
): Promise<Awaited<ReturnType<typeof customerInspectionGrant>> | undefined> {
	const { billedUserId, repositoryId, pausedAt, reason, inspectionKind, modelId: pinnedModelId } = pausedInspection
	// Charge a pending script against the current grant after the read releases its hold.
	const isScriptPending = pausedInspection.status === "succeeded" && pausedInspection.stage === "done"
	if (
		!pausedAt ||
		!reason ||
		(!isScriptPending && !pausedInspection.customerHoldCents) ||
		(await loadInspectionPayer(billedUserId)) !== "customer" ||
		!(await hasInspectionPlan(billedUserId, "execution", repositoryId, { inspectionKind, pinnedModelId }))
	) {
		// leave ineligible runs paused
		return
	}
	// verify the current grant of the model that the paused Inspection started with
	const grant = await customerInspectionGrant(billedUserId, db, inspectionKind, { pinnedModelId })
	if (
		!grant ||
		grant.modelId !== pinnedModelId ||
		grant.credential.provider !== pausedInspection.provider ||
		(!isScriptPending && grant.monthlyLimitCents < pausedInspection.customerHoldCents)
	) {
		// skip a changed grant
		return
	}
	return grant
}
// Resume a legacy execution only after the connection was verified.
async function resumeVerifiedRun(pausedInspection: PausedRun): Promise<void> {
	const { inspectionId, pausedAt, reason } = pausedInspection
	const providerGrant = await verifiedProviderGrant(pausedInspection)
	if (!providerGrant || !pausedAt || !reason) {
		return
	}
	// Avoid restarting an active workflow.
	if ((await readWorkflowStatus(toInspectionWorkflowId(inspectionId))) === "RUNNING") {
		return
	}
	// Claim only the verified interruption. Never restore an old key after rotation or release a new interruption.
	const [claimed] = await db
		.update(inspections)
		.set({
			credentialVersion: providerGrant.version,
			providerPause: null,
			providerPausedAt: null,
			restartedAt: new Date(),
		})
		.where(
			and(
				eq(inspections.id, inspectionId),
				eq(inspections.status, "running"),
				eq(inspections.providerPausedAt, pausedAt),
				eq(inspections.providerPause, reason),
			),
		)
		.returning({ id: inspections.id })
	// stop if another process claimed the run
	if (!claimed) {
		return
	}
	try {
		// attempt the restart
		if ((await restartInspection(pausedInspection)) === "restarted") {
			return
		}
	} catch (error) {
		// check whether the workflow started despite the error
		if ((await readWorkflowStatus(toInspectionWorkflowId(inspectionId))) === "RUNNING") {
			return
		}
		// restore the pause before propagating failure
		await restorePause(pausedInspection)
		throw error
	}
	await restorePause(pausedInspection)
}

async function restorePause(run: PausedRun): Promise<void> {
	await db
		.update(inspections)
		.set({ providerPause: run.reason, providerPausedAt: run.pausedAt })
		.where(
			and(eq(inspections.id, run.inspectionId), eq(inspections.status, "running"), isNull(inspections.providerPause)),
		)
}

export async function resumeProviderInspections(signal: AbortSignal): Promise<void> {
	// load verified paused runs
	const runs = await verifiedPauses()
	if (!runs.length) {
		return
	}
	for (const run of runs) {
		// honor cancellation between restarts
		signal.throwIfAborted()
		try {
			await resumeVerifiedRun(run)
		} catch {
			// report an individual restart failure
			reportError(new Error("Inspection provider recovery failed"), "inspection", { inspectionId: run.inspectionId })
		}
	}
}
