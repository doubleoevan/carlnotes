// one numbered page of a Tech Stack Topic's issues. a finding is one issue for each package change linked to it, or one
// issue on its own, and the package changes that no finding links follow every finding

import type {
	InspectionFindingStatus,
	InspectionFindingsResponse,
	InspectionIssueType,
} from "@carlnotes/contracts/inspectionFindings"
import { db } from "@carlnotes/db"
import { inspectionFindings } from "@carlnotes/db/schema/inspections"
import { and, asc, count, desc, eq, gt, inArray, lt, not, type SQL, sql } from "drizzle-orm"
import {
	INSPECTION_FINDINGS_ORDER,
	readFindingContext,
	selectInspectionFindingRows,
	toInspectionFinding,
} from "./inspectionFindingRows"
import {
	countPackageChangesByFinding,
	readPublishedPackageChangeData,
	toPackageFilterCounts,
	toPackageIssuePage,
} from "./inspectionPackageChanges"

// what a page of issues reads
type ReadPackageIssuesOptions = {
	// the Topic and the reader, and the page's order, number, and size
	topicId: string
	userId: string | null
	sort: "rank" | "recent"
	pageNumber: number
	pageSize: number
	// whether the page holds package changes no finding links, and the statuses, scope, and issue types it holds
	includeUnlinkedPackageChanges: boolean
	statuses?: InspectionFindingStatus[]
	scopeFilter: SQL | undefined
	issueTypes?: InspectionIssueType[]
}

/**
 * Reads one numbered page of a Tech Stack Topic's issues, with how many issues match and the count of each filter.
 */
export async function readPackageIssues({
	statuses,
	scopeFilter,
	issueTypes,
	topicId,
	userId,
	sort,
	pageNumber,
	pageSize,
	includeUnlinkedPackageChanges,
}: ReadPackageIssuesOptions): Promise<InspectionFindingsResponse> {
	// Read the published changes alongside the context for links and counts.
	const [{ page: packageChangePage, replacedReviewFingerprints }, findingContext] = await Promise.all([
		readPublishedPackageChangeData(topicId, true),
		readFindingContext(topicId),
	])

	// leave out an open finding that a package change's review replaced, and keep the closed ones
	const replacedReviewFilter = replacedReviewFingerprints?.size
		? and(
				inArray(inspectionFindings.status, ["open", "reopened"]),
				sql`${inspectionFindings.fingerprint} = any(${sql.param([...replacedReviewFingerprints])}::text[])`,
			)
		: undefined
	const visibleFilter = and(
		scopeFilter,
		eq(inspectionFindings.isPackagePathExcluded, false),
		replacedReviewFilter && not(replacedReviewFilter),
	)

	// how many issues each finding is: one for each linked package change that matches the issue types, or one if no
	// issue type or the stack health type is picked
	const issueCountByFindingId = countPackageChangesByFinding(packageChangePage.inspectionPackageChanges, issueTypes)
	const unlinkedFindingIssueCount = !issueTypes?.length || issueTypes.includes("stackHealth") ? 1 : 0
	const issueOffset = (pageNumber - 1) * pageSize
	const [findingCounts, findingsOnPage] = await Promise.all([
		readFindingCounts(visibleFilter, [
			...countPackageChangesByFinding(packageChangePage.inspectionPackageChanges).keys(),
		]),
		readFindingsOnPage({
			findingFilter: and(visibleFilter, statuses?.length ? inArray(inspectionFindings.status, statuses) : undefined),
			issueCountByFindingId,
			unlinkedFindingIssueCount,
			sort,
			issueOffset,
			pageSize,
		}),
	])

	// how many issues the findings of the statuses are, and how many come before the page's first finding
	const findingIssueCount = findingCounts
		.filter(({ status }) => !statuses?.length || statuses.includes(status))
		.reduce(
			(total, { id, count: findingCount }) =>
				total + findingCount * (issueCountByFindingId.get(id ?? "") ?? unlinkedFindingIssueCount),
			0,
		)
	const [firstFindingOnPage] = findingsOnPage
	const earlierIssueCount = firstFindingOnPage
		? firstFindingOnPage.lastIssuePosition - firstFindingOnPage.issueCount
		: findingIssueCount

	// the page's issues from its findings and the unlinked package changes. include the unlinked package changes only
	// if open issues are listed
	const toIssuePage = (findingIds: string[], pageOffset: number): ReturnType<typeof toPackageIssuePage> =>
		toPackageIssuePage(
			findingIds,
			packageChangePage.inspectionPackageChanges,
			includeUnlinkedPackageChanges && (!statuses?.length || statuses.includes("open")),
			pageOffset,
			pageSize,
			issueTypes,
			sort,
		)
	const { ids: pageFindingIds, inspectionPackageChanges } = toIssuePage(
		findingsOnPage.map(({ id }) => id),
		issueOffset - earlierIssueCount,
	)
	const unlinkedIssueCount = toIssuePage([], 0).findingCount

	// the full rows of the page's findings
	const inspectionFindingRows = pageFindingIds.length
		? await selectInspectionFindingRows({
				filter: and(eq(inspectionFindings.topicId, topicId), inArray(inspectionFindings.id, pageFindingIds)),
				limit: pageFindingIds.length,
				userId,
				order: sort === "recent" ? "recent" : "list",
			})
		: []
	return {
		...packageChangePage,
		filterCounts: toPackageFilterCounts(
			findingCounts,
			packageChangePage.inspectionPackageChanges,
			includeUnlinkedPackageChanges,
			statuses,
			issueTypes,
		),
		packageInspectionSnapshot: packageChangePage.packageInspectionSnapshot && {
			...packageChangePage.packageInspectionSnapshot,
			repository: findingContext.repository,
		},
		inspectionPackageChanges,
		findings: inspectionFindingRows.map((row) => toInspectionFinding(row, findingContext, false)),
		findingCount: findingIssueCount + unlinkedIssueCount,
		nextCursor: null,
		counts: findingContext.counts,
	}
}

// each status's count of the findings that no package change links, and one row for each finding that one links
function readFindingCounts(
	findingFilter: SQL | undefined,
	linkedFindingIds: string[],
): Promise<{ status: InspectionFindingStatus; id: string | null; count: number }[]> {
	// the finding's own id if a package change links it
	const linkedFindingId = linkedFindingIds.length
		? sql<
				string | null
			>`case when ${inArray(inspectionFindings.id, linkedFindingIds)} then ${inspectionFindings.id} end`
		: sql<string | null>`null::text`

	// count the findings of each status and linked id
	return (
		db
			.select({ status: inspectionFindings.status, id: linkedFindingId, count: count() })
			.from(inspectionFindings)
			.where(findingFilter)
			// group by the selected status and linked finding id
			.groupBy(sql`1`, sql`2`)
	)
}

// the findings whose issues fall on the page, each with its count of issues and the position of its last one
async function readFindingsOnPage({
	findingFilter,
	issueCountByFindingId,
	unlinkedFindingIssueCount,
	sort,
	issueOffset,
	pageSize,
}: {
	findingFilter: SQL | undefined
	issueCountByFindingId: Map<string, number>
	unlinkedFindingIssueCount: number
	sort: "rank" | "recent"
	issueOffset: number
	pageSize: number
}): Promise<{ id: string; issueCount: number; lastIssuePosition: number }[]> {
	// number the issues in the read's order
	const issueCountsJson = JSON.stringify(Object.fromEntries(issueCountByFindingId))
	const issueCount = sql<number>`coalesce((${issueCountsJson}::jsonb ->> ${inspectionFindings.id})::int, ${unlinkedFindingIssueCount}::int)`
	const findingOrder =
		sort === "recent" ? [desc(inspectionFindings.lastSeenAt), asc(inspectionFindings.id)] : INSPECTION_FINDINGS_ORDER
	const findingIssues = db
		.select({
			id: inspectionFindings.id,
			issueCount: issueCount.as("issue_count"),
			lastIssuePosition: sql<number>`(sum(${issueCount}) over (order by ${sql.join(findingOrder, sql`, `)}))::int`.as(
				"last_issue_position",
			),
		})
		.from(inspectionFindings)
		.where(findingFilter)
		.as("finding_issues")

	// keep the findings with an issue between the page's first and last positions
	return db
		.select()
		.from(findingIssues)
		.where(
			and(
				gt(findingIssues.issueCount, 0),
				gt(findingIssues.lastIssuePosition, issueOffset),
				lt(sql`${findingIssues.lastIssuePosition} - ${findingIssues.issueCount}`, issueOffset + pageSize),
			),
		)
		.orderBy(findingIssues.lastIssuePosition)
		.limit(pageSize)
}
