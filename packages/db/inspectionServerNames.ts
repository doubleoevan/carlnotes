import { toChunks } from "@carlnotes/contracts/arrays"
import { and, eq, gt, inArray, isNotNull, notExists } from "drizzle-orm"
import { type DbTransaction, db } from "./index"
import { inspectionFindings, inspectionServerNames } from "./schema/inspections"

type FindingNames = { id: string; privateServerPlaceholders?: Record<string, string> | null }

/** Replace only the maps the comparison changed, in the same transaction as the finding. */
export async function saveInspectionServerNames(
	transaction: DbTransaction,
	findings: FindingNames[],
	isUpdate = false,
): Promise<void> {
	// Clear old names only for explicit replacements, including a null map.
	const changed = findings.filter((finding) => finding.privateServerPlaceholders !== undefined)
	if (isUpdate && changed.length) {
		await transaction.delete(inspectionServerNames).where(
			inArray(
				inspectionServerNames.findingId,
				changed.map((finding) => finding.id),
			),
		)
	}

	// Keep only opaque placeholders in clear text. Encrypt each server or path separately.
	const names = changed.flatMap(({ id, privateServerPlaceholders }) =>
		Object.entries(privateServerPlaceholders ?? {}).map(([placeholder, realName]) => ({
			findingId: id,
			placeholder,
			realName,
		})),
	)
	for (const batch of toChunks(names, 500)) {
		await transaction.insert(inspectionServerNames).values(batch)
	}
}

/** Fill missing lookups on migration without rewriting the original encrypted maps. */
export async function backfillInspectionServerNames(): Promise<void> {
	const { id, privateServerPlaceholders } = inspectionFindings
	let afterId: string | undefined
	while (true) {
		// Lock each page until its lookups commit so a concurrent comparison cannot leave stale names.
		const batch = await db.transaction(async (transaction) => {
			const findings = await transaction
				.select({ id, privateServerPlaceholders })
				.from(inspectionFindings)
				.where(
					and(
						isNotNull(privateServerPlaceholders),
						afterId ? gt(id, afterId) : undefined,
						notExists(
							transaction
								.select({ findingId: inspectionServerNames.findingId })
								.from(inspectionServerNames)
								.where(eq(inspectionServerNames.findingId, id)),
						),
					),
				)
				.orderBy(id)
				.limit(100)
				.for("update")

			// Insert only for findings that still exist.
			await saveInspectionServerNames(transaction, findings)
			return findings
		})
		// Resume after the last locked finding.
		if (batch.length < 100) {
			return
		}
		afterId = batch.at(-1)?.id
	}
}
