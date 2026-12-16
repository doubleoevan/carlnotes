// Both windows are published and withdrawn under the same ordered row locks.
import type { DashboardSeries } from "@carlnotes/contracts/dashboards"
import type { PlatformDashboardSelection, PlatformDashboardWindow } from "@carlnotes/contracts/platformDashboard"
import { eq, sql } from "drizzle-orm"
import { readDashboardAiSummary } from "./dashboardSnapshotRows"
import { type DbTransaction, db } from "./index"
import { platformDashboardSnapshots as snapshots } from "./schema/dashboards"

/** Locks the durable day and week rows in a consistent order before comparing their generations. */
export async function lockPlatformDashboardSnapshots(transaction: DbTransaction) {
	await transaction
		.insert(snapshots)
		.values([{ window: "day" }, { window: "week" }])
		.onConflictDoNothing()
	return transaction
		.select({
			window: snapshots.window,
			generation: snapshots.generation,
			day: snapshots.day,
			contentHash: snapshots.contentHash,
			aiSummaryInputHash: snapshots.aiSummaryInputHash,
			aiSummary: snapshots.aiSummary,
		})
		.from(snapshots)
		.orderBy(snapshots.window)
		.for("update")
}

/** A withdrawal already cleared affected rows in the source transaction. A publication keeps their data. */
export async function invalidatePlatformDashboardSnapshots(withdraw: boolean) {
	return db.transaction(async (transaction) => {
		// lock the affected dashboard windows
		const rows = await lockPlatformDashboardSnapshots(transaction)
		if (withdraw) {
			return rows.map(({ window, contentHash }) => ({ window, withdrawn: contentHash === null }))
		}
		// advance each snapshot generation
		const updated = await transaction
			.update(snapshots)
			.set({ generation: sql`${snapshots.generation}+1` })
			.returning({ window: snapshots.window })
		return updated.map(({ window }) => ({ window, withdrawn: false }))
	})
}

/** Reads only the selected series alongside the scalar fields, in one query. */
export async function readPlatformDashboardSnapshot(
	window: PlatformDashboardWindow,
	selection: PlatformDashboardSelection,
) {
	const [row] = await db
		.select({
			summary: snapshots.summary,
			aiSummary: snapshots.aiSummary,
			contentHash: snapshots.contentHash,
			series: sql<DashboardSeries | null>`${snapshots.series} -> ${selection}::text`,
		})
		.from(snapshots)
		.where(eq(snapshots.window, window))
	return row && { ...row, ...readDashboardAiSummary(row.aiSummary, selection, "topic") }
}

/** The page read checks its cached version and AI summary against the current window. */
export async function readPlatformDashboardRevision(window: PlatformDashboardWindow) {
	const [row] = await db
		.select({ contentHash: snapshots.contentHash, aiSummary: snapshots.aiSummary })
		.from(snapshots)
		.where(eq(snapshots.window, window))
	return { version: row?.contentHash ?? "empty", ...readDashboardAiSummary(row?.aiSummary, "topic", "topic") }
}
