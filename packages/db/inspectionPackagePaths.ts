import { inspectionPathExclusion } from "@carlnotes/contracts/inspectionPackageChanges"
import { and, gt, inArray, isNull, sql } from "drizzle-orm"
import { db } from "./index"
import { inspectionFindings } from "./schema/inspections"

/** Apply the package file policy to legacy encrypted paths once, outside page reads. */
export async function backfillPackagePathExclusions(): Promise<void> {
	const { id, filePath, isPackagePathExcluded } = inspectionFindings
	let afterId: string | undefined
	while (true) {
		// Read each encrypted path once and release its lock at the end of the batch.
		const batch = await db.transaction(async (transaction) => {
			const paths = await transaction
				.select({ id, filePath })
				.from(inspectionFindings)
				.where(and(isNull(isPackagePathExcluded), afterId ? gt(id, afterId) : undefined))
				.orderBy(id)
				.limit(500)
				.for("update")
			// Stop when no legacy paths remain.
			if (!paths.length) {
				return paths
			}

			// Save only the decision. A path remains encrypted.
			const excludedIds = paths.filter((path) => inspectionPathExclusion(path.filePath)).map((path) => path.id)
			await transaction
				.update(inspectionFindings)
				.set({ isPackagePathExcluded: sql`${id} = any(${sql.param(excludedIds)}::text[])` })
				.where(
					inArray(
						id,
						paths.map((path) => path.id),
					),
				)
			return paths
		})

		// Resume after the last committed row.
		if (batch.length < 500) {
			return
		}
		afterId = batch.at(-1)?.id
	}
}
