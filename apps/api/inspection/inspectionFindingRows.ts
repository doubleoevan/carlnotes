// the Inspection Finding rows that the page read and the Fix Prompt read share: the columns a finding is selected with,
// the read's order, the filters of a Topic's findings, the Topic's repository and latest compared Inspection, and a row
// as every read returns it

import type { ratings } from "@carlnotes/contracts/enums"
import {
	type InspectionFinding,
	type InspectionFindingStatus,
	type InspectionFindingsResponse,
	type InspectionIssueType,
	MAX_FINDING_FIX_CHARS,
	MAX_FINDING_MECHANISM_CHARS,
	MAX_FINDING_TITLE_CHARS,
	toGitHubPermalink,
	toShownLines,
} from "@carlnotes/contracts/inspectionFindings"
import {
	FINDING_TYPE_SUBJECTS,
	type InspectionSubject,
	inspectionFindingTypes,
	inspectionSubjects,
} from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { authorizedRepositoryColumns } from "@carlnotes/db/inspectionMetadata"
import { toUnmergedFindingFilter } from "@carlnotes/db/inspectionReports"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspectionFindingRatings, inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import { restoreFindingServerNames, type ServerNames } from "@carlnotes/pipeline/inspections/serverPlaceholders"
import { toClippedText } from "@carlnotes/pipeline/podcast/podcastEpisodeScript"
import { and, asc, desc, eq, inArray, isNotNull, isNull, or, type SQL, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"

// each status's place in the read: open and reopened together, then fixed but unverified, fixed, and dismissed
export const INSPECTION_FINDING_STATUS_KEYS: Record<InspectionFindingStatus, number> = {
	reopened: 0,
	open: 0,
	fixedUnverified: 1,
	fixed: 2,
	dismissed: 3,
}

// the rank key of a finding with no rank, or of one whose status Carl does not rank, after every rank
export const UNRANKED_INSPECTION_FINDING_KEY = 2_147_483_647

// the status key and the rank key as the query computes them
export const inspectionFindingStatusKey = sql<number>`case ${inspectionFindings.status} ${sql.raw(
	Object.entries(INSPECTION_FINDING_STATUS_KEYS)
		.map(([status, key]) => `when '${status}' then ${key}`)
		.join(" "),
)} end`
export const inspectionFindingRankKey = sql<number>`case when ${inspectionFindings.status} in ('reopened', 'open') then coalesce(${inspectionFindings.severityRank}, ${sql.raw(String(UNRANKED_INSPECTION_FINDING_KEY))}) else ${sql.raw(String(UNRANKED_INSPECTION_FINDING_KEY))} end`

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
	skillEntries: inspectionFindings.skillEntries,
	securityProof: inspectionFindings.securityProof,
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
	isUnverified: sql<boolean>`coalesce((${lastSeenInspections.recoveryMetrics}->>'partial_recheck')='1' and ${inspectionFindings.evidenceDigest} is null,false)`,
	qualityEvidence: inspectionFindings.qualityEvidence,
	privateServerPlaceholders: inspectionFindings.privateServerPlaceholders,
}

// the read's order: the status key, Carl's ranks with the unranked after them, impact from high to low, the newest last
// seen first, and id. the impact enum is declared in its order, and the cursor's tuple compares in the same order
export const INSPECTION_FINDINGS_ORDER = [
	asc(inspectionFindingStatusKey),
	asc(inspectionFindingRankKey),
	asc(inspectionFindings.impact),
	desc(inspectionFindings.lastSeenAt),
	asc(inspectionFindings.id),
]

// the report card's Fix all order: severity from critical, declared in that order, hot path findings first among
// equals, then the read's order
const SEVERITY_ORDER = [
	asc(inspectionFindings.severity),
	desc(inspectionFindings.isOnHotPath),
	...INSPECTION_FINDINGS_ORDER,
]

// the order a read of findings asks for: the issues list's, or the report card's by severity
export type InspectionFindingsOrder = "list" | "severity" | "recent"

// a finding's row as the read selects it: every column but the Topic, the fingerprint, and the fix fields that only a
// Fix Prompt reads
export type InspectionFindingRow = Omit<
	typeof inspectionFindings.$inferSelect,
	| "topicId"
	| "fingerprint"
	| "hasCreditedTests"
	| "isPackagePathExcluded"
	| "fixSketch"
	| "fixGuidance"
	| "skillEntries"
	| "securityProof"
	| "evidenceDigest"
	| "fixEffort"
	// and the score's fields, which only the report card reads
	| "severity"
	| "isOnHotPath"
	// and the last seen Inspection, the symbol lines' hash, and the row's times, which the read never returns
	| "lastSeenInspectionId"
	| "symbolLinesHash"
	| "qualityEvidence"
	| "privateServerPlaceholders"
	| "affectedModules"
	| "affectedSites"
	| "createdAt"
	| "updatedAt"
> & {
	skillEntries?: (typeof inspectionFindings.$inferSelect)["skillEntries"]
	securityProof?: (typeof inspectionFindings.$inferSelect)["securityProof"]
	qualityEvidence?: (typeof inspectionFindings.$inferSelect)["qualityEvidence"]
	privateServerPlaceholders?: ServerNames | null
	// the joined commit subject, the cursor's epoch, and the reader's rating
	lastSeenCommitSubject: string | null
	lastSeenEpoch: string
	rating: (typeof ratings)[number] | null
	ratingNote: string | null
	isUnverified?: boolean
}

/**
 * Selects up to a limit of the findings a filter matches past an offset, in the read's order, each with the reader's
 * thumbs and note. A visitor joins no rating.
 */
export function selectInspectionFindingRows({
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
					: INSPECTION_FINDINGS_ORDER),
		)
		.limit(limit)
		.offset(offset)
}

// the findings a read filters to: the Topic, the statuses and the subject, every one if none, the issue types, and
// whether it holds only the findings the latest Inspection read
export type InspectionFindingsFilter = {
	issueTypes?: InspectionIssueType[]
	topicId: string
	statuses?: InspectionFindingStatus[]
	subject?: InspectionSubject
	isInspected?: boolean
}

/**
 * Returns the filters of a Topic's findings of the statuses, every status if none, of the subject if one, and only those
 * the latest Inspection read if asked.
 */
export function toFindingsFilters({
	issueTypes,
	topicId,
	statuses,
	subject,
	isInspected: shouldShowLatestReadOnly,
}: InspectionFindingsFilter): SQL[] {
	// the Topic without the findings that its latest report merged into another one, then the statuses if given
	const filters: SQL[] = [eq(inspectionFindings.topicId, topicId), toUnmergedFindingFilter(topicId)]
	if (statuses?.length) {
		filters.push(inArray(inspectionFindings.status, statuses))
	}

	// the issue types' subjects if given
	if (issueTypes?.length) {
		const issueTypeSubjects = inspectionSubjects.filter((inspectionSubject) => issueTypes.includes(inspectionSubject))
		filters.push(or(...issueTypeSubjects.map(toSubjectFilter)) ?? sql`false`)
	}

	// the subject's findings if given, and the findings the latest Inspection read if asked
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

/**
 * Reads the Topic's repository and its latest compared Inspection, whose counts every page returns.
 */
export async function readFindingContext(topicId: string): Promise<FindingContext> {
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

/**
 * Returns a finding as every read returns it: new if the latest compared Inspection first reported it, its permalink at
 * the commit of the Inspection that last saw it, and the real name of each private package server in its text.
 */
export function toInspectionFinding(
	findingRow: InspectionFindingRow,
	{ repository, latestInspectionId }: FindingContext,
	includeSecurityProof: boolean,
): InspectionFinding {
	// a finding always belongs to an inspection Topic, whose repository its permalink names
	if (!repository) {
		throw new Error(`inspection finding ${findingRow.id} has no Inspection Repository`)
	}
	const {
		firstInspectionId,
		qualityEvidence,
		skillEntries,
		securityProof,
		lastSeenEpoch: _lastSeenEpoch,
		severityRank: _severityRank,
		lastSeenAt,
		...finding
	} = restoreFindingServerNames(findingRow)
	const permalink = toGitHubPermalink({
		...repository,
		commitSha: findingRow.lastSeenCommitSha,
		filePath: findingRow.filePath,
		...toShownLines(findingRow),
	})
	return {
		...finding,
		...(skillEntries?.length ? { skillEntries } : {}),
		...(includeSecurityProof && securityProof?.behavior
			? {
					expectedBehavior: securityProof.behavior.expectedBehavior,
					testForm: securityProof.behavior.testForm,
					...(finding.status === "fixed" && securityProof.behavior.proofTest
						? { proofTest: securityProof.behavior.proofTest }
						: {}),
				}
			: {}),
		// a real name can be longer than its placeholder, so keep each text inside the length that the apps accept
		title: finding.title && toClippedText(finding.title, MAX_FINDING_TITLE_CHARS),
		mechanism: toClippedText(finding.mechanism, MAX_FINDING_MECHANISM_CHARS),
		fix: toClippedText(finding.fix, MAX_FINDING_FIX_CHARS),
		...(qualityEvidence?.relatedSubjects?.length ? { relatedSubjects: qualityEvidence.relatedSubjects } : {}),
		isNew: firstInspectionId !== null && firstInspectionId === latestInspectionId,
		lastSeenAt: lastSeenAt.toISOString(),
		permalink,
	}
}
