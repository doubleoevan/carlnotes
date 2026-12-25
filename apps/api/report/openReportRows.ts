// one page of the open reports as the admin console's table orders them, each with its reporter and its author
import { toShownPageIndex } from "@carlnotes/contracts/cardPages"
import { DEFAULT_PAGE_SIZE } from "@carlnotes/contracts/pagination"
import type { AdminReportsQuery } from "@carlnotes/contracts/reports"
import { db } from "@carlnotes/db"
import { reports } from "@carlnotes/db/schema/reports"
import { users } from "@carlnotes/db/schema/users"
import { desc, eq, isNull, type SQL, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { toNameSortColumn, toPageWindow, toSortOrder } from "../tableSorts"

// the reporter and the author, each joined to the report from the users table
const reporters = alias(users, "reporters")
const authors = alias(users, "authors")

/**
 * Loads one page of the open report rows in the table's order, or newest first with the focused report before the rest.
 * A page past the last one reads the last one.
 */
// biome-ignore lint/nursery/useExplicitReturnType: the query's type is drizzle's generated builder type
export function loadOpenReportRows(adminReportsQuery: AdminReportsQuery, openReportCount: number) {
	const { pageSize, offset } = toPageWindow({ ...adminReportsQuery, rowCount: openReportCount })
	return (
		db
			.select({
				id: reports.id,
				subjectKind: reports.subjectKind,
				subjectId: reports.subjectId,
				subjectText: reports.subjectText,
				subjectPath: reports.subjectPath,
				reason: reports.reason,
				createdAt: reports.createdAt,
				// the two people
				reporterId: reporters.id,
				reporterUsername: reporters.username,
				authorId: authors.id,
				authorUsername: authors.username,
				authorAdminBlockedAt: authors.adminBlockedAt,
			})
			// the open reports, with their reporters and authors
			.from(reports)
			.innerJoin(reporters, eq(reporters.id, reports.reporterUserId))
			.leftJoin(authors, eq(authors.id, reports.subjectAuthorUserId))
			.where(isNull(reports.resolvedAt))
			// the shown page of the table's order
			.orderBy(...toOpenReportOrder(adminReportsQuery))
			.limit(pageSize)
			.offset(offset)
	)
}

// the order of the table's sorted column, or the focused report first, and then the newest first
function toOpenReportOrder({ sortKey, descending, focusedReportId }: AdminReportsQuery): SQL[] {
	const newestFirst = [desc(reports.createdAt), desc(reports.id)]

	// a report with no author sorts as an empty name
	const sortOrder = toSortOrder(
		{ sortKey, descending },
		{
			reported: sql`${reports.createdAt}`,
			kind: toNameSortColumn(sql`${reports.subjectKind}::text`),
			author: toNameSortColumn(sql`coalesce(${authors.username}, '')`),
			reporter: toNameSortColumn(sql`${reporters.username}`),
		},
	)
	if (sortOrder.length > 0) {
		return [...sortOrder, ...newestFirst]
	}
	return focusedReportId ? [sql`(${reports.id} = ${focusedReportId}) desc`, ...newestFirst] : newestFirst
}
