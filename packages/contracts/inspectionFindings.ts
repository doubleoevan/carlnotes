// Inspection Findings: the enums a finding reads as, its field limits, its shown lines and their GitHub permalink, the
// latest Inspection's counts, the shapes of the findings reads and updates, and the issues list's filter counts. a
// response enum that a later inspection kind or rule extends is a display enum, so an older app reads a new value as a
// label

import { z } from "zod"
import { type InspectionModel, ratings } from "./enums"
import { inspectionFindingTypes, inspectionSubjects } from "./inspectionKinds"
import { type InspectionPackageChange, inspectionPackageChange, packageChangeKinds } from "./inspectionPackageChanges"
import { inspectionSubjectDisplay } from "./inspections"
import { securityProofFields } from "./securityProof"
import { displayEnum } from "./tolerantReads"

// the symbol name of top-level code that no function encloses
export const MODULE_SYMBOL_NAME = "<module>"

// an Inspection Finding's field limits
export const MAX_FINDING_TITLE_CHARS = 80
export const MAX_FINDING_MECHANISM_CHARS = 300
export const MAX_FINDING_FIX_CHARS = 1_000
export const MAX_FINDING_NOTE_CHARS = 200
export const MAX_FIX_SKETCH_LINES = 15

// the lines a finding shows on each side of its focus line, the page size of the findings read by the cursor, and the
// page size of the numbered pages the findings list shows
const SHOWN_LINES_AROUND_FOCUS = 7
export const INSPECTION_FINDINGS_PAGE_SIZE = 50
export const INSPECTION_FINDINGS_LIST_PAGE_SIZE = 10
export const INSPECTION_FINDINGS_FEED_PAGE_SIZE = 5

// an Inspection Finding's status in the read's order, its impact from high to low, and a dismissal's reason
export const inspectionFindingStatuses = ["reopened", "open", "fixedUnverified", "fixed", "dismissed"] as const
export type InspectionFindingStatus = (typeof inspectionFindingStatuses)[number]

// the statuses of an Inspection Finding that still needs a fix, which make its podcast episode chapter actionable
export const actionableInspectionFindingStatuses: InspectionFindingStatus[] = ["reopened", "open"]

// the statuses that a recheck can change. a fixed or dismissed finding that is not reported stays as it is
export const recheckableInspectionFindingStatuses: InspectionFindingStatus[] = [
	...actionableInspectionFindingStatuses,
	"fixedUnverified",
]
export const inspectionFindingImpacts = ["high", "medium", "low"] as const
export type InspectionFindingImpact = (typeof inspectionFindingImpacts)[number]

// each impact's name, as a finding's popup reads it in its metadata line
export const INSPECTION_FINDING_IMPACT_NAMES: Record<InspectionFindingImpact, string> = {
	high: "High",
	medium: "Medium",
	low: "Low",
}

// each impact on its own, as the email reads it
export const INSPECTION_FINDING_IMPACT_LABELS: Record<InspectionFindingImpact, string> = {
	high: `${INSPECTION_FINDING_IMPACT_NAMES.high} impact`,
	medium: `${INSPECTION_FINDING_IMPACT_NAMES.medium} impact`,
	low: `${INSPECTION_FINDING_IMPACT_NAMES.low} impact`,
}

// an Inspection Finding's severity from the worst, its impact times how often its code runs
export const inspectionFindingSeverities = ["critical", "high", "medium", "low"] as const
export type InspectionFindingSeverity = (typeof inspectionFindingSeverities)[number]

// how much work an Inspection Finding's fix takes, from the least to the most, which picks its Fix Prompt's model
// lines
export const inspectionFixEfforts = ["small", "medium", "large"] as const
export type InspectionFixEffort = (typeof inspectionFixEfforts)[number]
export const inspectionDismissalReasons = ["wontFix", "falsePositive"] as const
export type InspectionDismissalReason = (typeof inspectionDismissalReasons)[number]

// what an Inspection Finding Event records
export const inspectionFindingEventKinds = [
	"reported",
	"markedFixed",
	"confirmedFixed",
	"reopened",
	"dismissed",
	"restored",
] as const
export type InspectionFindingEventKind = (typeof inspectionFindingEventKinds)[number]

// what a finding pass used: its turns, its compactions, and its tokens by price
export type InspectionFindingUsage = InspectionTurnUsage & {
	fileRoute?: string
	writtenLeads?: number
	discoveryMicros?: number
	analysisMicros?: number
	skillMicros?: number
	skillPairs?: number
	reusedSkillPairs?: number
	missingBytes?: number
	writtenNotes?: number
	reusedNotes?: number
	strongLeads?: number
	weakLeads?: number
	dueLeads?: number
	resolvedLeads?: number
	unresolvedLeads?: number
	// the tool sessions that ended without a verdict, counted by public model and failed rule
	endedLeadSessions?: Record<string, number>
	initialEstimateCents?: number
	revisedEstimateCents?: number
	matchedOpenIssues?: number
	missedOpenIssues?: number
	unknownOpenIssues?: number

	policyVersion?: number
	policyKey?: string
	inspectionModel?: InspectionModel
	scanners?: Record<string, { version: number; files: number; hits: number; outcome: "hits" | "empty" | "failed" }>
	bySubject?: Record<string, InspectionSubjectUsage>
	inheritedDollars?: number
}

export type InspectionSubjectUsage = InspectionTurnUsage & {
	sharedTurns?: number
	coverage?: "noEvidence" | "unread" | "incomplete" | "read"
	dollars: number
	filesRead: number
	scopeFiles: number
	scopeBytes: number
	findings: number
}

type InspectionTurnUsage = {
	turnCount: number
	compactionCount: number
	inputTokens: number
	cacheReadTokens: number
	cacheWriteTokens: number
	outputTokens: number
}

// the finding type's response enum, which a later inspection kind or rule extends
const inspectionFindingTypeDisplay = displayEnum(inspectionFindingTypes)

// a run of lines in a file, both ends counted
export type LineRange = { startLine: number; endLine: number }

/**
 * Returns the lines a finding shows: the lines before its focus line, that line, and the lines after it, in a window
 * that shifts to stay inside the finding's range. A range shorter than the window shows whole.
 */
export function toShownLines({ startLine, endLine, focusLine }: LineRange & { focusLine: number }): LineRange {
	// a range no longer than the window shows whole
	const windowLength = SHOWN_LINES_AROUND_FOCUS * 2 + 1
	if (endLine - startLine + 1 <= windowLength) {
		return { startLine, endLine }
	}

	// otherwise the window centers on the focus line and shifts back inside the range
	const lastWindowStart = endLine - windowLength + 1
	const windowStart = Math.min(Math.max(focusLine - SHOWN_LINES_AROUND_FOCUS, startLine), lastWindowStart)
	return { startLine: windowStart, endLine: windowStart + windowLength - 1 }
}

/**
 * Returns a file's name without its folders, as "membersRoute.ts" for "apps/api/team/membersRoute.ts".
 */
export function toFileName(filePath: string): string {
	return filePath.split("/").at(-1) || filePath
}

/**
 * Returns the GitHub permalink of a run of lines in a repository's file at a commit.
 */
export function toGitHubPermalink({
	githubOwner,
	githubName,
	commitSha,
	filePath,
	startLine,
	endLine,
}: LineRange & { githubOwner: string; githubName: string; commitSha: string; filePath: string }): string {
	// each path segment is encoded, and the slashes between them are kept
	const encodedPath = filePath.split("/").map(encodeURIComponent).join("/")
	return `${toGitHubRepositoryUrl({ githubOwner, githubName })}/blob/${commitSha}/${encodedPath}#L${startLine}-L${endLine}`
}

/**
 * Returns the url of a GitHub repository.
 */
export function toGitHubRepositoryUrl({
	githubOwner,
	githubName,
}: {
	githubOwner: string
	githubName: string
}): string {
	return `https://github.com/${githubOwner}/${githubName}`
}

// an Inspection Finding as every read returns it, with its shown lines' permalink and without its fix sketch
import { inspectionSkillEntry } from "./inspectionSkills"

const inspectionFinding = z.object({
	skillEntries: z.array(inspectionSkillEntry).optional(),
	id: z.string(),
	findingType: inspectionFindingTypeDisplay,
	subject: inspectionSubjectDisplay.nullable().optional(),
	relatedSubjects: z.array(z.enum(inspectionSubjects)).optional(),
	packageChange: inspectionPackageChange.optional(),
	filePath: z.string(),
	symbolName: z.string(),
	startLine: z.number().int().positive(),
	endLine: z.number().int().positive(),
	focusLine: z.number().int().positive(),
	mechanism: z.string().max(MAX_FINDING_MECHANISM_CHARS),
	fix: z.string().max(MAX_FINDING_FIX_CHARS),
	...securityProofFields,
	impact: z.enum(inspectionFindingImpacts),
	status: z.enum(inspectionFindingStatuses),
	issueDismissalReason: z.enum(inspectionDismissalReasons).nullable(),
	note: z.string().max(MAX_FINDING_NOTE_CHARS).nullable(),
	// whether the latest Inspection left the finding's file outside what it read, and whether that Inspection first
	// reported it
	isNotInspected: z.boolean(),
	isUnverified: z.boolean().optional(),
	isNew: z.boolean(),
	lastSeenCommitSha: z.string(),
	// the first line of that commit's message, null if GitHub did not return it. absent from an api older than the field
	lastSeenCommitSubject: z.string().nullable().optional(),
	lastSeenAt: z.string(),
	permalink: z.string(),
	// a few plain words that say what goes wrong, null until a model writes them after the finding pass, and the reader's
	// own thumbs and the words beside them, null if none or signed out. each is absent from an api older than the field
	title: z.string().max(MAX_FINDING_TITLE_CHARS).nullable().optional(),
	rating: z.enum(ratings).nullable().optional(),
	ratingNote: z.string().nullable().optional(),
})
export type InspectionFinding = z.infer<typeof inspectionFinding>

// the latest Inspection's counts of what changed
export const inspectionFindingCounts = z.object({
	newCount: z.number().int().nonnegative(),
	fixedCount: z.number().int().nonnegative(),
	stillOpenCount: z.number().int().nonnegative(),
	reopenedCount: z.number().int().nonnegative(),
})
export type InspectionFindingCounts = z.infer<typeof inspectionFindingCounts>

/**
 * Formats the nonzero counts shared by the inspection summary and its email.
 */
export function toInspectionFindingCountsText(
	{ newCount, fixedCount, stillOpenCount, reopenedCount }: Partial<InspectionFindingCounts>,
	separator: string,
): string {
	return [
		newCount && `${newCount} new`,
		fixedCount && `${fixedCount} fixed`,
		stillOpenCount && `${stillOpenCount} still open`,
		reopenedCount && `${reopenedCount} reopened`,
	]
		.filter(Boolean)
		.join(separator)
}

// the findings read's query: one or more statuses, comma separated, and either the cursor of the page before or the
// number of a list page, counted from 1
const issueTypes = [...inspectionSubjects, ...packageChangeKinds] as const
export type InspectionIssueType = (typeof issueTypes)[number]
export const inspectionFindingsQuery = z.object({
	issueTypes: z
		.string()
		.max(400)
		.optional()
		.transform((issueTypesText) => issueTypesText?.split(",").filter(Boolean))
		.pipe(z.array(z.enum(issueTypes)).max(issueTypes.length).optional()),
	statuses: z
		.string()
		.optional()
		.transform((statuses) => statuses?.split(",").filter(Boolean))
		.pipe(z.array(z.enum(inspectionFindingStatuses)).optional()),
	cursor: z.string().optional(),
	page: z.coerce.number().int().min(1).max(10_000).optional(),
	pageSize: z.coerce
		.number()
		.pipe(z.literal([INSPECTION_FINDINGS_FEED_PAGE_SIZE, INSPECTION_FINDINGS_LIST_PAGE_SIZE]))
		.optional(),
	// one subject that narrows the findings, from a report card's row, and only the findings the latest Inspection read,
	// which are the ones the report card counts
	subject: z.enum(inspectionSubjects).optional(),
	isInspected: z.enum(["true"]).optional(),
	sort: z.enum(["rank", "recent"]).optional(),
})

// one page of a Topic's Inspection Findings, the next cursor if more remain, how many findings the statuses match, and
// the latest Inspection's counts
export const inspectionFindingsResponse = z.object({
	filterCounts: z.record(z.string(), z.number().int().nonnegative()).optional(),
	inspectionPackageChanges: z.array(inspectionPackageChange).optional(),
	isPackageCoverageIncomplete: z.boolean().optional(),
	packageInspectionSnapshot: z
		.object({
			date: z.string(),
			commitSha: z.string().nullable(),
			repository: z.object({ githubOwner: z.string(), githubName: z.string() }).optional(),
		})
		.optional(),
	findings: z.array(inspectionFinding),
	nextCursor: z.string().nullable(),
	findingCount: z.number().int().nonnegative(),
	counts: inspectionFindingCounts.nullable(),
	// whether the signed-in reader may read the findings' Fix Prompts and update the findings, which a list away from
	// the Topic's page reads here. absent for a visitor and from an api older than the fields
	canReadFixPrompts: z.boolean().optional(),
	canUpdateInspectionFindings: z.boolean().optional(),
})
export type InspectionFindingsResponse = z.infer<typeof inspectionFindingsResponse>

// one row of an issue list: a finding, a finding with one of its package changes, or a package change without a finding
export type InspectionIssue = { inspectionFinding?: InspectionFinding; packageChange?: InspectionPackageChange }

/**
 * Returns the issues of a page of findings.
 * Each package change is one issue, and so is each finding without a package change.
 */
export function toInspectionIssues({
	findings,
	inspectionPackageChanges = [],
}: Pick<InspectionFindingsResponse, "findings" | "inspectionPackageChanges">): InspectionIssue[] {
	// turn each finding into its issues, one for each of its package changes
	const inspectionFindingIssues = findings.flatMap((pageFinding): InspectionIssue[] => {
		const linkedPackageChanges = inspectionPackageChanges.filter(
			(packageChange) => packageChange.inspectionFindingId === pageFinding.id,
		)
		return linkedPackageChanges.length
			? linkedPackageChanges.map((packageChange) => ({ inspectionFinding: pageFinding, packageChange }))
			: [{ inspectionFinding: pageFinding }]
	})

	// add the package changes that no finding covers
	const unlinkedPackageChangeIssues = inspectionPackageChanges
		.filter((packageChange) => !packageChange.inspectionFindingId)
		.map((packageChange) => ({ packageChange }))
	return [...inspectionFindingIssues, ...unlinkedPackageChangeIssues]
}

/**
 * Returns the title of an issue: the summary of its package change or the title of its finding.
 * An issue whose finding has no title yet shows the finding's mechanism.
 */
export function toInspectionIssueTitle({
	inspectionFinding: finding,
	packageChange,
}: {
	inspectionFinding?: Pick<InspectionFinding, "title" | "mechanism">
	packageChange?: Pick<InspectionPackageChange, "packageChangeSummary">
}): string {
	return packageChange?.packageChangeSummary ?? finding?.title ?? finding?.mechanism ?? ""
}
export type InspectionPackageChangePage = Pick<
	InspectionFindingsResponse,
	"inspectionPackageChanges" | "isPackageCoverageIncomplete" | "packageInspectionSnapshot"
>

// a dismissal's request, which names its reason
export const inspectionFindingDismissPayload = z.object({ issueDismissalReason: z.enum(inspectionDismissalReasons) })

// one Inspection Finding as its popup reads it, by its id
export const inspectionFindingResponse = z.object({ finding: inspectionFinding })
export type InspectionFindingResponse = z.infer<typeof inspectionFindingResponse>

// the most Inspection Findings one read by id holds, more than a podcast episode's chapters narrate
const INSPECTION_FINDINGS_BY_ID_LIMIT = 50

// the ids of the Inspection Findings a podcast episode's chapters narrate, comma-separated, read in one request
export const inspectionFindingsByIdQuery = z.object({
	ids: z
		.string()
		.max(INSPECTION_FINDINGS_BY_ID_LIMIT * 129)
		.transform((commaSeparatedFindingIds) => commaSeparatedFindingIds.split(",").filter(Boolean))
		.pipe(z.array(z.string().max(128)).min(1).max(INSPECTION_FINDINGS_BY_ID_LIMIT)),
})

// the Inspection Findings of those ids that the Topic holds, each as its popup reads it
export const inspectionFindingsByIdResponse = z.object({ findings: z.array(inspectionFinding) })
export type InspectionFindingsByIdResponse = z.infer<typeof inspectionFindingsByIdResponse>

// an update the finding's status no longer allows: why, and the status the finding has now
export const inspectionFindingUpdateRefusalResponse = z.object({
	error: z.string(),
	findingStatus: z.enum(inspectionFindingStatuses),
})
export type InspectionFindingUpdateRefusalResponse = z.infer<typeof inspectionFindingUpdateRefusalResponse>

/**
 * Counts each status under the checked types and each type under the checked statuses. Reopened issues count as Open.
 */
export function toInspectionFilterCounts(
	groups: { status: InspectionFindingStatus; types: InspectionIssueType[]; count: number }[],
	statuses?: InspectionFindingStatus[],
	issueTypes?: InspectionIssueType[],
): Record<string, number> {
	// count each group once under its status and once under each of its types
	const counts: Record<string, number> = {}
	for (const { status, types, count } of groups) {
		// An issue matching two checked types still contributes once to its status.
		if (!issueTypes?.length || types.some((issueType) => issueTypes.includes(issueType))) {
			const key = actionableInspectionFindingStatuses.includes(status) ? "actionable" : status
			counts[key] = (counts[key] ?? 0) + count
		}
		// each type counts its group once, under the checked statuses
		if (!statuses?.length || statuses.includes(status)) {
			for (const type of new Set(types)) {
				counts[type] = (counts[type] ?? 0) + count
			}
		}
	}
	return counts
}
