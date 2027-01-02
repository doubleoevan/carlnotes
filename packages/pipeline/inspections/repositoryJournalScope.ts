// the scope of an inspection Topic's repository journal: the Topic with its repository and fact pool, the pool's lock,
// and the source Topics and facts that a reader of the Topic may read
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import { type RepositoryTakeawayTag, TOPIC_MEMORY_PAGE_SIZE } from "@carlnotes/contracts/topicMemories"
import type { DbHandle } from "@carlnotes/db"
import { isAllowed } from "@carlnotes/db/authorization"
import { journalPathFilter } from "@carlnotes/db/journalPaths"
import {
	repositoryTakeaways as facts,
	repositoryTakeawayFeedback as votes,
} from "@carlnotes/db/schema/inspectionFieldNotes"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { topics } from "@carlnotes/db/schema/topics"
import { gatedTopicColumns } from "@carlnotes/db/topicPermissions"
import { and, desc, eq, getTableColumns, inArray, type SQL, sql } from "drizzle-orm"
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
	const [journalTopicRow] = await journalScopes(handle).where(eq(topics.id, topicId))
	return journalTopicRow ? toJournalScope(journalTopicRow) : null
}

function journalScopes(handle: DbHandle) {
	return handle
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
}

function toJournalScope(
	journalTopicRow: Omit<JournalScope, "pool" | "inspectionKind"> & {
		inspectionKind: (typeof topics.$inferSelect)["inspectionKind"]
	},
): JournalScope | null {
	// refuse a Topic without a kind, and a public Topic on a private repository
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
	const repositoryTopicRows = await journalScopes(handle).where(
		and(
			eq(inspectionRepositories.githubRepositoryId, destinationScope.repositoryId),
			eq(inspectionRepositories.ownerId, destinationScope.ownerId),
		),
	)
	// keep a source in the same pool and visibility
	const sourceTopicIds: string[] = []
	for (const repositoryTopicRow of repositoryTopicRows) {
		const sourceScope = toJournalScope(repositoryTopicRow)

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
type FactSelection = {
	statuses?: ("active" | "rejected")[]
	takeawayId?: string
	paths?: Iterable<string>
	tags?: RepositoryTakeawayTag[]
	cursor?: { createdAt: string; id: string }
	limit?: number
}

async function readableFactFilter(
	handle: DbHandle,
	journalScope: JournalScope,
	userId: string | null,
	{ statuses = ["active"], takeawayId, paths, tags, cursor }: FactSelection,
) {
	const sourceTopicIds = await readableSources(handle, journalScope, userId)
	if (!sourceTopicIds.length) {
		return undefined
	}
	// Intersect requested tags with the kinds this Topic may read.
	const allowedTags: RepositoryTakeawayTag[] =
		journalScope.inspectionKind === "security" ? [...sharedTags, "security"] : [...sharedTags]
	const visibleTags = tags ? allowedTags.filter((tag) => tags.includes(tag)) : allowedTags
	if (!visibleTags.length) {
		return undefined
	}
	// Apply all access checks before selecting any encrypted evidence.
	return and(
		eq(facts.pool, journalScope.pool),
		inArray(facts.status, statuses),
		eq(facts.sourceVisibility, journalScope.visibility),
		inArray(facts.sourceTopicId, sourceTopicIds),
		inArray(facts.tag, visibleTags),
		// Narrow only within the authorized facts.
		takeawayId !== undefined ? eq(facts.id, takeawayId) : undefined,
		paths ? journalPathFilter(journalScope.pool, paths) : undefined,
		cursor ? sql`(${facts.createdAt},${facts.id})<(${cursor.createdAt}::timestamptz,${cursor.id})` : undefined,
	)
}

export async function eligibleFacts(
	handle: DbHandle,
	journalScope: JournalScope,
	userId: string | null,
	selection: FactSelection = {},
) {
	const filter = await readableFactFilter(handle, journalScope, userId, selection)
	if (!filter) {
		return []
	}
	const query = handle.select().from(facts).where(filter).orderBy(desc(facts.createdAt), desc(facts.id))
	return selection.limit === undefined ? query : query.limit(selection.limit)
}

// Rank only IDs, preserving newest-first ties within each up-vote group.
function rankedJournalFacts(handle: DbHandle, filter: SQL) {
	const upVoted = sql`exists (select 1 from (
 select distinct on (${votes.userId}) ${votes.rating} from ${votes}
 where ${votes.takeawayId}=${facts.id}
 order by ${votes.userId}, ${votes.version} desc
 ) latest where latest.rating='up')`
	// Derive the total and page boundary in the same snapshot.
	return handle
		.select({
			id: facts.id,
			total: sql<number>`count(*) over ()`.mapWith(Number).as("fact_count"),
			position: sql<number>`row_number() over (order by ${upVoted} desc,${facts.createdAt} desc,${facts.id} desc)`.as(
				"position",
			),
		})
		.from(facts)
		.where(filter)
		.as("ranked_facts")
}

export async function journalFactPage(
	handle: DbHandle,
	scope: JournalScope,
	userId: string | null,
	page: number,
	tags?: RepositoryTakeawayTag[],
) {
	const filter = await readableFactFilter(handle, scope, userId, { tags })
	if (!filter) {
		return []
	}
	// Clamp requests beyond the last page before loading its evidence.
	const ranked = rankedJournalFacts(handle, filter)
	const size = TOPIC_MEMORY_PAGE_SIZE
	const start = sql`least(${Math.max(0, page - 1)}::numeric,(${ranked.total}-1)/${size})*${size}`
	// Take just the ranked keys on the requested page.
	const pageIds = handle
		.select()
		.from(ranked)
		.where(sql`${ranked.position}>${start}`)
		.orderBy(ranked.position)
		.limit(size)
		.as("page_ids")
	// Fetch only this page's full facts.
	return handle
		.select({ ...getTableColumns(facts), total: pageIds.total })
		.from(pageIds)
		.innerJoin(facts, eq(facts.id, pageIds.id))
		.orderBy(pageIds.position)
}
