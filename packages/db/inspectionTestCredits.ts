import { and, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm"
import { db } from "./index"
import { inspectionFindings } from "./schema/inspections"

// Mark legacy encrypted proofs in short transactions, including writes from a previous worker.
export async function backfillInspectionTestCredits(): Promise<void> {
	const { id, securityProof, hasCreditedTests, updatedAt } = inspectionFindings
	let afterId: string | undefined
	while (true) {
		const batch = await db.transaction(async (transaction) => {
			// Lock the proof until its flag has been recorded.
			const rows = await transaction
				.select({ id, securityProof })
				.from(inspectionFindings)
				.where(and(isNull(hasCreditedTests), isNotNull(securityProof), afterId ? gt(id, afterId) : undefined))
				.orderBy(id)
				.limit(100)
				.for("update")
			// Stop at the end of the unmarked rows.
			if (!rows.length) {
				return rows
			}
			// Preserve the original update time.
			const credited = rows.filter((row) => row.securityProof?.behavior?.creditedTests?.length).map((row) => row.id)
			await transaction
				.update(inspectionFindings)
				.set({ hasCreditedTests: sql`${id}=any(${sql.param(credited)}::text[])`, updatedAt: sql`${updatedAt}` })
				.where(
					inArray(
						id,
						rows.map((row) => row.id),
					),
				)
			// Return the batch boundary only after a successful update.
			return rows
		})
		// Resume after the last committed ID.
		if (batch.length < 100) {
			return
		}
		afterId = batch.at(-1)?.id
	}
}
