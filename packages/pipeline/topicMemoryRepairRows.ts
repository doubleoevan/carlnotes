import {
	TOPIC_MEMORY_APPROXIMATE_MONTH_PATTERN,
	TOPIC_MEMORY_CALENDAR_DATE_PATTERN,
	TOPIC_MEMORY_INCOMPLETE_CONTEXT_PATTERN,
	TOPIC_MEMORY_JOB_START_PATTERN,
	TOPIC_MEMORY_UNNAMED_SUBJECT_PATTERN,
} from "@carlnotes/contracts/topicMemories"
import { db } from "@carlnotes/db"
import { toConvertedPersonalSourcesFilter } from "@carlnotes/db/personalSourcesAuthority"
import { scans } from "@carlnotes/db/schema/scans"
import { TOPIC_MEMORY_EMBEDDING_MODEL, topicMemories } from "@carlnotes/db/schema/topicMemories"
import { topics } from "@carlnotes/db/schema/topics"
import { and, asc, eq, gt, inArray, isNull, ne, or, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import type { StoredTopicMemory } from "./prepareTopicMemoryRepairs"

const REPAIR_PAGE_SIZE = 30

export type RepairScope = { topicId: string }

export async function loadTopicMemoriesToRepair(
	afterId: string | undefined,
	onlyUnnamed: boolean,
	selectedIds: string[] | undefined,
	scope?: RepairScope,
): Promise<StoredTopicMemory[]> {
	// include all active rows and any unreplaced fact the match path could otherwise reactivate
	const firstScan = alias(scans, "first_scan")
	return db
		.select({
			id: topicMemories.id,
			topicId: topicMemories.topicId,
			text: topicMemories.text,
			subject: topicMemories.subject,
			claimType: topicMemories.claimType,
			value: topicMemories.value,
			factDate: topicMemories.factDate,
			person: topicMemories.person,
			personMatchKey: topicMemories.personMatchKey,
			status: topicMemories.status,
			isAtomic: topicMemories.isAtomic,
			updatedAt: topicMemories.updatedAt,
			firstScanId: topicMemories.firstScanId,
			lastSeenScanId: topicMemories.lastSeenScanId,
			kind: topicMemories.kind,
			importance: topicMemories.importance,
			findingIds: topicMemories.findingIds,
			replacedById: topicMemories.replacedById,
			needsReview: topicMemories.needsReview,
			reviewMatchId: topicMemories.reviewMatchId,
			embeddingModel: topicMemories.embeddingModel,
			firstSeenAt: firstScan.startedAt,
			lastSeenAt: scans.startedAt,
		})
		.from(topicMemories)
		.innerJoin(topics, eq(topicMemories.topicId, topics.id))
		.innerJoin(firstScan, eq(firstScan.id, topicMemories.firstScanId))
		.innerJoin(scans, eq(scans.id, topicMemories.lastSeenScanId))
		.where(
			and(
				toConvertedPersonalSourcesFilter(),
				scope ? and(eq(topicMemories.topicId, scope.topicId), eq(topicMemories.status, "active")) : undefined,
				selectedIds
					? inArray(topicMemories.id, selectedIds)
					: onlyUnnamed
						? hasUnnamedTopicMemorySubject()
						: scope
							? eq(topicMemories.needsReview, true)
							: needsTopicMemoryRepair(),
				isNull(topicMemories.replacedById),
				or(
					eq(topicMemories.status, "active"),
					and(eq(topicMemories.status, "outdated"), eq(topicMemories.isAtomic, true)),
				),
				afterId ? gt(topicMemories.id, afterId) : undefined,
			),
		)
		.orderBy(asc(topicMemories.id))
		.limit(REPAIR_PAGE_SIZE)
}

// select old claim formats and pronoun-only statements awaiting source-grounded correction
function needsTopicMemoryRepair() {
	return or(
		eq(topicMemories.needsReview, true),
		isNull(topicMemories.subject),
		ne(topicMemories.embeddingModel, TOPIC_MEMORY_EMBEDDING_MODEL),
		hasUnnamedTopicMemorySubject(),
	)
}

function hasUnnamedTopicMemorySubject() {
	const name = sql`${topicMemories.person}->>'name'`
	const surname = sql`regexp_replace(${name}, '^.*[[:space:]]+', '')`
	return or(
		sql`${name} like '% %' and lower(split_part(${topicMemories.text}, ' ', 1)) = lower(${surname})`,
		sql`${topicMemories.text} ~* ${TOPIC_MEMORY_UNNAMED_SUBJECT_PATTERN}`,
		sql`${topicMemories.text} ~* ${TOPIC_MEMORY_INCOMPLETE_CONTEXT_PATTERN}`,
		and(
			sql`${topicMemories.text} ~* ${TOPIC_MEMORY_JOB_START_PATTERN}`,
			or(
				sql`${topicMemories.text} !~ ${TOPIC_MEMORY_CALENDAR_DATE_PATTERN}`,
				and(
					or(isNull(topicMemories.factDate), sql`char_length(${topicMemories.factDate}) = 10`),
					sql`${topicMemories.text} ~* ${TOPIC_MEMORY_APPROXIMATE_MONTH_PATTERN}`,
				),
			),
		),
	)
}
