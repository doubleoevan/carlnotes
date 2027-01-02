import type { InspectionRepositoryChoices } from "@carlnotes/contracts/inspectionRepositoryChoices"
import { PLANS } from "@carlnotes/contracts/plans"
import { and, asc, eq, inArray, sql } from "drizzle-orm"
import { type DbHandle, db } from "./index"
import { loadUserAccess } from "./quotas"
import { inspectionRepositories } from "./schema/inspectionRepositories"
import { users } from "./schema/users"

const choiceColumns = {
	id: inspectionRepositories.githubRepositoryId,
	priority: inspectionRepositories.repositoryPriority,
	owner: inspectionRepositories.githubOwner,
	name: inspectionRepositories.githubName,
	visibility: inspectionRepositories.repositoryVisibility,
}
const choiceOrder = [asc(inspectionRepositories.repositoryPriority), asc(inspectionRepositories.githubRepositoryId)]
type RepositoryChoiceRow = { id: number; priority: number | null; owner: string; name: string; visibility: string }

// Keep the sort order and private name handling identical for one owner and a scheduled page.
export async function readRepositoryChoicesByOwner(
	ownerIds: string[],
): Promise<Map<string, InspectionRepositoryChoices["repositories"]>> {
	const rows = await db
		.select({ ownerId: inspectionRepositories.ownerId, ...choiceColumns })
		.from(inspectionRepositories)
		.where(inArray(inspectionRepositories.ownerId, ownerIds))
		.orderBy(...choiceOrder)
	// Deduplicate repositories across each owner's Inspection kinds.
	const choicesByOwner = Map.groupBy(rows, (row) => row.ownerId)
	return new Map([...choicesByOwner].map(([ownerId, choices]) => [ownerId, toRepositoryChoices(choices)]))
}

/** Return one owner-scoped choice across every inspection kind. Never list private paths or grant IDs. */
export async function readRepositoryChoices(
	ownerId: string,
	handle: DbHandle = db,
): Promise<InspectionRepositoryChoices> {
	const { plan } = await loadUserAccess(ownerId, handle)
	const rows = await handle
		.select(choiceColumns)
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.ownerId, ownerId))
		.orderBy(...choiceOrder)
	// Apply the plan to the distinct choices.
	return { limit: PLANS[plan].repositoryLimit, repositories: toRepositoryChoices(rows) }
}

function toRepositoryChoices(rows: RepositoryChoiceRow[]): InspectionRepositoryChoices["repositories"] {
	const choices = new Map<number, InspectionRepositoryChoices["repositories"][number]>()
	for (const row of rows) {
		if (!choices.has(row.id)) {
			choices.set(row.id, {
				id: row.id,
				priority: row.priority,
				name: row.visibility === "public" ? `${row.owner}/${row.name}` : `Private repository ${row.id}`,
			})
		}
	}
	return [...choices.values()]
}
/** Serialize against billing changes. Saving priorities never changes a subscription or starts work. */
export async function prioritizeRepositories(ownerId: string, repositoryIds: number[]): Promise<boolean> {
	return db.transaction(async (tx) => {
		// lock the user and read current priorities
		await tx.select({ id: users.id }).from(users).where(eq(users.id, ownerId)).for("update")
		const { repositories } = await readRepositoryChoices(ownerId, tx)
		// Match every distinct selection before writing, including a valid empty list.
		const selected = new Set(repositoryIds)
		if (repositoryIds.length !== repositories.length || !repositories.every((row) => selected.has(row.id))) {
			return false
		}
		if (!repositoryIds.length) {
			return true
		}

		// Write each one-based position to all of the owner's Inspection kinds.
		const positions = repositoryIds.map((id, index) => sql`(${id}::bigint,${index + 1}::integer)`)
		await tx
			.update(inspectionRepositories)
			.set({ repositoryPriority: sql`choices.position`, nextInspectionCheckAt: new Date() })
			.from(sql`(values ${sql.join(positions, sql`,`)}) as choices(repository_id,position)`)
			.where(
				and(
					eq(inspectionRepositories.ownerId, ownerId),
					eq(inspectionRepositories.githubRepositoryId, sql`choices.repository_id`),
				),
			)
		return true
	})
}
