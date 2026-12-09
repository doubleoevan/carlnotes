import type { InspectionRepositoryChoices } from "@carlnotes/contracts/inspectionRepositoryChoices"
import { PLANS } from "@carlnotes/contracts/plans"
import { and, asc, eq } from "drizzle-orm"
import { type DbHandle, db } from "./index"
import { loadUserAccess } from "./quotas"
import { inspectionRepositories } from "./schema/inspections"
import { users } from "./schema/users"

/** Return one owner-scoped choice across every inspection kind. Never list private paths or grant IDs. */
export async function readRepositoryChoices(
	ownerId: string,
	handle: DbHandle = db,
): Promise<InspectionRepositoryChoices> {
	const { plan } = await loadUserAccess(ownerId, handle)
	const rows = await handle
		.select({
			id: inspectionRepositories.githubRepositoryId,
			priority: inspectionRepositories.repositoryPriority,
			owner: inspectionRepositories.githubOwner,
			name: inspectionRepositories.githubName,
			visibility: inspectionRepositories.repositoryVisibility,
		})
		.from(inspectionRepositories)
		.where(
			and(
				eq(inspectionRepositories.ownerId, ownerId),
				eq(inspectionRepositories.usesFreePublicInspectionAllowance, false),
			),
		)
		.orderBy(asc(inspectionRepositories.repositoryPriority), asc(inspectionRepositories.githubRepositoryId))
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
	return { limit: PLANS[plan].repositoryLimit, repositories: [...choices.values()] }
}
/** Serialize against billing changes. Saving priorities never changes a subscription or starts work. */
export async function prioritizeRepositories(ownerId: string, repositoryIds: number[]): Promise<boolean> {
	return db.transaction(async (tx) => {
		await tx.select({ id: users.id }).from(users).where(eq(users.id, ownerId)).for("update")
		const { repositories } = await readRepositoryChoices(ownerId, tx)
		if (repositoryIds.length !== repositories.length || !repositories.every((row) => repositoryIds.includes(row.id))) {
			return false
		}
		for (const [index, id] of repositoryIds.entries()) {
			await tx
				.update(inspectionRepositories)
				.set({ repositoryPriority: index + 1 })
				.where(
					and(
						eq(inspectionRepositories.ownerId, ownerId),
						eq(inspectionRepositories.usesFreePublicInspectionAllowance, false),
						eq(inspectionRepositories.githubRepositoryId, id),
					),
				)
		}
		return true
	})
}
