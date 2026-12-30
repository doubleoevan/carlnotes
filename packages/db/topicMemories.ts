// the Journal page reads, the topic memory feedback SQL, the grouping columns, and the active topic memory filter
import {
	TOPIC_MEMORY_CALENDAR_DATE_PATTERN,
	TOPIC_MEMORY_INCOMPLETE_CONTEXT_PATTERN,
	TOPIC_MEMORY_JOB_START_PATTERN,
	TOPIC_MEMORY_PAGE_SIZE,
	TOPIC_MEMORY_UNNAMED_SUBJECT_PATTERN,
	type TopicMemoriesPage,
	type TopicMemory,
	toNamedTopicMemoryText,
	toTopicMemoryPageNumber,
} from "@carlnotes/contracts/topicMemories"
import { TOPIC_MEMORY_GROUP_CANDIDATE_LIMIT, toMostPreciseTopicMemoryDate } from "@carlnotes/contracts/topicMemoryWork"
import { type AnyColumn, and, eq, inArray, ne, or, type SQL, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { toActivatedScanFilter, toPlatformAdminFilter, toTopicRoleFilter } from "./contentFilters"
import { type DbHandle, db } from "./index"
import { podcastEpisodes } from "./schema/podcast"
import { scans } from "./schema/scans"
import { teamMembers } from "./schema/teams"
import { TOPIC_MEMORY_EMBEDDING_MODEL, topicMemories, topicMemoryFeedback } from "./schema/topicMemories"
import { topics } from "./schema/topics"
import { groupTopicMemories, preferTopicMemoryRepresentative } from "./topicMemoryGroups"
import { gatedTopicColumns, toTopicAccessFilter } from "./topicPermissions"

/**
 * Returns whether a rater may still rate the rated Topic's notes: the Topic's owner, or a leader of the owning team while
 * the owner is an active member of it. The SQL form of canRateTopicMemories, for a Journal's topic memories and an
 * inspection Topic's field notes.
 */
export function toRaterCanRate(ratedTopicId: AnyColumn, raterUserId: AnyColumn): SQL<boolean> {
	// the rater leads the team that owns the rated Topic
	const raterLeadsOwningTeam = sql`exists (
	select 1 from ${teamMembers} as rater_membership
	where rater_membership.team_id = rated_topic.team_id
	and rater_membership.user_id = ${raterUserId}
	and rater_membership.is_active and rater_membership.role = 'leader'
)`

	// the rated Topic's owner is an active member of that team
	const ownerIsOnOwningTeam = sql`exists (
	select 1 from ${teamMembers} as owner_membership
	where owner_membership.team_id = rated_topic.team_id
	and owner_membership.user_id = rated_topic.owner_id and owner_membership.is_active
)`

	// the rater owns the rated Topic, or leads the team that owns it while its owner is still on that team
	return sql<boolean>`exists (
	select 1 from ${topics} as rated_topic
	where rated_topic.id = ${ratedTopicId}
	and (rated_topic.owner_id = ${raterUserId} or (${raterLeadsOwningTeam} and ${ownerIsOnOwningTeam}))
)`
}

// a rating counts only while its rater may still rate
export const topicMemoryRaterCanRate = toRaterCanRate(topicMemories.topicId, topicMemoryFeedback.userId)

// the latest correction wins if several raters have supplied notes
export const topicMemoryCorrection = sql<string | null>`(
	select ${topicMemoryFeedback.note} from ${topicMemoryFeedback}
	where ${topicMemoryFeedback.topicMemoryId} = ${topicMemories.id}
	and ${topicMemoryFeedback.rating} = 'down' and ${topicMemoryFeedback.note} is not null
	and ${topicMemoryRaterCanRate}
	order by ${topicMemoryFeedback.updatedAt} desc, ${topicMemoryFeedback.userId} limit 1
)`

// one rater's feedback as a prompt reads it, and how many a prompt keeps for one topic memory
export type TopicMemoryPromptFeedback = { rating: "up" | "down"; note: string }
export const TOPIC_MEMORY_FEEDBACK_PER_PROMPT = 6

// both thumbs can attach material for Carl. keep the most recent bounded notes without identifying the raters
export const topicMemoryPromptFeedback = sql<TopicMemoryPromptFeedback[]>`coalesce((
	select jsonb_agg(jsonb_build_object('rating', journal_feedback.rating, 'note', journal_feedback.note)
		order by journal_feedback.updated_at desc, journal_feedback.user_id)
	from (select rating, note, updated_at, user_id from ${topicMemoryFeedback}
		where ${topicMemoryFeedback.topicMemoryId} = ${topicMemories.id} and ${topicMemoryFeedback.note} is not null
		and ${topicMemoryRaterCanRate}
		order by updated_at desc, user_id limit ${TOPIC_MEMORY_FEEDBACK_PER_PROMPT}) as journal_feedback
), '[]'::jsonb)`

// count a topic memory with a thumbs-up once, regardless of how many raters agree
export const topicMemoryIsSaved = sql<boolean>`exists (
	select 1 from ${topicMemoryFeedback}
	where ${topicMemoryFeedback.topicMemoryId} = ${topicMemories.id} and ${topicMemoryFeedback.rating} = 'up'
	and ${topicMemoryRaterCanRate}
)`

// a Journal page before the caller's own canRate, and a row that the page shows or folds into its group
type JournalPage = Omit<TopicMemoriesPage, "canRate">
type JournalRow = Omit<TopicMemory, "firstScanAt" | "factDate"> & {
	factDate: string | null
	firstScanAt: Date
	lastSeenAt: Date
}

/** Reads one Journal page without revealing other raters' notes. */
export async function loadTopicMemoriesPage({
	topicId,
	userId,
	page,
	visibility,
}: {
	topicId: string
	userId: string | null
	page: number
	visibility?: (typeof topics.$inferSelect)["visibility"]
}): Promise<JournalPage> {
	return loadJournalPage({ handle: db, page, topicId, userId, visibility })
}

/**
 * Reads the Topic, count and page in the same snapshot as the private membership check. The Topic's inspection kind
 * says whether its Journal is an inspection Topic's Binder instead.
 */
export async function loadMemberTopicMemoriesPage({
	topicId,
	userId,
	page,
}: {
	topicId: string
	userId: string | null
	page: number
}): Promise<{
	topic: Pick<typeof topics.$inferSelect, keyof typeof gatedTopicColumns | "inspectionKind">
	page: JournalPage
} | null> {
	return db.transaction(
		async (journalTransaction) => {
			// a permitted Topic with an empty page is distinct from a denied read
			const canReadPrivateTopic = userId ? toTopicRoleFilter(userId) : undefined
			const [topic] = await journalTransaction
				.select({ ...gatedTopicColumns, inspectionKind: topics.inspectionKind })
				.from(topics)
				.where(and(eq(topics.id, topicId), or(ne(topics.visibility, "private"), canReadPrivateTopic)))
			return topic
				? { topic, page: await loadJournalPage({ handle: journalTransaction, page, topicId, userId }) }
				: null
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	)
}

/**
 * Reads one page of the groups that the user may see. The groups are formed from each visible row's grouping columns,
 * and only the page's own rows are read in full. A group is never split between pages.
 */
async function loadJournalPage({
	handle,
	page,
	...visibleOptions
}: VisibleTopicMemoriesOptions & { handle: DbHandle; page: number }): Promise<JournalPage> {
	// rank groups by their first saved row and show the most recently added groups first
	const groupRows = await selectVisibleTopicMemoryGroupRows(visibleOptions, handle).orderBy(
		topicMemories.createdAt,
		topicMemories.id,
	)
	const topicMemoryGroups = groupTopicMemories(groupRows).reverse()

	// clamp to the last page
	const pageCount = Math.ceil(topicMemoryGroups.length / TOPIC_MEMORY_PAGE_SIZE)
	const firstGroupIndex = (toTopicMemoryPageNumber(page, pageCount) - 1) * TOPIC_MEMORY_PAGE_SIZE
	const pageGroups = topicMemoryGroups.slice(firstGroupIndex, firstGroupIndex + TOPIC_MEMORY_PAGE_SIZE)
	if (pageGroups.length === 0) {
		return { items: [], pageCount }
	}

	// the page's rows in full, back in their groups
	const pageTopicMemoryIds = pageGroups.flatMap((topicMemoryGroup) => topicMemoryGroup.map(({ id }) => id))
	const journalRows = await selectTopicMemoryRows({
		handle,
		userId: visibleOptions.userId,
		topicMemoryIds: pageTopicMemoryIds,
	})
	const journalRowById = new Map(journalRows.map((journalRow) => [journalRow.id, journalRow]))
	const topicMemoryItems = pageGroups.flatMap((topicMemoryGroup) =>
		toTopicMemoryItems(topicMemoryGroup.flatMap(({ id }) => journalRowById.get(id) ?? [])),
	)
	return { items: topicMemoryItems, pageCount }
}

// the given topic memories as the Journal shows them, with the user's own rating and note of each
function selectTopicMemoryRows({
	handle,
	userId,
	topicMemoryIds,
}: {
	handle: DbHandle
	userId: string | null
	topicMemoryIds: string[]
}): Promise<JournalRow[]> {
	const latestScan = alias(scans, "journal_latest_scan")
	return handle
		.select({
			id: topicMemories.id,
			text: topicMemories.text,
			kind: sql<
				TopicMemory["kind"]
			>`case when ${topicMemoryCorrection} is not null or ${topicMemories.kind} = 'correction'
				then 'correction' else 'fact' end`.as("memory_kind"),
			factDate: topicMemories.factDate,
			person: topicMemories.person,
			firstScanAt: sql<Date>`${scans.startedAt}`.mapWith(scans.startedAt).as("first_scan_at"),
			episodeNumber: podcastEpisodes.episodeNumber,
			rating: topicMemoryFeedback.rating,
			note: topicMemoryFeedback.note,
			lastSeenAt: sql<Date>`${latestScan.startedAt}`.mapWith(latestScan.startedAt).as("last_seen_at"),
		})
		.from(topicMemories)
		.innerJoin(scans, eq(scans.id, topicMemories.firstScanId))
		.innerJoin(latestScan, eq(latestScan.id, topicMemories.lastSeenScanId))
		.leftJoin(podcastEpisodes, eq(podcastEpisodes.scanId, scans.id))
		.leftJoin(
			topicMemoryFeedback,
			userId
				? and(eq(topicMemoryFeedback.topicMemoryId, topicMemories.id), eq(topicMemoryFeedback.userId, userId))
				: sql`false`,
		)
		.where(inArray(topicMemories.id, topicMemoryIds))
}

/**
 * Limits stored vectors to rows that can form a group.
 */
export function topicMemoryGroupingColumns(groupVectorLimit?: number): Pick<
	typeof topicMemories,
	"subject" | "claimType" | "value" | "embeddingModel"
> & {
	embedding: SQL.Aliased<number[] | null>
} {
	// include the whole group that starts at the boundary, up to the per-group candidate cap
	const isWithinGroupVectorLimit =
		groupVectorLimit === undefined
			? sql`true`
			: sql`rank() over (order by ${topicMemories.subject},${topicMemories.claimType},${topicMemories.value}) <= ${groupVectorLimit}`
	return {
		subject: topicMemories.subject,
		claimType: topicMemories.claimType,
		value: topicMemories.value,
		embeddingModel: topicMemories.embeddingModel,
		embedding: sql<number[] | null>`case when ${topicMemories.subject} is not null
			and ${topicMemories.claimType} is not null
			and ${topicMemories.value} is not null
			and ${topicMemories.embeddingModel} = ${TOPIC_MEMORY_EMBEDDING_MODEL}
			and ${isWithinGroupVectorLimit} and count(*) over (partition by ${topicMemories.subject}, ${topicMemories.claimType}, ${topicMemories.value}) > 1
			and row_number() over (partition by ${topicMemories.subject}, ${topicMemories.claimType}, ${topicMemories.value} order by ${topicMemories.id}) <= ${TOPIC_MEMORY_GROUP_CANDIDATE_LIMIT}
			then ${topicMemories.embedding} end`
			.mapWith(topicMemories.embedding)
			.as("group_embedding"),
	}
}

// one group of rows as the Journal shows it, or none for a group with no row
function toTopicMemoryItems(journalRows: JournalRow[]): JournalPage["items"] {
	const sortedJournalRows = journalRows.toSorted(preferTopicMemoryRepresentative)
	const [firstJournalRow] = sortedJournalRows
	if (!firstJournalRow) {
		return []
	}

	// a newer statement with no date must not hide compatible evidence of the event day
	const { lastSeenAt: _lastSeenAt, ...row } = firstJournalRow
	const text = toNamedTopicMemoryText(row.text, row.person) ?? row.text
	const factDate = sortedJournalRows.reduce(
		(preciseDate, journalRow) => toMostPreciseTopicMemoryDate(preciseDate, journalRow.factDate),
		row.factDate,
	)

	// the caller's own rating and note come from the statement that they rated, with its id, so a newer statement of the
	// fact never hides them and their next rating edits the same row. a correction on any statement marks the fact
	const { id, rating, note } = sortedJournalRows.find((journalRow) => journalRow.rating !== null) ?? firstJournalRow
	const kind = sortedJournalRows.some((journalRow) => journalRow.kind === "correction") ? "correction" : row.kind
	return [{ ...row, id, rating, note, kind, text, factDate, firstScanAt: row.firstScanAt.toISOString() }]
}

type VisibleTopicMemoriesOptions = {
	topicId: string
	userId: string | null
	visibility?: (typeof topics.$inferSelect)["visibility"]
}

function selectVisibleTopicMemoryGroupRows(options: VisibleTopicMemoriesOptions, handle: DbHandle = db) {
	return handle
		.select({
			id: topicMemories.id,
			factDate: topicMemories.factDate,
			...topicMemoryGroupingColumns(),
		})
		.from(topicMemories)
		.innerJoin(scans, eq(scans.id, topicMemories.firstScanId))
		.innerJoin(topics, eq(topics.id, topicMemories.topicId))
		.where(toVisibleTopicMemories(options))
}

type VisibleTopicMemoryGroupRow = Awaited<ReturnType<typeof selectVisibleTopicMemoryGroupRows>>[number]

// what a count of a Topic's Journal groups reads: how many visible rows can join no group, and the rows that can
export type VisibleTopicMemoryGroups = { ungroupedCount: number; groupRows: VisibleTopicMemoryGroupRow[] }

/**
 * Projects the authorized inputs of a Journal group count into the existing Topic Scan query. A row with no vector
 * read for it can join no group, so it is counted in SQL, and only the rows that share a subject, a claim type, and a
 * value with another row are returned for grouping.
 */
export function toVisibleTopicMemoryGroups(options: VisibleTopicMemoriesOptions): SQL<VisibleTopicMemoryGroups> {
	// decode only the candidate vectors rather than exposing any text or feedback
	const rows = selectVisibleTopicMemoryGroupRows(options).as("visible_topic_memory_groups")
	const groupRow = sql`json_build_object(
		'id', ${rows.id}, 'subject', ${rows.subject}, 'claimType', ${rows.claimType}, 'value', ${rows.value},
		'factDate', ${rows.factDate}, 'embeddingModel', ${rows.embeddingModel},
		'embedding', ${rows.embedding}::text::json
	)`
	return sql<VisibleTopicMemoryGroups>`(select json_build_object(
		'ungroupedCount', count(*) filter (where ${rows.embedding} is null),
		'groupRows', coalesce(json_agg(${groupRow}) filter (where ${rows.embedding} is not null), '[]'::json)
	) from ${rows})`
}

/**
 * Returns how many groups a Topic's Journal shows the user whose grouping inputs these are.
 */
export function toTopicMemoryGroupCount(groups: VisibleTopicMemoryGroups | null | undefined): number {
	return groups ? groups.ungroupedCount + groupTopicMemories(groups.groupRows).length : 0
}

function toVisibleTopicMemories({ topicId, userId, visibility }: VisibleTopicMemoriesOptions): SQL | undefined {
	return and(
		toActiveTopicMemories(topicId),
		visibility ? eq(topics.visibility, visibility) : undefined,
		visibility && visibility !== "public"
			? userId
				? or(toTopicAccessFilter(userId), toPlatformAdminFilter(userId))
				: sql`false`
			: undefined,
		toActivatedScanFilter(userId),
	)
}

/**
 * Limits ordinary reads to active Topic Memories.
 */
export function toActiveTopicMemories(topicId: string): SQL | undefined {
	return toEligibleTopicMemories(topicId, { shouldIncludeReplacedTopicMemories: false })
}

/**
 * Includes superseded rows with replacement links only for an explicit historical read.
 */
export function toEligibleTopicMemories(
	topicId: string,
	{ shouldIncludeReplacedTopicMemories }: { shouldIncludeReplacedTopicMemories: boolean },
): SQL | undefined {
	return and(
		eq(topicMemories.topicId, topicId),
		shouldIncludeReplacedTopicMemories
			? or(
					eq(topicMemories.status, "active"),
					and(eq(topicMemories.status, "outdated"), sql`${topicMemories.replacedById} is not null`),
				)
			: eq(topicMemories.status, "active"),
		// require complete, atomic claims even for an explicit history read
		eq(topicMemories.isAtomic, true),
		sql`${topicMemories.text} !~* ${TOPIC_MEMORY_INCOMPLETE_CONTEXT_PATTERN}`,
		or(
			sql`${topicMemories.text} !~* ${TOPIC_MEMORY_JOB_START_PATTERN}`,
			sql`${topicMemories.text} ~ ${TOPIC_MEMORY_CALENDAR_DATE_PATTERN}`,
		),
		or(
			sql`${topicMemories.person} is not null`,
			sql`${topicMemories.text} !~* ${TOPIC_MEMORY_UNNAMED_SUBJECT_PATTERN}`,
		),
	)
}
