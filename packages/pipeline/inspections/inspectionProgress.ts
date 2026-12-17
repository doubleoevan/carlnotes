import type { InspectionGap } from "@carlnotes/contracts/inspections"
import { toInspectionWorkflowId } from "@carlnotes/contracts/inspectionWork"
import { db } from "@carlnotes/db"
import { pinnedModulePaths } from "@carlnotes/db/inspectionMetadata"
import { settleInspectionAttempt } from "@carlnotes/db/inspectionModelCalls"
import { inspectionReportedFindings, inspectionSteps, inspections } from "@carlnotes/db/schema/inspections"
import { pendingStepReceipt, unsettledInspectionDollars } from "@carlnotes/models/inspectionModelCalls"
import { replaceUserSpendReservation } from "@carlnotes/models/spendReservations"
import { retryOperation } from "@carlnotes/server/inspectionRetry"
import { and, desc, eq, lt, sql } from "drizzle-orm"
import type { InspectionCheckpoint, StoredCheckpointOptions } from "./inspectionCheckpoint"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

/** Combines numeric activity observations without exposing private evidence. */
export async function saveInspectionRecoveryMetrics(
	inspectionId: string,
	metrics: Record<string, number>,
	activityAttemptKey: string,
): Promise<void> {
	await db.transaction(async (transaction) => {
		// merge independent boundaries under the row lock
		const [inspectionRow] = await transaction
			.select({ topicId: inspections.topicId, metrics: inspections.recoveryMetrics })
			.from(inspections)
			.where(eq(inspections.id, inspectionId))
			.for("update")
		if (!inspectionRow?.topicId) {
			return
		}
		// fence retries of an ambiguous transaction acknowledgement.
		const [metricsClaim] = await transaction
			.insert(inspectionSteps)
			.values({
				topicId: inspectionRow.topicId,
				inspectionId,
				revision: 0,
				stepKey: `metrics:${activityAttemptKey}`,
				payload: true,
			})
			.onConflictDoNothing()
			.returning({ key: inspectionSteps.stepKey })
		// ignore a replayed observation.
		if (!metricsClaim) {
			return
		}
		const combinedMetrics = mergeInspectionRecoveryMetrics(inspectionRow.metrics, metrics)
		// leave the activity timestamp unchanged.
		await transaction
			.update(inspections)
			.set({ recoveryMetrics: combinedMetrics, updatedAt: sql`${inspections.updatedAt}` })
			.where(eq(inspections.id, inspectionId))
	})
}

/** Records the missing part once without altering the last complete baseline. */
export async function recordInspectionGap(inspectionId: string, gap: InspectionGap): Promise<void> {
	await db.transaction(async (transaction) => {
		// serialize independent failures and leave already published results intact
		const [inspectionRow] = await transaction
			.select({ gaps: inspections.reportGaps })
			.from(inspections)
			.where(and(eq(inspections.id, inspectionId), eq(inspections.status, "running")))
			.for("update")
		if (!inspectionRow) {
			return
		}
		// merge the reason with previously recorded omissions.
		const gaps = mergeInspectionGaps(inspectionRow.gaps, [gap])
		// write only to the locked running Inspection.
		await transaction.update(inspections).set({ reportGaps: gaps }).where(eq(inspections.id, inspectionId))
	})
}

/** Combines omitted items by reason without duplicating a path. */
export function mergeInspectionGaps(
	stored: InspectionGap[] | null | undefined,
	additions: InspectionGap[] = [],
): InspectionGap[] | null {
	const gaps = stored ?? []
	for (const gap of additions) {
		// combine items under one reason.
		const match = gaps.find((item) => item.reason === gap.reason)
		if (!match) {
			gaps.push(gap)
		} else if (gap.items) {
			match.items = [...new Set([...(match.items ?? []), ...gap.items])]
		}
	}
	// keep gap-free reports distinguishable in SQL.
	return gaps.length ? gaps : null
}

/** Rebuilds progress from the latest cursor and all accepted fingerprints. */
export async function readInspectionProgress(
	inspectionId: string,
	topicId: string,
): Promise<InspectionCheckpoint | null> {
	// Read both private tables at the same revision even if a worker commits between queries.
	return db.transaction(
		async (transaction) => {
			// read the committed cursor independently of the resume cache
			const [step] = await transaction
				.select({ payload: inspectionSteps.payload })
				.from(inspectionSteps)
				.where(
					and(
						eq(inspectionSteps.topicId, topicId),
						eq(inspectionSteps.inspectionId, inspectionId),
						eq(inspectionSteps.stepKey, "cursor"),
					),
				)
			if (!step?.payload) {
				return null
			}
			// combine the cursor with every committed fingerprint.
			const checkpoint = step.payload as InspectionCheckpoint
			const storedFindings = await transaction
				.select({ payload: inspectionReportedFindings.payload })
				.from(inspectionReportedFindings)
				.where(
					and(
						eq(inspectionReportedFindings.inspectionId, inspectionId),
						eq(inspectionReportedFindings.topicId, topicId),
					),
				)
				.orderBy(inspectionReportedFindings.revision, inspectionReportedFindings.fingerprint)
			// restore accepted findings from the committed rows
			checkpoint.pass.findings = storedFindings.map((findingRow) => findingRow.payload as VerifiedInspectionFinding)
			return checkpoint
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	)
}

type InspectionProgressCommitOptions = {
	changedInspectionFindings?: VerifiedInspectionFinding[]
	options: StoredCheckpointOptions
	previous: number
	checkpoint: InspectionCheckpoint
	dollars: number
}

/** Accepts a step, including its provider receipt, in a single transaction. */
export function commitInspectionProgress(input: InspectionProgressCommitOptions): Promise<number> {
	return prepareInspectionProgressCommit(input)()
}

// Capture a single settlement identity while still inside the model turn.
export function prepareInspectionProgressCommit({
	options,
	previous: previousRevision,
	checkpoint,
	dollars,
	changedInspectionFindings,
}: InspectionProgressCommitOptions): () => Promise<number> {
	// bind an ambiguous retry to the same revision and logical receipt
	const {
		topicId,
		charge: { inspectionId, ownerId, reservedCents },
	} = options
	const receipt = pendingStepReceipt()
	const debitDollars = receipt ? dollars : unsettledInspectionDollars(dollars)
	const revision = previousRevision + 1
	const stepKey = `step:${revision}`
	// Keep the active turn in the encrypted cursor until the subject closes. A lost upload cannot replay paid work.
	const { findings: inspectionFindings, ...passMetadata } = checkpoint.pass
	const payload = { ...checkpoint, inspectionId, revision, pass: { ...passMetadata, findings: [] } }
	const commitToken = crypto.randomUUID()

	return async () => {
		// lock the generation before accepting any evidence
		const totalCostDollars = await db.transaction(async (transaction) => {
			const [inspectionRow] = await transaction
				.select({ revision: inspections.progressRevision, cost: inspections.cost, payer: inspections.inspectionPayer })
				.from(inspections)
				.where(
					and(eq(inspections.id, inspectionId), eq(inspections.topicId, topicId), eq(inspections.status, "running")),
				)
				.for("update")
			// reject superseded attempts before accepting a debit.
			if (!inspectionRow) {
				throw new Error("Inspection already ended")
			}
			if (inspectionRow.revision !== previousRevision) {
				return readCommittedCostDollars(transaction, inspectionId, stepKey, commitToken, inspectionRow.cost)
			}
			// Admit a paid step only once even when two dispatch ids share an invoice.
			const cost = await toInspectionStepCost(transaction, receipt, debitDollars)
			// record the receipt and update only the current recovery cursor.
			await transaction.insert(inspectionSteps).values({
				inspectionId,
				topicId,
				stepKey,
				revision,
				cost,
				payload: { token: commitToken, step: passMetadata.step },
			})
			// Advance the cursor in the same transaction as the receipt.
			await transaction
				.insert(inspectionSteps)
				.values({ inspectionId, topicId, stepKey: "cursor", revision, payload })
				.onConflictDoUpdate({
					target: [inspectionSteps.inspectionId, inspectionSteps.stepKey],
					set: { revision, payload },
				})

			await saveReportedInspectionFindings(
				transaction,
				inspectionId,
				topicId,
				revision,
				changedInspectionFindings ?? inspectionFindings,
			)
			// apply the platform debit alongside the saved findings
			const [updatedInspection] = await transaction
				.update(inspections)
				.set({
					progressRevision: revision,
					outageStartedAt: passMetadata.outagePausedAt ? sql`coalesce(${inspections.outageStartedAt},now())` : null,
					findingUsage: passMetadata.usage,
					isPassStoppedAtBudget: passMetadata.ending?.status === "stoppedAtBudget",
					cost: inspectionRow.payer === "platform" ? sql`${inspections.cost}+${cost}` : undefined,
				})
				.where(eq(inspections.id, inspectionId))
				.returning({ cost: inspections.cost })
			return Number(updatedInspection?.cost ?? inspectionRow.cost)
		})

		// reconcile the external hold from the committed amount
		if (dollars > 0 && reservedCents > 0) {
			await retryOperation({
				boundary: "reservation",
				operation: "replace",
				run: () =>
					replaceUserSpendReservation({
						userId: ownerId,
						kind: "inspection",
						reservationId: toInspectionWorkflowId(inspectionId),
						maxDollars: Math.max(0, reservedCents / 100 - totalCostDollars),
						onlyIfHeld: true,
					}),
			})
		}
		return revision
	}
}

/** Finds the immediate eligible predecessor, including pre-change failed reads. */
export async function findInspectionResumeSource(
	options: StoredCheckpointOptions,
): Promise<typeof inspections.$inferSelect | null> {
	const {
		topicId,
		commitSha,
		inspectionKind,
		modulePaths,
		charge: { inspectionId, ownerId },
	} = options
	if (!inspectionKind) {
		return null
	}
	// check the current read before looking for a predecessor.
	const [currentInspection] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
	// require every pinned field to match.
	if (currentInspection?.trigger !== "manual" || currentInspection.readMode !== "full") {
		return null
	}
	// restrict resumed work to the same Topic and commit
	if (
		currentInspection.topicId !== topicId ||
		currentInspection.ownerId !== ownerId ||
		currentInspection.commitSha !== commitSha ||
		currentInspection.inspectionKind !== inspectionKind ||
		currentInspection.status !== "running"
	) {
		// reject a caller outside the authorized scope.
		return null
	}

	// never cross an intervening completion, Budget stop or explicit stop
	const [priorSelection] = await db
		.select({ inspection: inspections, paths: pinnedModulePaths })
		.from(inspections)
		.where(
			and(
				eq(inspections.topicId, topicId),
				eq(inspections.ownerId, ownerId),
				eq(inspections.inspectionKind, inspectionKind),
				lt(inspections.startedAt, currentInspection.startedAt),
			),
		)
		.orderBy(desc(inspections.startedAt))
		.limit(1)
	// check the last attempt’s scope and ending.
	const previousInspection = priorSelection?.inspection
	if (
		!previousInspection ||
		previousInspection.commitSha !== commitSha ||
		previousInspection.isPassStoppedAtBudget ||
		previousInspection.failureReason === "stopped" ||
		previousInspection.reportGaps?.some((gap) => gap.reason === "stopped" || gap.reason === "budget")
	) {
		// reject owner stops and Budget stops.
		return null
	}
	if (
		previousInspection.status !== "failed" &&
		(previousInspection.status !== "succeeded" || !previousInspection.reportGaps?.some((gap) => gap.reason !== "size"))
	) {
		return null
	}
	// require compatible access and pricing.
	if (
		previousInspection.githubOwner !== currentInspection.githubOwner ||
		previousInspection.repositoryVisibility !== currentInspection.repositoryVisibility ||
		previousInspection.inspectionPayer !== currentInspection.inspectionPayer ||
		previousInspection.providerModelId !== currentInspection.providerModelId ||
		previousInspection.provider !== currentInspection.provider ||
		previousInspection.credentialVersion !== currentInspection.credentialVersion
	) {
		// Decline any change of payer or credential.
		return null
	}
	// compare the normalized workspace selection.
	if (JSON.stringify(priorSelection?.paths?.toSorted() ?? []) !== JSON.stringify(modulePaths?.toSorted() ?? [])) {
		return null
	}
	return previousInspection
}

async function readCommittedCostDollars(
	transaction: import("@carlnotes/db").DbTransaction,
	inspectionId: string,
	stepKey: string,
	commitToken: string,
	cost: string,
): Promise<number> {
	const [storedStep] = await transaction
		.select({ token: inspectionSteps.payload })
		.from(inspectionSteps)
		.where(and(eq(inspectionSteps.inspectionId, inspectionId), eq(inspectionSteps.stepKey, stepKey)))
	// recognize a replay of this transaction after a lost acknowledgement.
	if ((storedStep?.token as { token?: string })?.token === commitToken) {
		return Number(cost)
	}
	throw new Error("Inspection progress superseded")
}

function mergeInspectionRecoveryMetrics(
	stored: Record<string, number> | null,
	metrics: Record<string, number>,
): Record<string, number> {
	// keep latest and maximum lag separate from sums.
	const combinedMetrics = stored ?? {}
	for (const [key, value] of Object.entries(metrics)) {
		if (key === "checkpointPeakLag" || key === "outageWaitMs") {
			combinedMetrics[key] = Math.max(combinedMetrics[key] ?? 0, value)
		} else if (key === "checkpointLag") {
			combinedMetrics[key] = value
		} else {
			// accumulate counters across completed attempts.
			combinedMetrics[key] = (combinedMetrics[key] ?? 0) + value
		}
	}
	return combinedMetrics
}

/** Describes the saved pass using only identifiers and counts safe for workflow history. */
export function toInspectionPassResult(
	inspectionId: string,
	progress: InspectionCheckpoint | null,
	ending: import("./inspectionCheckpoint").InspectionFindingPassEnding | "outage",
): {
	version: 1
	inspectionId: string
	revision: number
	ending: typeof ending
	step: number
	findingCount: number
	coveredFileCount: number
	remainingDollars: number
} {
	const findingPass = progress?.pass
	const passResult = {
		version: 1 as const,
		inspectionId,
		revision: progress?.revision ?? 0,
		ending,
		step: findingPass?.step ?? 0,
		findingCount: findingPass?.findings.length ?? 0,
		coveredFileCount: findingPass?.coveredPaths?.length ?? 0,
		remainingDollars: Math.max(0, (findingPass?.budgetDollars ?? 0) - (findingPass?.spentDollars ?? 0)),
	}
	// Guard future additions before they can exceed the workflow envelope budget.
	if (Buffer.byteLength(JSON.stringify(passResult)) > 128 * 1024) {
		throw new Error("Inspection result exceeds the workflow payload limit")
	}
	return passResult
}

async function toInspectionStepCost(
	transaction: import("@carlnotes/db").DbTransaction,
	receipt: ReturnType<typeof pendingStepReceipt>,
	debitDollars: number,
): Promise<string> {
	// distinguish the first physical invoice from a duplicate or pending receipt.
	const shouldChargeStep = !receipt || (await settleInspectionAttempt(transaction, receipt)).status === "settled"
	return (shouldChargeStep ? debitDollars : 0).toFixed(6)
}

async function saveReportedInspectionFindings(
	transaction: import("@carlnotes/db").DbTransaction,
	inspectionId: string,
	topicId: string,
	revision: number,
	inspectionFindings: VerifiedInspectionFinding[],
): Promise<void> {
	// keep one encrypted copy per verified fingerprint
	const findingsByFingerprint = new Map(
		inspectionFindings.map((inspectionFinding) => [inspectionFinding.fingerprint, inspectionFinding]),
	)
	const reportedFindingRows = Array.from(findingsByFingerprint, ([fingerprint, payload]) => ({
		inspectionId,
		topicId,
		fingerprint,
		revision,
		payload,
	}))
	for (let offset = 0; offset < reportedFindingRows.length; offset += 100) {
		await transaction
			.insert(inspectionReportedFindings)
			.values(reportedFindingRows.slice(offset, offset + 100))
			.onConflictDoUpdate({
				target: [inspectionReportedFindings.inspectionId, inspectionReportedFindings.fingerprint],
				set: { payload: sql`excluded.payload` },
			})
	}
}
