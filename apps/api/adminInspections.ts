// the Inspections behind one row of the admin console's Inspections section: a page of the week's starts, and one
// Inspection's repository details

import type { AdminInspectionContext, AdminInspectionPage } from "@carlnotes/contracts/admin"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { toCentsFromDollars } from "@carlnotes/contracts/plans"
import { DAY_MS } from "@carlnotes/contracts/time"
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import { db } from "@carlnotes/db"
import { isAllowed } from "@carlnotes/db/authorization"
import { toDiscoverableRepositoryFilter, toTopicRoleFilter } from "@carlnotes/db/contentFilters"
import { authorizedRepositoryColumns, pinnedModulePaths } from "@carlnotes/db/inspectionMetadata"
import { githubRepositoryGrants, inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspections } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { gatedTopicColumns, toTopicViewFilter } from "@carlnotes/db/topicPermissions"
import { and, desc, eq, exists, gte, isNull, lt, ne, or, sql } from "drizzle-orm"
import { parseJsonCursor, timedRowCursor, toCursorTimestamp, toTimedRowCursorFilter, toTimedRowPage } from "./cursors"
import { loadAdminPrivateInspectionNames } from "./inspection/inspectionTopicNames"

/**
 * Loads one Inspection's repository details, or null if the admin may not see its Topic.
 */
export async function loadAdminInspectionContext(
	adminId: string,
	inspectionId: string,
): Promise<AdminInspectionContext | null> {
	// Detached spend rows and revoked installations have no readable repository context.
	const [topic] = await db
		.select(gatedTopicColumns)
		.from(inspections)
		.innerJoin(topics, eq(topics.id, inspections.topicId))
		.where(eq(inspections.id, inspectionId))
	if (!isInspectionTopic(topic) || !(await isAllowed(adminId, "topic:view", topic))) {
		return null
	}

	// Read the paths pinned at inspection time. The owner's current selection may have changed.
	const [context] = await db
		.select({
			githubOwner: authorizedRepositoryColumns.githubOwner,
			githubName: authorizedRepositoryColumns.githubName,
			modulePaths: pinnedModulePaths,
			commitSha: inspections.commitSha,
			commitSubject: inspections.commitSubject,
		})
		.from(inspections)
		.innerJoin(inspectionRepositories, eq(inspectionRepositories.topicId, inspections.topicId))
		.innerJoin(topics, eq(topics.id, inspectionRepositories.topicId))
		.where(
			and(
				eq(inspections.id, inspectionId),
				eq(inspections.topicId, topic.id),
				// Recheck permission in the query that decrypts the pinned paths, including after a visibility change.
				or(
					and(
						eq(inspections.repositoryVisibility, "public"),
						eq(inspectionRepositories.repositoryVisibility, "public"),
						toTopicViewFilter(adminId),
						toDiscoverableRepositoryFilter(),
					),
					and(
						ne(topics.visibility, "public"),
						toTopicRoleFilter(adminId),
						exists(
							db
								.select({ id: githubRepositoryGrants.id })
								.from(githubRepositoryGrants)
								.where(
									and(
										eq(githubRepositoryGrants.id, inspectionRepositories.githubGrantId),
										eq(githubRepositoryGrants.ownerId, inspectionRepositories.ownerId),
										eq(githubRepositoryGrants.githubRepositoryId, inspectionRepositories.githubRepositoryId),
										isNull(githubRepositoryGrants.revokedAt),
									),
								),
						),
					),
				),
				sql`${inspectionRepositories.pauseReason} is distinct from 'unavailable'`,
			),
		)
	return context ?? null
}

// how many Inspections one read of a week returns
export const ADMIN_INSPECTIONS_PAGE_SIZE = 100

// the admin, the week and kind to list, and the cursor that the page before returned
type LoadAdminInspectionsPageOptions = {
	adminId: string
	week: string
	inspectionKind: InspectionKind
	cursor?: string
}

/**
 * Lists one page of the starts in the UTC week, newest first, even if a start never made a model call. The next cursor
 * is null on the last page.
 */
export async function loadAdminInspectionsPage({
	adminId,
	week,
	inspectionKind,
	cursor,
}: LoadAdminInspectionsPageOptions): Promise<AdminInspectionPage> {
	// the week's first moment and the next week's
	const weekStart = new Date(week)
	const weekEnd = new Date(weekStart.getTime() + 7 * DAY_MS)
	const pageRowsPlusOne = await db
		.select({
			id: inspections.id,
			at: toCursorTimestamp(inspections.startedAt),
			topicName: topics.name,
			startedAt: inspections.startedAt,
			trigger: inspections.trigger,
			readMode: inspections.readMode,
			status: inspections.status,
			failureReason: inspections.failureReason,
			cost: inspections.cost,
			topicId: inspections.topicId,
		})
		.from(inspections)
		// limit the name on the join, so the start of a hidden, revoked or deleted Topic is still listed
		.leftJoin(
			topics,
			and(
				eq(topics.id, inspections.topicId),
				eq(inspections.repositoryVisibility, "public"),
				toTopicViewFilter(adminId),
				toDiscoverableRepositoryFilter(),
			),
		)
		.where(
			and(
				eq(inspections.inspectionKind, inspectionKind),
				gte(inspections.startedAt, weekStart),
				lt(inspections.startedAt, weekEnd),
				toTimedRowCursorFilter({
					timedRowCursor: cursor ? parseJsonCursor(timedRowCursor, cursor) : null,
					timeColumn: inspections.startedAt,
					idColumn: inspections.id,
					direction: "before",
				}),
			),
		)
		.orderBy(desc(inspections.startedAt), desc(inspections.id))
		.limit(ADMIN_INSPECTIONS_PAGE_SIZE + 1)
	const { pageRows, nextCursor } = toTimedRowPage({ pageRowsPlusOne, pageSize: ADMIN_INSPECTIONS_PAGE_SIZE })

	// Use one authorized lookup for the page's remaining Topics. Never return the raw Topic IDs.
	const unnamedTopicIds = new Set(pageRows.flatMap((row) => (!row.topicName && row.topicId ? [row.topicId] : [])))
	const privateNameByTopicId = await loadAdminPrivateInspectionNames(adminId, [...unnamedTopicIds])
	const adminInspections = pageRows.map(({ at, cost, startedAt, failureReason, status, topicId, ...row }) => ({
		...row,
		topicName: row.topicName ?? (topicId && privateNameByTopicId.get(topicId)) ?? null,
		startedAt: startedAt.toISOString(),
		status: failureReason === "stopped" ? ("stopped" as const) : status,
		costCents: toCentsFromDollars(Number(cost)),
	}))
	return { inspections: adminInspections, nextCursor }
}
