// keep an Inspection's accounting and grades after its Topic leaves, without reading protected content
import { isDeepStrictEqual } from "node:util"
import { inspectionFindingCounts } from "@carlnotes/contracts/inspectionFindings"
import { inspectionProviderPauses, inspectionProviders } from "@carlnotes/contracts/inspectionProviders"
import { storedInspectionReportCard } from "@carlnotes/contracts/inspectionReportCards"
import { inspectionFailureReasons, inspectionSubjects } from "@carlnotes/contracts/inspections"
import { and, eq, gt, inArray, isNull, type SQL, sql } from "drizzle-orm"
import { z } from "zod"
import { type DbHandle, db } from "./index"
import { retireFileNotes } from "./inspectionFileNotes"
import { inspections } from "./schema/inspections"

const INSPECTION_CLEANUP_BATCH_SIZE = 100
const inspectionFindingUsageCount = z.number().int().nonnegative()
const turnUsage = z.object({
	turnCount: inspectionFindingUsageCount,
	compactionCount: inspectionFindingUsageCount,
	inputTokens: inspectionFindingUsageCount,
	cacheReadTokens: inspectionFindingUsageCount,
	cacheWriteTokens: inspectionFindingUsageCount,
	outputTokens: inspectionFindingUsageCount,
})

// Keep only bounded subject names and numeric counters after the Topic leaves.
const subjectUsage = turnUsage.extend({
	sharedTurns: inspectionFindingUsageCount.optional(),
	coverage: z.enum(["noEvidence", "unread", "incomplete", "read"]).optional(),
	scopeBytes: inspectionFindingUsageCount,
	scopeFiles: inspectionFindingUsageCount,
	filesRead: inspectionFindingUsageCount,
	findings: inspectionFindingUsageCount,
	dollars: z.number().nonnegative(),
})
const scannerUsage = z.object({
	version: inspectionFindingUsageCount,
	files: inspectionFindingUsageCount,
	hits: inspectionFindingUsageCount,
	outcome: z.enum(["hits", "empty", "failed"]),
})
const inspectionFindingUsage = turnUsage.extend({
	fileRoute: z
		.string()
		.regex(/^[0-9a-f]{64}$/)
		.optional(),
	writtenLeads: inspectionFindingUsageCount.optional(),
	discoveryMicros: inspectionFindingUsageCount.optional(),
	analysisMicros: inspectionFindingUsageCount.optional(),
	missingBytes: inspectionFindingUsageCount.optional(),
	writtenNotes: inspectionFindingUsageCount.optional(),
	reusedNotes: inspectionFindingUsageCount.optional(),
	strongLeads: inspectionFindingUsageCount.optional(),
	weakLeads: inspectionFindingUsageCount.optional(),
	dueLeads: inspectionFindingUsageCount.optional(),
	resolvedLeads: inspectionFindingUsageCount.optional(),
	unresolvedLeads: inspectionFindingUsageCount.optional(),
	// Keep only the counts that a model and a rule name.
	endedLeadSessions: z
		.record(z.string().regex(/^[\w.-]+\/[\w.]+$/), inspectionFindingUsageCount)
		.optional()
		.catch(undefined),
	initialEstimateCents: inspectionFindingUsageCount.optional(),
	revisedEstimateCents: inspectionFindingUsageCount.optional(),
	matchedOpenIssues: inspectionFindingUsageCount.optional(),
	missedOpenIssues: inspectionFindingUsageCount.optional(),
	unknownOpenIssues: inspectionFindingUsageCount.optional(),

	policyVersion: inspectionFindingUsageCount.optional(),
	inheritedDollars: z.number().nonnegative().optional(),
	bySubject: z.partialRecord(z.enum(inspectionSubjects), subjectUsage).optional().catch(undefined),
	scanners: z
		.partialRecord(z.enum(["secrets", "cleanup", "structure", "duplication"]), scannerUsage)
		.optional()
		.catch(undefined),
})

// read only fields that need validation. leave native enums, counters, identifiers and times in place
const inspectionAccountingFields = {
	failureReason: inspections.failureReason,
	provider: inspections.provider,
	providerPause: inspections.providerPause,
	inspectionPayer: inspections.inspectionPayer,
	readMode: inspections.readMode,
	repositoryVisibility: inspections.repositoryVisibility,
	findingCounts: inspections.findingCounts,
	findingUsage: inspections.findingUsage,
	reportCard: inspections.reportCard,
}

// strip unexpected JSON properties at every level and restrict free text to known operational codes
const retainedInspectionAccounting = z.object({
	failureReason: z.enum(inspectionFailureReasons).nullable().catch(null),
	provider: z.enum(inspectionProviders).nullable().catch(null),
	providerPause: z.enum(inspectionProviderPauses).nullable().catch(null),
	inspectionPayer: z.enum(["platform", "customer"]).catch("platform"),
	readMode: z.enum(["full", "incremental"]).catch("full"),
	repositoryVisibility: z.enum(["public", "private", "internal"]).catch("private"),
	findingCounts: inspectionFindingCounts.nullable().catch(null),
	findingUsage: inspectionFindingUsage.nullable().catch(null),
	reportCard: storedInspectionReportCard.nullable().catch(null),
})

// the same list drives detection and erasure, even when a column cannot be decrypted
const nullInspectionContent = {
	reportGaps: null,
	emailState: null,
	resumedFrom: null,
	readEvidence: null,
	inspectionPackageChanges: null,
	skillsUsed: null,
	commitSubject: null,
	privateModulePaths: null,
	modulePaths: null,
	providerModelId: null,
	readAlias: null,
	readReasons: null,
	commitSha: null,
	confirmedCommitSha: null,
	baseCommitSha: null,
} as const
const inspectionContentFields = Object.keys(nullInspectionContent) as (keyof typeof nullInspectionContent)[]
const inspectionContentColumns = sql.join(
	inspectionContentFields.map((field) => inspections[field]),
	sql`, `,
)

// preserve updated_at at database precision
const inspectionCleanupValues = {
	...nullInspectionContent,
	githubOwner: "selected",
	updatedAt: sql`${inspections.updatedAt}`,
} as const

/**
 * Clears each Inspection under the caller's Topic lock before the foreign key detaches it.
 */
export async function clearTopicInspectionContent(handle: DbHandle, topicId: string): Promise<void> {
	await retireFileNotes(handle, { topicId })
	let afterId: string | undefined
	do {
		const clearedInspectionPage = await clearInspectionContentPage({ handle, topicId, afterId })
		afterId = clearedInspectionPage.lastInspectionId
	} while (afterId)
}

/**
 * Repairs pre-existing orphans and late deletes from older services, committing one page at a time.
 */
export async function clearOrphanedInspectionContent(): Promise<number> {
	let clearedInspectionCount = 0
	let afterId: string | undefined
	// release the row locks after each page
	do {
		const clearedInspectionPage = await db.transaction((handle) =>
			clearInspectionContentPage({ handle, topicId: null, afterId }),
		)
		clearedInspectionCount += clearedInspectionPage.affectedInspectionCount
		afterId = clearedInspectionPage.lastInspectionId
	} while (afterId)
	return clearedInspectionCount
}

type ClearInspectionContentPageOptions = { handle: DbHandle; topicId: string | null; afterId?: string }

// lock each row so concurrent settlement cannot lose a count or fee
async function clearInspectionContentPage({
	handle,
	topicId,
	afterId,
}: ClearInspectionContentPageOptions): Promise<{ affectedInspectionCount: number; lastInspectionId?: string }> {
	const inspectionScope = topicId === null ? isNull(inspections.topicId) : eq(inspections.topicId, topicId)
	const inspectionRows = await handle
		.select({
			id: inspections.id,
			hasContent: sql<boolean>`${inspections.githubOwner} <> 'selected' or num_nonnulls(${inspectionContentColumns}) > 0`,
			...inspectionAccountingFields,
		})
		.from(inspections)
		.where(and(inspectionScope, afterId ? gt(inspections.id, afterId) : undefined))
		.orderBy(inspections.id)
		.limit(INSPECTION_CLEANUP_BATCH_SIZE)
		.for("update")

	// most rows already have valid accounting. clear those together under the same locks
	const inspectionIdsToClear: string[] = []
	const repairs: SQL[] = []
	for (const { id, hasContent, ...storedInspectionAccounting } of inspectionRows) {
		const validatedInspectionAccounting = retainedInspectionAccounting.parse(storedInspectionAccounting)
		if (!isDeepStrictEqual(validatedInspectionAccounting, storedInspectionAccounting)) {
			// Bind only the fields retained by validation.
			repairs.push(accountingValues(id, validatedInspectionAccounting))
		} else if (hasContent) {
			// collect Inspections that need only the shared fields cleared
			inspectionIdsToClear.push(id)
		}
	}

	// Repair mismatched values under the same locks and Topic scope.
	if (repairs.length) {
		await handle
			.update(inspections)
			.set({
				...inspectionCleanupValues,
				failureReason: sql`repaired.reason`,
				provider: sql`repaired.provider`,
				providerPause: sql`repaired.pause`,
				inspectionPayer: sql`repaired.payer`,
				readMode: sql`repaired.mode`,
				repositoryVisibility: sql`repaired.visibility`,
				findingCounts: sql`repaired.counts`,
				findingUsage: sql`repaired.usage`,
				reportCard: sql`repaired.report`,
			})
			.from(
				sql`(values ${sql.join(repairs, sql`,`)}) as repaired(id,reason,provider,pause,payer,mode,visibility,counts,usage,report)`,
			)
			.where(and(eq(inspections.id, sql`repaired.id`), inspectionScope))
	}
	// avoid touching previously cleared rows on a repeat pass
	if (inspectionIdsToClear.length) {
		await handle
			.update(inspections)
			.set(inspectionCleanupValues)
			.where(and(inArray(inspections.id, inspectionIdsToClear), inspectionScope))
	}
	// a full page may have a successor
	return {
		affectedInspectionCount: repairs.length + inspectionIdsToClear.length,
		lastInspectionId: inspectionRows.length === INSPECTION_CLEANUP_BATCH_SIZE ? inspectionRows.at(-1)?.id : undefined,
	}
}

function accountingValues(id: string, accounting: z.infer<typeof retainedInspectionAccounting>): SQL {
	// Use the column encoders for JSON and keep database nulls distinct from JSON null.
	return sql`(${sql.param(id, inspections.id)}::text,
		${sql.param(accounting.failureReason, inspections.failureReason)}::text,
		${sql.param(accounting.provider, inspections.provider)}::text,
		${sql.param(accounting.providerPause, inspections.providerPause)}::text,
		${sql.param(accounting.inspectionPayer, inspections.inspectionPayer)}::text,
		${sql.param(accounting.readMode, inspections.readMode)}::text,
		${sql.param(accounting.repositoryVisibility, inspections.repositoryVisibility)}::text,
		${sql.param(accounting.findingCounts, inspections.findingCounts)}::jsonb,
		${sql.param(accounting.findingUsage, inspections.findingUsage)}::jsonb,
		${sql.param(accounting.reportCard, inspections.reportCard)}::jsonb)`
}
