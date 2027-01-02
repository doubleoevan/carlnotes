// how often inspection Topics run, for the lists that show a frequency for every Topic

import { isAdminRole } from "@carlnotes/contracts/enums"
import { type InspectionFrequency, inspectionOwnerFrequency } from "@carlnotes/contracts/plans"
import { db } from "@carlnotes/db"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { users } from "@carlnotes/db/schema/users"
import { eq, inArray } from "drizzle-orm"

/**
 * Returns how often each inspection Topic among the ids runs, by topic id. A scan Topic is left out, because its own
 * row holds its frequency.
 */
export async function loadInspectionFrequencies(topicIds: string[]): Promise<Map<string, InspectionFrequency>> {
	if (topicIds.length === 0) {
		return new Map()
	}

	// each inspection Topic's saved frequency, and the plan, role and GitHub App that decide whether it applies
	const inspectionRepositoryRows = await db
		.select({
			topicId: inspectionRepositories.topicId,
			inspectionKind: inspectionRepositories.inspectionKind,
			scheduledFrequency: inspectionRepositories.scheduledFrequency,
			githubGrantId: inspectionRepositories.githubGrantId,
			plan: users.plan,
			ownerRole: users.role,
		})
		.from(inspectionRepositories)
		.innerJoin(users, eq(users.id, inspectionRepositories.ownerId))
		.where(inArray(inspectionRepositories.topicId, topicIds))
	return new Map(
		inspectionRepositoryRows.map(({ topicId, inspectionKind, scheduledFrequency, githubGrantId, plan, ownerRole }) => [
			topicId,
			inspectionOwnerFrequency(plan, inspectionKind, !!githubGrantId, scheduledFrequency, isAdminRole(ownerRole)),
		]),
	)
}
