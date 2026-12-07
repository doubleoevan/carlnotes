// the admin console's Fix Prompt model recommendations: the rows with who last saved each, and an admin's add, save,
// and delete of a row. each write drops the cached lines, and a kind, case, fix effort, and position that another row
// holds is refused with the rows unchanged
import type {
	FixPromptModelRecommendationPayload,
	FixPromptModelRecommendationRow,
} from "@carlnotes/contracts/fixPrompts"
import { db, isUniqueViolation } from "@carlnotes/db"
import { clearFixPromptModelLines } from "@carlnotes/db/fixPromptModelRecommendations"
import { fixPromptModelRecommendations } from "@carlnotes/db/schema/fixPrompts"
import { users } from "@carlnotes/db/schema/users"
import { asc, eq } from "drizzle-orm"

// what a write returns: the row's id, a missing row, or a kind, case, fix effort, and position that another row holds
export type FixPromptModelRecommendationWriteResult =
	| { status: "saved"; id: string }
	| { status: "missing" }
	| { status: "positionTaken" }

// an admin's write of a row: the checked payload and the admin who saves it
type WriteFixPromptModelRecommendationOptions = { payload: FixPromptModelRecommendationPayload; adminUserId: string }

/**
 * Returns every row in order of kind, case, fix effort, and position, each with when it was saved and by whom.
 */
export async function loadFixPromptModelRecommendationRows(): Promise<FixPromptModelRecommendationRow[]> {
	// the rows with the saver's username, null once their account closed
	const rows = await db
		.select({
			id: fixPromptModelRecommendations.id,
			inspectionKind: fixPromptModelRecommendations.inspectionKind,
			caseName: fixPromptModelRecommendations.caseName,
			fixEffort: fixPromptModelRecommendations.fixEffort,
			position: fixPromptModelRecommendations.position,
			codingAgent: fixPromptModelRecommendations.codingAgent,
			modelName: fixPromptModelRecommendations.modelName,
			modelEffortName: fixPromptModelRecommendations.modelEffortName,
			note: fixPromptModelRecommendations.note,
			updatedAt: fixPromptModelRecommendations.updatedAt,
			updatedByUsername: users.username,
		})
		.from(fixPromptModelRecommendations)
		.leftJoin(users, eq(users.id, fixPromptModelRecommendations.updatedByUserId))
		.orderBy(
			asc(fixPromptModelRecommendations.inspectionKind),
			asc(fixPromptModelRecommendations.caseName),
			asc(fixPromptModelRecommendations.fixEffort),
			asc(fixPromptModelRecommendations.position),
		)

	// return the rows with the dates as text
	return rows.map((row) => ({ ...row, updatedAt: row.updatedAt.toISOString() }))
}

/**
 * Adds a row, unless another row holds its kind, case, fix effort, and position, and drops the cached lines.
 */
export function addFixPromptModelRecommendation({
	payload,
	adminUserId,
}: WriteFixPromptModelRecommendationOptions): Promise<FixPromptModelRecommendationWriteResult> {
	return writeRecommendation(async () => {
		// the new row, saved by the admin
		const [addedRow] = await db
			.insert(fixPromptModelRecommendations)
			.values({ ...payload, updatedByUserId: adminUserId })
			.returning({ id: fixPromptModelRecommendations.id })
		return addedRow?.id ?? null
	})
}

/**
 * Saves a row's kind, case, fix effort, position, and model line, unless another row holds the kind, case, fix effort,
 * and position, and drops the cached lines. A save records the admin and the time.
 */
export function saveFixPromptModelRecommendation({
	id,
	payload,
	adminUserId,
}: WriteFixPromptModelRecommendationOptions & { id: string }): Promise<FixPromptModelRecommendationWriteResult> {
	return writeRecommendation(async () => {
		// the row's new fields over its old ones, with the admin and the time
		const [savedRow] = await db
			.update(fixPromptModelRecommendations)
			.set({ ...payload, updatedByUserId: adminUserId, updatedAt: new Date() })
			.where(eq(fixPromptModelRecommendations.id, id))
			.returning({ id: fixPromptModelRecommendations.id })
		return savedRow?.id ?? null
	})
}

/**
 * Deletes a row and drops the cached lines. Deleting every row of a case and fix effort is allowed, and the lowest
 * position left is the recommended line. Returns whether a row was deleted.
 */
export async function deleteFixPromptModelRecommendation(id: string): Promise<boolean> {
	// the delete, then the cached lines
	const deletedRows = await db
		.delete(fixPromptModelRecommendations)
		.where(eq(fixPromptModelRecommendations.id, id))
		.returning({ id: fixPromptModelRecommendations.id })
	await clearFixPromptModelLines()
	return deletedRows.length > 0
}

// one write, where the unique index on the kind, case, fix effort, and position refuses a taken position with the rows
// unchanged, then the cached lines dropped
async function writeRecommendation(
	write: () => Promise<string | null>,
): Promise<FixPromptModelRecommendationWriteResult> {
	// the write, which returns the row's id or null for a missing row
	let writtenId: string | null
	try {
		writtenId = await write()
	} catch (error) {
		// a taken position, then any other failure
		if (isUniqueViolation(error)) {
			return { status: "positionTaken" }
		}
		throw error
	}

	// the next read of any replica reads the table again
	await clearFixPromptModelLines()
	return writtenId ? { status: "saved", id: writtenId } : { status: "missing" }
}
