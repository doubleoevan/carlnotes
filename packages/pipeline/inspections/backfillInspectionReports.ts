// Restore the December reports under the same Topic lock as a live comparison.
import { toChunks } from "@carlnotes/contracts/arrays"
import { db } from "@carlnotes/db"
import { inspectionSteps, inspections } from "@carlnotes/db/schema/inspections"
import { clearStatusReads } from "@carlnotes/db/statusReadCaches"
import { clearVisitorPagesOfTopic } from "@carlnotes/db/visitorPageCaches"
import { and, desc, eq, gte, inArray, isNull, lt, or, sql } from "drizzle-orm"
import { recoverInspectionReports } from "./recoverInspectionReports"

// Bound archive memory and the time under one Topic lock.
const REPORT_RECOVERY_BATCH_SIZE = 10

const shouldApplyChanges = Bun.argv.includes("--apply")
const shouldQueueProductionMedia = Bun.env.DOPPLER_CONFIG === "prd" && Bun.argv.includes("--media")
const refreshedTopicIds = new Set<string>()
const needsEvidence = sql`${inspections.recoveryMetrics}->>'reportEvidencePending'='1'`
const needsDeliveryOrEvidence = and(
	sql`${inspections.recoveryMetrics}->>'reportBackfill'='1'`,
	or(
		needsEvidence,
		isNull(sql`${inspections.recoveryMetrics}->>'reportCacheRefreshed'`),
		shouldQueueProductionMedia ? isNull(sql`${inspections.recoveryMetrics}->>'reportMediaQueued'`) : undefined,
	),
)

// Retry only missing reports and backfills with pending evidence or delivery.
const inspectionRows = await db
	.select({
		id: inspections.id,
		topicId: inspections.topicId,
		commitSha: inspections.commitSha,
		startedAt: inspections.startedAt,
		kind: inspections.inspectionKind,
		status: inspections.status,
		reason: inspections.failureReason,
		card: inspections.reportCard,
		needsEvidence: sql<boolean>`coalesce(${needsEvidence}, false)`,
		cost: inspections.cost,
		customerCents: inspections.customerModelCents,
		lines: inspections.inspectedLineCount,
	})
	.from(inspections)
	.where(
		and(
			gte(inspections.startedAt, new Date("2026-12-01T00:00:00Z")),
			lt(inspections.startedAt, new Date("2026-12-19T00:00:00Z")),
			inArray(inspections.status, ["succeeded", "failed"]),
			or(isNull(inspections.reportCard), needsDeliveryOrEvidence),
		),
	)
	.orderBy(desc(sql`${inspections.id} like 'd00927a4%'`), desc(inspections.startedAt))

export type ReportRow = (typeof inspectionRows)[number]

// Share one Topic lock per batch without changing the recovery order within a Topic.
let errorCount = 0
for (const [topicId, rows] of Map.groupBy(inspectionRows, (row) => row.topicId ?? "")) {
	for (const batch of toChunks(rows, REPORT_RECOVERY_BATCH_SIZE)) {
		const results = await recoverInspectionReports(topicId, batch, {
			apply: shouldApplyChanges,
			queueMedia: shouldQueueProductionMedia,
		})
		const deliveryIds = batch.flatMap(({ id }) => {
			const result = results.get(id)
			return result && "score" in result ? [id] : []
		})
		// Refresh delivery only for committed or previously published reports.
		let media: string | undefined
		try {
			if (deliveryIds.length) {
				media = await queueRecoveredReportDelivery(deliveryIds, topicId)
			}
		} catch (error) {
			// Log the delivery failure for each report in this batch.
			for (const id of deliveryIds) {
				results.set(id, { error })
			}
		}
		// Keep the deployment log and exit status per Inspection.
		for (const row of batch) {
			const result = results.get(row.id)
			if (!result || "error" in result) {
				reportRecoveryFailure(row, result?.error)
				errorCount++
			} else {
				// Include delivery only when a report was available.
				console.log(JSON.stringify({ ...reportFields(row), ...result, media: "score" in result ? media : undefined }))
			}
		}
	}
}
process.exit(errorCount ? 1 : 0)

function reportFields({ id, kind, status, cost, customerCents }: ReportRow) {
	return { id, kind, status, cost: Number(cost) + customerCents / 100 }
}

// Exclude paths and credentials from deployment logs.
function reportRecoveryFailure(row: ReportRow, error: unknown) {
	console.error(
		JSON.stringify({
			...reportFields(row),
			error: error instanceof Error ? error.name : "unknown",
			code: (error as { cause?: { code?: string } } | null)?.cause?.code,
		}),
	)
}

// Check delivery on retries too, including a crash between the report transaction and the Temporal start.
async function queueRecoveredReportDelivery(inspectionIds: string[], topicId: string): Promise<string> {
	if (!shouldApplyChanges) {
		return "preview"
	}
	// Refresh each affected Topic once and retry failures on the next migration.
	if (!refreshedTopicIds.has(topicId)) {
		await clearStatusReads("inspection", topicId)
		await clearVisitorPagesOfTopic(topicId)
		refreshedTopicIds.add(topicId)
	}
	// Let only a worker that understands stored narration submit the production jobs.
	await db.transaction(async (transaction) => {
		// Track queue submission independently so a cache-only repair remains eligible.
		const refreshed = shouldQueueProductionMedia
			? { reportCacheRefreshed: 1, reportMediaQueued: 1 }
			: { reportCacheRefreshed: 1 }
		const deliveries = await transaction
			.update(inspections)
			.set({
				recoveryMetrics: sql`coalesce(${inspections.recoveryMetrics},'{}'::jsonb) || ${JSON.stringify(refreshed)}::jsonb`,
				updatedAt: sql`${inspections.updatedAt}`,
			})
			.where(and(inArray(inspections.id, inspectionIds), eq(inspections.topicId, topicId)))
			.returning({ inspectionId: inspections.id, metrics: inspections.recoveryMetrics })
		// A repaired report replaces the playable edition. A first delivery fills only missing media.
		if (shouldQueueProductionMedia && deliveries.length) {
			const steps = deliveries.map(({ inspectionId, metrics }) => {
				const replaceInterim = metrics?.reportEvidenceRestored === 1
				const stepKey = replaceInterim ? "interrupted-report" : "report-media-pending"
				return { inspectionId, topicId, stepKey, revision: 0, payload: { replaceInterim } }
			})
			// Let the worker own recording once the markers commit.
			await transaction
				.insert(inspectionSteps)
				.values(steps)
				.onConflictDoUpdate({
					target: [inspectionSteps.inspectionId, inspectionSteps.stepKey],
					set: { payload: sql`excluded.payload` },
				})
		}
	})
	return shouldQueueProductionMedia ? "pending worker sweep" : "skipped"
}
