// the scope of an inspection Topic's repository journal: the Topic with its repository and fact pool, the pool's lock,
// and the source Topics and facts that a reader of the Topic may read
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import type { DbHandle } from "@carlnotes/db"
import { isAllowed } from "@carlnotes/db/authorization"
import { repositoryTakeaways as facts, inspectionRepositories } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { gatedTopicColumns } from "@carlnotes/db/topicPermissions"
import { and, desc, eq, inArray, sql } from "drizzle-orm"
import { repositoryPool } from "./repositoryTakeaways"

// an inspection Topic with its repository and the pool its facts belong to
export type JournalScope = Pick<
	typeof topics.$inferSelect,
	"id" | "ownerId" | "teamId" | "visibility" | "topicKind"
> & {
	inspectionKind: NonNullable<typeof topics.$inferSelect.inspectionKind>
	repositoryId: number
	repositoryVisibility: string
	pool: string
}

// the tags every kind reads. Only a Security Topic also reads security facts.
const sharedTags = ["performance", "product", "upgrades", "quality"] as const

/**
 * Returns an inspection Topic's journal scope, recomputed from current rows so a transfer or a grant revocation moves
 * every ownership boundary. Returns null for a Topic without Inspections, and for a public Topic on a private
 * repository.
 */
export async function loadJournalScope(handle: DbHandle, topicId: string): Promise<JournalScope | null> {
	const [journalTopicRow] = await handle
		.select({
			...gatedTopicColumns,
			inspectionKind: topics.inspectionKind,
			repositoryId: inspectionRepositories.githubRepositoryId,
			repositoryVisibility: inspectionRepositories.repositoryVisibility,
		})
		.from(topics)
		.innerJoin(
			inspectionRepositories,
			and(eq(topics.id, inspectionRepositories.topicId), eq(topics.ownerId, inspectionRepositories.ownerId)),
		)
		.where(eq(topics.id, topicId))
	// refuse a Topic that runs no Inspections, and a public Topic on a private repository
	if (
		!isInspectionTopic(journalTopicRow) ||
		(journalTopicRow.repositoryVisibility !== "public" && journalTopicRow.visibility === "public")
	) {
		return null
	}
	return {
		...journalTopicRow,
		pool: repositoryPool(journalTopicRow.ownerId, journalTopicRow.teamId, journalTopicRow.repositoryId),
	}
}

/**
 * Holds the pool's lock until the transaction ends.
 */
export async function lockJournal(handle: DbHandle, journalPool: string): Promise<void> {
	await handle.execute(sql`select pg_advisory_xact_lock(hashtextextended(${journalPool}, 0))`)
}

/**
 * Returns the source Topics whose facts a user may read in a destination Topic, each rechecked before any decrypt. A
 * restricted source never contributes to a wider destination, and only a Security Topic reads a Security Topic's facts.
 */
export async function readableSources(
	handle: DbHandle,
	destinationScope: JournalScope,
	userId: string | null,
): Promise<string[]> {
	// list the owner's Topics that inspect this repository
	const repositoryTopicRows = await handle
		.select({ id: inspectionRepositories.topicId })
		.from(inspectionRepositories)
		.where(
			and(
				eq(inspectionRepositories.githubRepositoryId, destinationScope.repositoryId),
				eq(inspectionRepositories.ownerId, destinationScope.ownerId),
			),
		)
	// keep a source in the same pool and visibility
	const sourceTopicIds: string[] = []
	for (const repositoryTopicRow of repositoryTopicRows) {
		const sourceScope = await loadJournalScope(handle, repositoryTopicRow.id)

		// skip a source in another pool or visibility
		if (
			!sourceScope ||
			sourceScope.pool !== destinationScope.pool ||
			sourceScope.visibility !== destinationScope.visibility
		) {
			continue
		}
		// only a Security Topic reads what a Security Topic wrote
		if (sourceScope.inspectionKind === "security" && destinationScope.inspectionKind !== "security") {
			continue
		}
		// keep a source that the user may view
		if (await isAllowed(userId, "topic:view", sourceScope)) {
			sourceTopicIds.push(sourceScope.id)
		}
	}
	return sourceTopicIds
}

/**
 * Returns the facts that a Topic's reader may read, newest first.
 */
export async function eligibleFacts(
	handle: DbHandle,
	journalScope: JournalScope,
	userId: string | null,
	journalFactStatuses: ("active" | "rejected")[] = ["active"],
): Promise<(typeof facts.$inferSelect)[]> {
	const sourceTopicIds = await readableSources(handle, journalScope, userId)
	if (!sourceTopicIds.length) {
		return []
	}
	// select the readable sources' facts in this pool and visibility
	return handle
		.select()
		.from(facts)
		.where(
			and(
				eq(facts.pool, journalScope.pool),
				inArray(facts.status, journalFactStatuses),
				eq(facts.sourceVisibility, journalScope.visibility),
				inArray(facts.sourceTopicId, sourceTopicIds),
				// only a Security Topic's reads, scripts and checklist include security facts
				inArray(facts.tag, journalScope.inspectionKind === "security" ? [...sharedTags, "security"] : [...sharedTags]),
			),
		)
		.orderBy(desc(facts.createdAt), desc(facts.id))
}
