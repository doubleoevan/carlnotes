import { authorizedRepositoryColumns } from "@carlnotes/db/inspectionMetadata"

// the Inspection Findings read that the web list, the mobile list, and read_inspection_findings call: one page of a
// Topic's findings in the read's order, each with its title, the reader's thumbs, and its shown lines' GitHub permalink
// and without its fix sketch, how many findings the statuses match, and the latest compared Inspection's counts. the
// lists read numbered pages and read_inspection_findings reads by the cursor. its caller checks the Topic's access first

import type { ratings } from "@carlnotes/contracts/enums"
import { isPackageEvalFixturePath } from "@carlnotes/contracts/inspectionPackageChanges"
import {
	FINDING_TYPE_SUBJECTS,
	INSPECTION_FINDINGS_PAGE_SIZE,
	type InspectionFinding,
	type InspectionFindingStatus,
	type InspectionFindingsResponse,
	type InspectionFixEffort,
	type InspectionIssueType,
	type InspectionSubject,
	inspectionFindingImpacts,
	inspectionFindingStatuses,
	inspectionFindingTypes,
	inspectionSubjects,
	toGitHubPermalink,
	toInspectionFilterCounts,
	toShownLines,
} from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import {
	inspectionFindingRatings,
	inspectionFindings,
	inspectionRepositories,
	inspections,
} from "@carlnotes/db/schema/inspections"
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, or, type SQL, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { z } from "zod"
import { parseJsonCursor, toJsonCursor } from "../cursors"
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

// each status's place in the read: open and reopened together, then fixed but unverified, fixed, and dismissed
const STATUS_KEYS: Record<InspectionFindingStatus, number> = {
	reopened: 0,
	open: 0,
	fixedUnverified: 1,
	fixed: 2,
	dismissed: 3,
}

// the rank key of a finding with no rank, or of one whose status Carl does not rank, after every rank
const UNRANKED_KEY = 2_147_483_647

// the status key and the rank key as the query computes them
const statusKey = sql<number>`case ${inspectionFindings.status} ${sql.raw(
	Object.entries(STATUS_KEYS)
		.map(([status, key]) => `when '${status}' then ${key}`)
		.join(" "),
)} end`
const rankKey = sql<number>`case when ${inspectionFindings.status} in ('reopened', 'open') then coalesce(${inspectionFindings.severityRank}, ${sql.raw(String(UNRANKED_KEY))}) else ${sql.raw(String(UNRANKED_KEY))} end`

// the Inspection that last saw a finding, whose commit's subject the finding returns
const lastSeenInspections = alias(inspections, "last_seen_inspections")

// the columns a finding is returned from, with its last seen time as exact text for the cursor and the reader's thumbs
const findingColumns = {
	id: inspectionFindings.id,
	findingType: inspectionFindings.findingType,
	subject: inspectionFindings.subject,
	filePath: inspectionFindings.filePath,
	symbolName: inspectionFindings.symbolName,
	startLine: inspectionFindings.startLine,
	endLine: inspectionFindings.endLine,
	focusLine: inspectionFindings.focusLine,
	mechanism: inspectionFindings.mechanism,
	fix: inspectionFindings.fix,
	impact: inspectionFindings.impact,
	status: inspectionFindings.status,
	issueDismissalReason: inspectionFindings.issueDismissalReason,
	note: inspectionFindings.note,
	isNotInspected: inspectionFindings.isNotInspected,
	firstInspectionId: inspectionFindings.firstInspectionId,
	lastSeenCommitSha: inspectionFindings.lastSeenCommitSha,
	lastSeenCommitSubject: lastSeenInspections.commitSubject,
	lastSeenAt: inspectionFindings.lastSeenAt,
	lastSeenEpoch: sql<string>`extract(epoch from ${inspectionFindings.lastSeenAt})::text`,
	title: inspectionFindings.title,
	severityRank: inspectionFindings.severityRank,
	rating: inspectionFindingRatings.rating,
	ratingNote: inspectionFindingRatings.note,
}

// the read's order: the status key, Carl's ranks with the unranked after them, impact from high to low, the newest last
// seen first, and id. the impact enum is declared in its order, and the cursor's tuple compares in the same order
const FINDINGS_ORDER = [
	asc(statusKey),
	asc(rankKey),
	asc(inspectionFindings.impact),
	desc(inspectionFindings.lastSeenAt),
	asc(inspectionFindings.id),
]

// the report card's Fix all order: severity from critical, declared in that order, hot path findings first among
// equals, then the read's order
const SEVERITY_ORDER = [asc(inspectionFindings.severity), desc(inspectionFindings.isOnHotPath), ...FINDINGS_ORDER]

// the order a read of findings asks for: the issues list's, or the report card's by severity
export type InspectionFindingsOrder = "list" | "severity" | "recent"

// a finding's row as the read selects it: every column but the Topic, the fingerprint, and the fix fields that only a
// Fix Prompt reads
type InspectionFindingRow = Omit<
	typeof inspectionFindings.$inferSelect,
	| "topicId"
	| "fingerprint"
	| "fixSketch"
	| "fixGuidance"
	| "evidenceDigest"
	| "fixEffort"
	// and the score's fields, which only the report card reads
	| "severity"
	| "isOnHotPath"
	// and the last seen Inspection, the symbol lines' hash, and the row's times, which the read never returns
	| "lastSeenInspectionId"
	| "symbolLinesHash"
	| "qualityEvidence"
	| "affectedModules"
	| "affectedSites"
	| "createdAt"
	| "updatedAt"
> & {
	// the joined commit subject, the cursor's epoch, and the reader's rating
	lastSeenCommitSubject: string | null
	lastSeenEpoch: string
	rating: (typeof ratings)[number] | null
	ratingNote: string | null
}

// select up to a limit of the findings a filter matches past an offset, in the read's order, each with the reader's
// thumbs and note. a visitor joins no rating
function selectInspectionFindingRows({
	filter,
	limit,
	offset = 0,
	userId,
	order = "list",
}: {
	filter: SQL | undefined
	limit: number
	offset?: number
	userId: string | null
	order?: InspectionFindingsOrder
}): Promise<InspectionFindingRow[]> {
	const readerRatingFilter = userId ? eq(inspectionFindingRatings.userId, userId) : sql`false`

	// the findings with the commit subject that last saw each and the reader's rating, in the read's order
	return db
		.select(findingColumns)
		.from(inspectionFindings)
		.leftJoin(lastSeenInspections, eq(lastSeenInspections.id, inspectionFindings.lastSeenInspectionId))
		.leftJoin(
			inspectionFindingRatings,
			and(eq(inspectionFindingRatings.inspectionFindingId, inspectionFindings.id), readerRatingFilter),
		)
		.where(filter)
		.orderBy(
			...(order === "recent"
				? [desc(inspectionFindings.lastSeenAt), asc(inspectionFindings.id)]
				: order === "severity"
					? SEVERITY_ORDER
					: FINDINGS_ORDER),
		)
		.limit(limit)
		.offset(offset)
}

// what a page read asks for: the reader, null for a visitor, the page after a cursor or a numbered page counted from 1,
// and the page size, fewer for read_inspection_findings's page that fits fewer
type ReadInspectionFindingsOptions = {
	includePackageChanges?: boolean
	issueTypes?: InspectionIssueType[]
	topicId: string
	userId: string | null
	// the statuses and the subject the page holds, every one if none, and whether it holds only the findings the latest
	// Inspection read
	statuses?: InspectionFindingStatus[]
	subject?: InspectionSubject
	isInspected?: boolean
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
}: Pick<ReadInspectionFindingsOptions, "topicId" | "statuses" | "subject" | "isInspected" | "issueTypes">): Promise<
	Record<string, number>
> {
	const { status, findingType, subject: storedSubject } = inspectionFindings
	const groups = await db
		.select({ status, findingType, subject: storedSubject, count: count() })
		.from(inspectionFindings)
		.where(and(...toFindingsFilters({ topicId, isInspected })))
		.groupBy(status, findingType, storedSubject)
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
	topicId: string
	userId: string | null
	pageFilter: SQL | undefined
	sort: "rank" | "recent"
	pageNumber: number
	pageSize: number
	includeUnlinkedPackageChanges: boolean
	statuses?: InspectionFindingStatus[]
	scopeFilter: SQL | undefined
	issueTypes?: InspectionIssueType[]
}): Promise<InspectionFindingsResponse> {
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
				...(sort === "recent" ? [desc(inspectionFindings.lastSeenAt), asc(inspectionFindings.id)] : FINDINGS_ORDER),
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
	const findingFilter = and(eq(inspectionFindings.topicId, topicId), eq(inspectionFindings.id, findingId))
	const [[findingRow], findingContext] = await Promise.all([
		selectInspectionFindingRows({ filter: findingFilter, limit: 1, userId }),
		readFindingContext(topicId),
	])
	if (!findingRow) {
		return null
	}
	// Podcast chapter popups need the same published dependency evidence as the Issues table.
	const finding = toInspectionFinding(findingRow, findingContext)
	if ((findingRow.subject ?? FINDING_TYPE_SUBJECTS[findingRow.findingType]) === "stackHealth") {
		const { page } = await readPublishedPackageChangeData(topicId, true)
		finding.packageChange = page.inspectionPackageChanges.find(
			(packageChange) => packageChange.inspectionFindingId === findingId,
		)
	}
	return finding
}

// a finding as every read returns it, with the fix sketch only a Fix Prompt quotes and the fix effort whose model lines
// it shows
export type FixPromptFinding = {
	finding: InspectionFinding
	fixSketch: string | null
	fixGuidance?: string | null
	fixEffort: InspectionFixEffort | null
}

// what an export's read asks for: the Topic and the reader, then the statuses and the subject, every one if none
type FixPromptFindingsOptions = {
	selectedIds?: string[]
	topicId: string
	userId: string
	statuses?: InspectionFindingStatus[]
	subject?: InspectionSubject
	// the read's order, whether it keeps only the findings the latest Inspection read, and how many it reads at most
	order?: InspectionFindingsOrder
	isInspected?: boolean
	limit: number
}

/**
 * Reads up to a limit of a Topic's Inspection Findings of the statuses, every status if none, in the read's order, each
 * with its fix sketch and the reader's thumbs. `isInspected` keeps only the findings the latest Inspection read.
 */
export async function readFixPromptFindings({
	topicId,
	userId,
	statuses,
	subject,
	order,
	isInspected: shouldShowLatestReadOnly,
	selectedIds,
	limit,
}: FixPromptFindingsOptions): Promise<FixPromptFinding[]> {
	// the Topic's findings of the list's statuses, every status if none, of the subject if one, and only those the latest
	// Inspection read if asked
	const findingsFilter = and(
		...toFindingsFilters({ topicId, statuses, subject, isInspected: shouldShowLatestReadOnly }),
		selectedIds ? inArray(inspectionFindings.id, selectedIds) : undefined,
	)

	// Limit decryption to the same ordered findings that the export returns.
	const [findingRows, findingContext] = await Promise.all([
		selectInspectionFindingRows({ filter: findingsFilter, limit, userId, order }),
		readFindingContext(topicId),
	])
	if (!findingRows.length) {
		return []
	}
	const fixFieldRows = await db
		.select({
			id: inspectionFindings.id,
			fixSketch: inspectionFindings.fixSketch,
			fixEffort: inspectionFindings.fixEffort,
			fixGuidance: inspectionFindings.fixGuidance,
		})
		.from(inspectionFindings)
		.where(
			and(
				eq(inspectionFindings.topicId, topicId),
				inArray(
					inspectionFindings.id,
					findingRows.map((row) => row.id),
				),
			),
		)

	// each finding with its fix sketch and fix effort
	const fixFieldsById = new Map(fixFieldRows.map((fixFieldRow) => [fixFieldRow.id, fixFieldRow]))
	return findingRows.map((findingRow) => ({
		finding: toInspectionFinding(findingRow, findingContext),
		fixSketch: fixFieldsById.get(findingRow.id)?.fixSketch ?? null,
		fixGuidance: fixFieldsById.get(findingRow.id)?.fixGuidance,
		fixEffort: fixFieldsById.get(findingRow.id)?.fixEffort ?? null,
	}))
}

// the filters of a Topic's findings of the statuses, every status if none, of the subject if one, and only those the
// latest Inspection read if asked
function toFindingsFilters({
	issueTypes,
	topicId,
	statuses,
	subject,
	isInspected: shouldShowLatestReadOnly,
}: Pick<ReadInspectionFindingsOptions, "topicId" | "statuses" | "subject" | "isInspected" | "issueTypes">): SQL[] {
	// the Topic, then the statuses if given
	const filters: SQL[] = [eq(inspectionFindings.topicId, topicId)]
	if (statuses?.length) {
		filters.push(inArray(inspectionFindings.status, statuses))
	}

	// the subject's findings if given, and the findings the latest Inspection read if asked
	if (issueTypes?.length) {
		const subjects = inspectionSubjects.filter((value) => issueTypes.includes(value))
		filters.push(or(...subjects.map(toSubjectFilter)) ?? sql`false`)
	}
	if (subject) {
		filters.push(toSubjectFilter(subject))
	}
	if (shouldShowLatestReadOnly) {
		filters.push(eq(inspectionFindings.isNotInspected, false))
	}
	return filters
}

// the findings of a subject: those that name it, and those that name none whose finding type reads as it
function toSubjectFilter(subject: InspectionSubject): SQL {
	const subjectFindingTypes = inspectionFindingTypes.filter(
		(findingType) => FINDING_TYPE_SUBJECTS[findingType] === subject,
	)
	const defaultFilter = subjectFindingTypes.length
		? and(isNull(inspectionFindings.subject), inArray(inspectionFindings.findingType, subjectFindingTypes))
		: undefined
	return or(eq(inspectionFindings.subject, subject), defaultFilter) ?? eq(inspectionFindings.subject, subject)
}

// the Inspection Repository a permalink names, and the latest Inspection whose comparison wrote its counts
type FindingContext = {
	repository: { githubOwner: string; githubName: string } | undefined
	latestInspectionId: string | null
	counts: InspectionFindingsResponse["counts"]
}

// read the Topic's repository and its latest compared Inspection, whose counts every page returns
async function readFindingContext(topicId: string): Promise<FindingContext> {
	const [[repository], [latestInspection]] = await Promise.all([
		db
			.select({
				githubOwner: authorizedRepositoryColumns.githubOwner,
				githubName: authorizedRepositoryColumns.githubName,
			})
			.from(inspectionRepositories)
			.where(eq(inspectionRepositories.topicId, topicId)),
		db
			.select({ id: inspections.id, findingCounts: inspections.findingCounts })
			.from(inspections)
			.where(and(eq(inspections.topicId, topicId), isNotNull(inspections.findingsWrittenAt)))
			.orderBy(desc(inspections.startedAt))
			.limit(1),
	])
	return {
		repository,
		latestInspectionId: latestInspection?.id ?? null,
		counts: latestInspection?.findingCounts ?? null,
	}
}

// the findings after the cursor in the read's order: the last seen time negated so the tuple compares ascending
function toAfterCursorFilter(afterCursor: InspectionFindingsCursor): SQL {
	const { impact, lastSeenEpoch, id } = afterCursor
	const { impact: impactColumn, lastSeenAt, id: idColumn } = inspectionFindings
	if (afterCursor.sort === "recent") {
		return sql`(-extract(epoch from ${lastSeenAt}), ${idColumn}) > (-(${lastSeenEpoch}::numeric), ${id})`
	}
	const cursorStatusKey = STATUS_KEYS[afterCursor.status]
	const cursorRankKey = toRankKey(afterCursor)
	return sql`(${statusKey}, ${rankKey}, ${impactColumn}, -extract(epoch from ${lastSeenAt}), ${idColumn}) > (${cursorStatusKey}::int, ${cursorRankKey}::int, ${impact}::inspection_finding_impact, -(${lastSeenEpoch}::numeric), ${id})`
}

// a finding's rank key as the query computes it: its rank if Carl ranks its status and ranked it, or after every rank
function toRankKey({ status, severityRank }: Pick<InspectionFindingRow, "status" | "severityRank">): number {
	return RANKED_STATUSES.includes(status) ? (severityRank ?? UNRANKED_KEY) : UNRANKED_KEY
}

// the cursor after a finding
function toCursor({ status, severityRank, impact, lastSeenEpoch, id }: InspectionFindingRow): InspectionFindingsCursor {
	return { status, severityRank, impact, lastSeenEpoch, id }
}

// a finding as every read returns it: new if the latest compared Inspection first reported it, and its permalink at the
// commit of the Inspection that last saw it
function toInspectionFinding(
	findingRow: InspectionFindingRow,
	{ repository, latestInspectionId }: FindingContext,
): InspectionFinding {
	// a finding always belongs to an inspection Topic, whose repository its permalink names
	if (!repository) {
		throw new Error(`inspection finding ${findingRow.id} has no Inspection Repository`)
	}
	const {
		firstInspectionId,
		lastSeenEpoch: _lastSeenEpoch,
		severityRank: _severityRank,
		lastSeenAt,
		...finding
	} = findingRow
	const permalink = toGitHubPermalink({
		...repository,
		commitSha: findingRow.lastSeenCommitSha,
		filePath: findingRow.filePath,
		...toShownLines(findingRow),
	})
	return {
		...finding,
		isNew: firstInspectionId !== null && firstInspectionId === latestInspectionId,
		lastSeenAt: lastSeenAt.toISOString(),
		permalink,
	}
}
