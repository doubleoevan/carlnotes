// Both windows are published and withdrawn under the same ordered row locks.
import type { DashboardSeries } from "@carlnotes/contracts/dashboards"
import type { PlatformDashboardSelection, PlatformDashboardWindow } from "@carlnotes/contracts/platformDashboard"
import { eq, sql } from "drizzle-orm"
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
			paragraphInputHash: snapshots.paragraphInputHash,
			hasParagraph: sql<boolean>`${snapshots.paragraph} is not null`,
		})
		.from(snapshots)
		.orderBy(snapshots.window)
		.for("update")
}

/** A withdrawal already cleared affected rows in the source transaction. A publication keeps their data. */
export async function invalidatePlatformDashboardSnapshots(withdraw: boolean) {
	return db.transaction(async (transaction) => {
		const rows = await lockPlatformDashboardSnapshots(transaction)
		if (withdraw) {
			return rows.map(({ window, contentHash }) => ({ window, withdrawn: contentHash === null }))
		}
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
			paragraph: snapshots.paragraph,
			contentHash: snapshots.contentHash,
			series: sql<DashboardSeries | null>`${snapshots.series} -> ${selection}::text`,
		})
		.from(snapshots)
		.where(eq(snapshots.window, window))
	return row
}

/** The page read checks its cached version and paragraph against the current window. */
export async function readPlatformDashboardRevision(window: PlatformDashboardWindow) {
	const [row] = await db
		.select({ contentHash: snapshots.contentHash, paragraph: snapshots.paragraph })
		.from(snapshots)
		.where(eq(snapshots.window, window))
	return { version: row?.contentHash ?? "empty", paragraph: row?.paragraph ?? null }
}
