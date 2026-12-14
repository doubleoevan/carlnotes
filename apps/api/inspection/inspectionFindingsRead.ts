// the Inspection Findings read that the web list, the mobile list, and read_inspection_findings call: one page of a
// Topic's findings in the read's order, each with its title, the reader's thumbs, and its shown lines' GitHub permalink
// and without its fix sketch, how many findings the statuses match, and the latest compared Inspection's counts. the
// lists read numbered pages and read_inspection_findings reads by the cursor. its caller checks the Topic's access first

import {
	INSPECTION_FINDINGS_PAGE_SIZE,
	type InspectionFinding,
	type InspectionFindingStatus,
	type InspectionFindingsResponse,
	type InspectionIssueType,
	inspectionFindingImpacts,
	inspectionFindingStatuses,
	toInspectionFilterCounts,
} from "@carlnotes/contracts/inspectionFindings"
import { isPackageEvalFixturePath } from "@carlnotes/contracts/inspectionPackageChanges"
import { FINDING_TYPE_SUBJECTS } from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { inspectionFindings } from "@carlnotes/db/schema/inspections"
import { and, asc, count, desc, eq, inArray, type SQL, sql } from "drizzle-orm"
import { z } from "zod"
import { parseJsonCursor, toJsonCursor } from "../cursors"
import {
	INSPECTION_FINDING_STATUS_KEYS,
	INSPECTION_FINDINGS_ORDER,
	type InspectionFindingRow,
	type InspectionFindingsFilter,
	inspectionFindingRankKey,
	inspectionFindingStatusKey,
	readFindingContext,
	selectInspectionFindingRows,
	toFindingsFilters,
	toInspectionFinding,
	UNRANKED_INSPECTION_FINDING_KEY,
} from "./inspectionFindingRows"
import { readPublishedPackageChangeData, toPackageFilterCounts, toPackageIssuePage } from "./inspectionPackageChanges"

// a page's cursor: the last finding's status, Carl's rank of it, impact, last seen time in epoch seconds to the
// microsecond, and id. a cursor from before the ranks reads as unranked
const inspectionFindingsCursor = z.object({
	scope: z.string().optional(),
	sort: z.enum(["rank", "recent"]).optional(),
	status: z.enum(inspectionFindingStatuses),
	severityRank: z.int32().positive().nullable().default(null),
	impact: z.enum(inspectionFindingImpacts),
	lastSeenEpoch: z.string().regex(/^\d{1,12}(\.\d{1,6})?$/),
	id: z
		.string()
		.min(1)
		.max(128)
		.refine((id) => !id.includes("\0")),
})
type InspectionFindingsCursor = z.infer<typeof inspectionFindingsCursor>

// the statuses Carl ranks, which the read keeps together
const RANKED_STATUSES: InspectionFindingStatus[] = ["reopened", "open"]

// what a page read asks for: the findings it filters to, the reader, null for a visitor, the page after a cursor or a
// numbered page counted from 1, and the page size, fewer for read_inspection_findings's page that fits fewer
type ReadInspectionFindingsOptions = InspectionFindingsFilter & {
	includePackageChanges?: boolean
	userId: string | null
	// the page after a cursor or the numbered page, and its size
	sort?: "rank" | "recent"
	cursor?: string
	pageNumber?: number
	pageSize?: number
}

/**
 * Reads one page of a Topic's Inspection Findings by status, then Carl's ranks, then impact from high to low, then last
 * seen with the newest first, with a next cursor if more remain, how many findings the statuses match, and the latest
 * compared Inspection's counts. A page number reads that page, and a cursor reads the page after it. Returns null for a
 * cursor that does not parse.
 */
export async function readInspectionFindings({
	includePackageChanges,
	issueTypes,
	topicId,
	userId,
	statuses,
	subject,
	isInspected: shouldShowLatestReadOnly,
	sort = "rank",
	cursor,
	pageNumber,
	pageSize = INSPECTION_FINDINGS_PAGE_SIZE,
}: ReadInspectionFindingsOptions): Promise<InspectionFindingsResponse | null> {
	// a cursor that does not parse reads nothing
	const afterCursor = cursor ? parseJsonCursor(inspectionFindingsCursor, cursor) : null
	const scope = [topicId, subject, !!shouldShowLatestReadOnly, statuses?.toSorted(), sort]
	const filterKey = toFilterKey(scope, issueTypes)
	if (cursor && !isMatchingCursor(afterCursor, filterKey, sort)) {
		return null
	}

	// the Topic's findings of the statuses and the subject, and of those the ones after the cursor
	const statusFilters = toFindingsFilters({
		topicId,
		statuses,
		subject,
		issueTypes: includePackageChanges ? undefined : issueTypes,
		isInspected: shouldShowLatestReadOnly,
	})
	const pageFilter = afterCursor ? and(...statusFilters, toAfterCursorFilter(afterCursor)) : and(...statusFilters)

	// Numbered Tech Stack pages count package changes before applying the offset. Cursor reads retain finding semantics.
	if (includePackageChanges && pageNumber) {
		return readPackageIssues({
			topicId,
			userId,
			pageFilter,
			sort,
			pageNumber,
			pageSize,
			issueTypes,
			statuses,
			scopeFilter: and(...toFindingsFilters({ topicId, subject, isInspected: shouldShowLatestReadOnly })),
			includeUnlinkedPackageChanges: !subject && !shouldShowLatestReadOnly,
		})
	}

	// the page and one more finding, which says whether more remain, beside the count, the repository, and the latest
	// counts
	const [findingRows, [findingCountRow], findingContext, filterCounts] = await Promise.all([
		selectInspectionFindingRows({
			filter: pageFilter,
			order: sort === "recent" ? "recent" : "list",
			limit: pageSize + 1,
			offset: !afterCursor && pageNumber ? (pageNumber - 1) * pageSize : 0,
			userId,
		}),
		// how many findings the statuses match, whatever the page
		db
			.select({ findingCount: count() })
			.from(inspectionFindings)
			.where(and(...statusFilters)),
		readFindingContext(topicId),
		pageNumber
			? readInspectionFilterCounts({ topicId, statuses, issueTypes, subject, isInspected: shouldShowLatestReadOnly })
			: undefined,
	])

	// the page's findings, the cursor after its last if more remain, the count, and the latest counts
	const pageRows = findingRows.slice(0, pageSize)
	const lastRow = findingRows.length > pageSize ? pageRows.at(-1) : undefined
	return {
		filterCounts,
		findings: pageRows.map((findingRow) => toInspectionFinding(findingRow, findingContext)),
		nextCursor: lastRow ? toJsonCursor({ ...toCursor(lastRow), scope: filterKey, sort }) : null,
		findingCount: findingCountRow?.findingCount ?? 0,
		counts: findingContext.counts,
	}
}

// Keep existing cursors valid for a reader who selected no specific types.
function toFilterKey(scope: unknown[], issueTypes?: InspectionIssueType[]): string {
	return JSON.stringify(issueTypes ? [...scope, issueTypes.toSorted()] : scope)
}

// Older cursors predate the optional issue type filter.
function isMatchingCursor(cursor: { scope?: string } | null | undefined, scope: string, sort: string): boolean {
	return !!cursor && (cursor.scope ? cursor.scope === scope : sort !== "recent")
}

// Count status and type combinations without loading the issue text or individual rows from other pages.
async function readInspectionFilterCounts({
	topicId,
	statuses,
	subject,
	isInspected,
	issueTypes,
}: InspectionFindingsFilter): Promise<Record<string, number>> {
	// each status, finding type, and subject's count of the Topic's findings
	const { status, findingType, subject: storedSubject } = inspectionFindings
	const groups = await db
		.select({ status, findingType, subject: storedSubject, count: count() })
		.from(inspectionFindings)
		.where(and(...toFindingsFilters({ topicId, isInspected })))
		.groupBy(status, findingType, storedSubject)

	// the counts of the statuses and of the subject or issue types
	return toInspectionFilterCounts(
		groups.map((group) => ({
			status: group.status,
			types: [group.subject ?? FINDING_TYPE_SUBJECTS[group.findingType]],
			count: group.count,
		})),
		statuses,
		subject ? [subject] : issueTypes,
	)
}

// Load ordered IDs before paging. A shared finding can occur on both sides of a page boundary.
async function readPackageIssues({
	statuses,
	scopeFilter,
	issueTypes,
	topicId,
	userId,
	pageFilter,
	sort,
	pageNumber,
	pageSize,
	includeUnlinkedPackageChanges,
}: {
	// the Topic and the reader, and the page's filter, order, number, and size
	topicId: string
	userId: string | null
	pageFilter: SQL | undefined
	sort: "rank" | "recent"
	pageNumber: number
	pageSize: number
	// whether the page holds package changes no finding links, and the statuses, scope, and issue types it holds
	includeUnlinkedPackageChanges: boolean
	statuses?: InspectionFindingStatus[]
	scopeFilter: SQL | undefined
	issueTypes?: InspectionIssueType[]
}): Promise<InspectionFindingsResponse> {
	// the Topic's findings, its published package changes, and its repository and latest compared Inspection
	const [storedInspectionFindings, { page, replacedReviewFingerprints }, context] = await Promise.all([
		db
			.select({
				id: inspectionFindings.id,
				status: inspectionFindings.status,
				filePath: inspectionFindings.filePath,
				fingerprint: inspectionFindings.fingerprint,
			})
			.from(inspectionFindings)
			.where(scopeFilter)
			.orderBy(
				...(sort === "recent"
					? [desc(inspectionFindings.lastSeenAt), asc(inspectionFindings.id)]
					: INSPECTION_FINDINGS_ORDER),
			),
		readPublishedPackageChangeData(topicId, true),
		readFindingContext(topicId),
	])

	// Preserve closed history while showing one migration for all active versions.
	const visibleInspectionFindings = storedInspectionFindings.filter(
		({ status, fingerprint, filePath }) =>
			!isPackageEvalFixturePath(filePath) &&
			((status !== "open" && status !== "reopened") || !replacedReviewFingerprints?.has(fingerprint)),
	)
	// Closed findings retain their evidence but cannot request Fix Prompts.
	const { ids, inspectionPackageChanges, findingCount } = toPackageIssuePage(
		visibleInspectionFindings
			.filter(({ status }) => !statuses?.length || statuses.includes(status))
			.map(({ id }) => id),
		page.inspectionPackageChanges,
		includeUnlinkedPackageChanges && (!statuses?.length || statuses.includes("open")),
		(pageNumber - 1) * pageSize,
		pageSize,
		issueTypes,
		sort,
	)
	const selected = ids.length
		? await selectInspectionFindingRows({
				filter: and(pageFilter, inArray(inspectionFindings.id, ids)),
				limit: ids.length,
				userId,
				order: sort === "recent" ? "recent" : "list",
			})
		: []
	return {
		...page,
		filterCounts: toPackageFilterCounts(
			visibleInspectionFindings,
			page.inspectionPackageChanges,
			includeUnlinkedPackageChanges,
			statuses,
			issueTypes,
		),
		packageInspectionSnapshot: page.packageInspectionSnapshot && {
			...page.packageInspectionSnapshot,
			repository: context.repository,
		},
		inspectionPackageChanges,
		findings: selected.map((row) => toInspectionFinding(row, context)),
		findingCount,
		nextCursor: null,
		counts: context.counts,
	}
}

/**
 * Reads one of a Topic's Inspection Findings as the page read returns it, with the reader's thumbs, or null for no such
 * finding of the Topic.
 */
export async function readInspectionFinding({
	topicId,
	findingId,
	userId,
}: {
	topicId: string
	findingId: string
	userId: string | null
}): Promise<InspectionFinding | null> {
	const [inspectionFinding] = await readInspectionFindingsById({ topicId, findingIds: [findingId], userId })
	return inspectionFinding ?? null
}

/**
 * Reads the Inspection Findings of those ids that a Topic holds, each as the page read returns it, with the reader's
 * thumbs. An id the Topic does not hold reads nothing.
 */
export async function readInspectionFindingsById({
	topicId,
	findingIds,
	userId,
}: {
	topicId: string
	findingIds: string[]
	userId: string | null
}): Promise<InspectionFinding[]> {
	// the findings, with the Topic's repository and latest compared Inspection
	const findingsFilter = and(eq(inspectionFindings.topicId, topicId), inArray(inspectionFindings.id, findingIds))
	const [findingRows, findingContext] = await Promise.all([
		selectInspectionFindingRows({ filter: findingsFilter, limit: findingIds.length, userId }),
		readFindingContext(topicId),
	])

	// the published package changes, read once if any finding is a dependency finding
	const isStackHealthRow = ({ subject, findingType }: InspectionFindingRow): boolean =>
		(subject ?? FINDING_TYPE_SUBJECTS[findingType]) === "stackHealth"
	const packageChanges = findingRows.some(isStackHealthRow)
		? (await readPublishedPackageChangeData(topicId, true)).page.inspectionPackageChanges
		: []

	// each finding as the page read returns it. a dependency finding has the package change that the Issues table and a
	// podcast chapter's popup show
	return findingRows.map((findingRow) => {
		const inspectionFinding = toInspectionFinding(findingRow, findingContext)
		if (isStackHealthRow(findingRow)) {
			inspectionFinding.packageChange = packageChanges.find(
				(packageChange) => packageChange.inspectionFindingId === inspectionFinding.id,
			)
		}
		return inspectionFinding
	})
}

// the findings after the cursor in the read's order: the last seen time negated so the tuple compares ascending
function toAfterCursorFilter(afterCursor: InspectionFindingsCursor): SQL {
	const { impact, lastSeenEpoch, id } = afterCursor
	const { impact: impactColumn, lastSeenAt, id: idColumn } = inspectionFindings
	if (afterCursor.sort === "recent") {
		return sql`(-extract(epoch from ${lastSeenAt}), ${idColumn}) > (-(${lastSeenEpoch}::numeric), ${id})`
	}

	// the list's order compares the status, the rank, the impact, the last seen time, and the id
	const cursorStatusKey = INSPECTION_FINDING_STATUS_KEYS[afterCursor.status]
	const cursorRankKey = toRankKey(afterCursor)
	return sql`(${inspectionFindingStatusKey}, ${inspectionFindingRankKey}, ${impactColumn}, -extract(epoch from ${lastSeenAt}), ${idColumn}) > (${cursorStatusKey}::int, ${cursorRankKey}::int, ${impact}::inspection_finding_impact, -(${lastSeenEpoch}::numeric), ${id})`
}

// a finding's rank key as the query computes it: its rank if Carl ranks its status and ranked it, or after every rank
function toRankKey({ status, severityRank }: Pick<InspectionFindingRow, "status" | "severityRank">): number {
	return RANKED_STATUSES.includes(status)
		? (severityRank ?? UNRANKED_INSPECTION_FINDING_KEY)
		: UNRANKED_INSPECTION_FINDING_KEY
}

// the cursor after a finding
function toCursor({ status, severityRank, impact, lastSeenEpoch, id }: InspectionFindingRow): InspectionFindingsCursor {
	return { status, severityRank, impact, lastSeenEpoch, id }
}
