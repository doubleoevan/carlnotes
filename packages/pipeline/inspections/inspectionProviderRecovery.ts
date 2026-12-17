import { toInspectionWorkflowId } from "@carlnotes/contracts/inspectionWork"
import { db } from "@carlnotes/db"
import { hasInspectionPlan } from "@carlnotes/db/authorization"
import { customerInspectionGrant, loadInspectionPayer } from "@carlnotes/db/inspectionExecution"
import {
	inspectionModelCalls as calls,
	inspectionConnections as connections,
	githubRepositoryGrants as grants,
	inspectionRepositories,
	inspections,
} from "@carlnotes/db/schema/inspections"
import { releaseUserSpendReservation } from "@carlnotes/models/spendReservations"
import { retryOperation } from "@carlnotes/server/inspectionRetry"
import { reportError } from "@carlnotes/server/monitoring"
import { and, eq, isNotNull, isNull, or, sql } from "drizzle-orm"
import { readWorkflowStatus } from "../temporalClient"
import { sendInspectionRepositoryNotice } from "./inspectionRepositoryPause"
import { restartInspection } from "./restartInspection"

// An activity retry uses the same delivery id. Leave the snapshot, checkpoint and unresolved model holds intact.
export async function preserveProviderCheckpoint(inspectionId: string): Promise<boolean> {
	const [run] = await db
		.select({
			ownerId: inspections.ownerId,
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
		return false
	}
	await retryOperation({
		boundary: "reservation",
		operation: "release",
		run: () =>
			releaseUserSpendReservation({ userId: run.ownerId, reservationId: toInspectionWorkflowId(inspectionId) }),
	})
	await sendInspectionRepositoryNotice({
		topicId: run.topicId,
		githubOwner: "selected",
		githubName: "repository",
		deliveryId: `${inspectionId}/provider/${run.pausedAt.getTime()}`,
		notice: { noticeKind: "providerPaused", reason: run.reason },
	})
	return true
}

const pauseFields = {
	inspectionId: inspections.id,
	ownerId: inspections.ownerId,
	stage: inspections.stage,
	cost: inspections.cost,
	customerHoldCents: inspections.customerHoldCents,
	findingBudgetCents: inspections.findingBudgetCents,
	inspectionKind: inspections.inspectionKind,
	modelId: inspections.providerModelId,
	provider: inspections.provider,
	pausedAt: inspections.providerPausedAt,
	reason: inspections.providerPause,
	repositoryId: inspectionRepositories.githubRepositoryId,
}
async function verifiedPauses(): Promise<
	{ [K in keyof typeof pauseFields]: import("drizzle-orm").GetColumnData<(typeof pauseFields)[K]> }[]
> {
	// leave durable pauses to the owning workflow and reaper.
	return db
		.select(pauseFields)
		.from(inspections)
		.innerJoin(connections, eq(connections.ownerId, inspections.ownerId))
		.innerJoin(
			inspectionRepositories,
			and(
				eq(inspectionRepositories.topicId, inspections.topicId),
				eq(inspectionRepositories.ownerId, inspections.ownerId),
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
				eq(inspections.status, "running"),
				eq(inspections.inspectionPayer, "customer"),
				isNotNull(inspections.providerPause),
				isNull(inspections.progressRevision),
				isNull(inspectionRepositories.pauseReason),
				or(
					and(isNull(inspectionRepositories.githubGrantId), eq(inspectionRepositories.repositoryVisibility, "public")),
					isNotNull(grants.id),
				),
				eq(connections.stale, false),
				// A verified receipt can clear an interruption without another billable credential probe.
				or(
					eq(inspections.providerPause, "unconfirmed"),
					sql`${connections.checkedAt} > ${inspections.providerPausedAt}`,
				),
				sql`not exists(select 1 from ${calls} where ${calls.inspectionId}=${inspections.id} and ${calls.pendingCents}>0)`,
			),
		)
}

type PausedRun = Awaited<ReturnType<typeof verifiedPauses>>[number]
async function resumeVerifiedRun(run: PausedRun): Promise<void> {
	const { inspectionId, ownerId, repositoryId, pausedAt, reason } = run
	// check whether the paused run can resume
	if (
		!pausedAt ||
		!reason ||
		!run.customerHoldCents ||
		(await loadInspectionPayer(ownerId)) !== "customer" ||
		!(await hasInspectionPlan(ownerId, "execution", repositoryId, run.inspectionKind))
	) {
		// leave ineligible runs paused
		return
	}
	// verify the current grant against the paused run
	const grant = await customerInspectionGrant(ownerId, db, run.inspectionKind)
	if (
		!grant ||
		grant.modelId !== run.modelId ||
		grant.credential.provider !== run.provider ||
		grant.monthlyLimitCents < run.customerHoldCents
	) {
		// skip a changed grant
		return
	}
	// check the workflow before restarting
	if ((await readWorkflowStatus(toInspectionWorkflowId(inspectionId))) === "RUNNING") {
		return
	}
	// Claim only the verified interruption. Never restore an old key after rotation or release a new interruption.
	const [claimed] = await db
		.update(inspections)
		.set({ credentialVersion: grant.version, providerPause: null, providerPausedAt: null, restartedAt: new Date() })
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
		if ((await restartInspection(run)) === "restarted") {
			return
		}
	} catch (error) {
		// check whether the workflow started despite the error
		if ((await readWorkflowStatus(toInspectionWorkflowId(inspectionId))) === "RUNNING") {
			return
		}
		// restore the pause before propagating failure
		await restorePause(run)
		throw error
	}
	await restorePause(run)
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
