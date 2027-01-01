import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { DbTransaction } from "@carlnotes/db"
import { db } from "@carlnotes/db"
import {
	inspectionFindingEvents,
	inspectionFindings,
	inspectionSteps,
	inspections,
} from "@carlnotes/db/schema/inspections"
import { and, desc, getTableColumns, inArray, notInArray, or, type SQL, sql } from "drizzle-orm"
import type { CompareInspectionFindingsOptions } from "./compareInspectionFindings"
import type {
	InspectionFindingMarks,
	InspectionFindingUpdate,
	toInspectionFindingChanges,
} from "./inspectionFindingChanges"
import { REPORT_CHAPTER_FINDINGS } from "./inspectionReportChapters"
import { publishInspectionStatus } from "./inspectionStages"
import { hasOnlyFollowUpGaps } from "./missedInspectionChecks"
import {
	inspectionChapterScope,
	readInspectionChapterFindings,
	readReportChapters,
} from "./planInspectionPodcastEpisode"
import { recoverInspectionEvidence } from "./recoverInspectionEvidence"

// how many new findings one insert saves. each takes up to 29 of the 65,535 parameters that a statement can hold
const FINDING_INSERT_BATCH_SIZE = 500

// Load the most recent owner and verification events per finding.
export async function readInspectionFindingMarks(
	transaction: Pick<typeof db, "selectDistinctOn">,
	findingIds: string[],
): Promise<Map<string, InspectionFindingMarks>> {
	// Skip the event query when no findings were marked fixed.
	const marksByFindingId = new Map<string, InspectionFindingMarks>()
	if (!findingIds.length) {
		return marksByFindingId
	}

	// Keep the newest event for each finding and event kind.
	const { inspectionFindingId, kind: eventKind, createdAt } = inspectionFindingEvents
	const latestEvents = await transaction
		.selectDistinctOn([inspectionFindingId, eventKind], {
			findingId: inspectionFindingId,
			kind: eventKind,
			commitSha: inspectionFindingEvents.commitSha,
			createdAt,
		})
		.from(inspectionFindingEvents)
		.where(and(inArray(inspectionFindingId, findingIds), inArray(eventKind, ["markedFixed", "confirmedFixed"])))
		.orderBy(inspectionFindingId, eventKind, desc(createdAt))

	// Compare owner marks with verified fixes.
	for (const findingEvent of latestEvents) {
		const findingMarks = marksByFindingId.get(findingEvent.findingId) ?? { markedFixedAt: null, fixedCommitSha: null }
		const isMarkedFixed = findingEvent.kind === "markedFixed"
		marksByFindingId.set(findingEvent.findingId, {
			markedFixedAt: isMarkedFixed ? findingEvent.createdAt : findingMarks.markedFixedAt,
			fixedCommitSha: isMarkedFixed ? findingMarks.fixedCommitSha : findingEvent.commitSha,
		})
	}
	return marksByFindingId
}

// Refresh last-seen fields only for findings observed during this Inspection.
function toUpdateValues(
	{ fields: findingFields }: InspectionFindingUpdate,
	lastSeenFields: { lastSeenInspectionId: string; lastSeenCommitSha: string },
): Partial<typeof inspectionFindings.$inferInsert> {
	const { isLastSeen, ...values } = findingFields
	return isLastSeen ? { ...values, ...lastSeenFields, lastSeenAt: new Date() } : values
}

// The comparison can change two fields of the same finding in separate steps. Last write wins per field.
async function updateInspectionFindings(
	transaction: DbTransaction,
	findingUpdates: InspectionFindingUpdate[],
	lastSeenFields: { lastSeenInspectionId: string; lastSeenCommitSha: string },
): Promise<void> {
	const updatesById = new Map<string, Partial<typeof inspectionFindings.$inferInsert>>()
	for (const update of findingUpdates) {
		updatesById.set(update.id, { ...updatesById.get(update.id), ...toUpdateValues(update, lastSeenFields) })
	}

	// Bound the parameter count even when every field of a finding changes.
	const updateRows = [...updatesById]
	const findingColumns = getTableColumns(inspectionFindings)
	for (let batchOffset = 0; batchOffset < updateRows.length; batchOffset += 100) {
		// A bound parameter uses the same column encoder as a normal update, including encryption.
		const updateBatch = updateRows.slice(batchOffset, batchOffset + 100)
		const values: Record<string, SQL> = {}
		for (const columnName of Object.keys(findingColumns) as (keyof typeof findingColumns)[]) {
			const findingColumn = findingColumns[columnName]
			const updateCases = updateBatch.flatMap(([inspectionFindingId, findingFields]) =>
				findingFields[columnName] === undefined
					? []
					: [sql`when ${inspectionFindingId} then ${sql.param(findingFields[columnName], findingColumn)}`],
			)
			if (updateCases.length) {
				values[columnName] =
					sql`case ${inspectionFindings.id} ${sql.join(updateCases, sql` `)} else ${findingColumn} end`
			}
		}
		// Update each batch in a single statement.
		await transaction
			.update(inspectionFindings)
			.set(values)
			.where(
				inArray(
					inspectionFindings.id,
					updateBatch.map(([inspectionFindingId]) => inspectionFindingId),
				),
			)
	}
}

export async function applyFindingChanges(
	transaction: import("@carlnotes/db").DbTransaction,
	inspectionId: string,
	topicId: string,
	commitSha: string,
	findingChanges: ReturnType<typeof toInspectionFindingChanges>,
	includeOpenFindings: boolean,
	recoveredFindingIds: string[] = [],
	recoveredReports: ChapterEvidence[] = [],
): Promise<void> {
	const lastSeenFields = { lastSeenInspectionId: inspectionId, lastSeenCommitSha: commitSha }
	const insertedRows = findingChanges.inserts.map((findingInsert) => ({
		...findingInsert,
		topicId,
		firstInspectionId: inspectionId,
		...lastSeenFields,
	}))
	// Save the new findings in batches that one statement can hold.
	for (let batchOffset = 0; batchOffset < insertedRows.length; batchOffset += FINDING_INSERT_BATCH_SIZE) {
		const insertBatch = insertedRows.slice(batchOffset, batchOffset + FINDING_INSERT_BATCH_SIZE)
		await transaction.insert(inspectionFindings).values(insertBatch)
	}

	// Preserve columns outside the current patch.
	await updateInspectionFindings(transaction, findingChanges.updates, lastSeenFields)

	// Bind events to this Inspection and commit.
	if (findingChanges.events.length) {
		const findingEventRows = findingChanges.events.map(
			({ findingId: inspectionFindingId, kind: eventKind, reason }) => ({
				inspectionFindingId: inspectionFindingId,
				kind: eventKind,
				reason,
				inspectionId,
				commitSha,
			}),
		)
		await transaction.insert(inspectionFindingEvents).values(findingEventRows)
	}
	// Snapshot the same open findings that a live plan would choose, including unchanged ones.
	const observedIds = [
		...recoveredFindingIds,
		...findingChanges.inserts.map(({ id }) => id),
		...findingChanges.updates.flatMap(({ id, fields }) => (fields.isLastSeen ? [id] : [])),
	]
	// Keep only the primary identity in the chapter snapshot for this report.
	const mergedIds = Object.keys(findingChanges.mergedFindings ?? {})
	const scope = and(
		includeOpenFindings ? undefined : inArray(inspectionFindings.id, observedIds),
		mergedIds.length ? notInArray(inspectionFindings.id, mergedIds) : undefined,
	)
	const chapterFindings = await readInspectionChapterFindings(
		transaction,
		topicId,
		scope,
		toChapterEvidence(recoveredReports),
	)
	// Preserve the report's original status and order when a later Inspection changes a finding.
	await transaction
		.insert(inspectionSteps)
		.values({ inspectionId, topicId, stepKey: REPORT_CHAPTER_FINDINGS, revision: 0, payload: chapterFindings })
		.onConflictDoUpdate({
			target: [inspectionSteps.inspectionId, inspectionSteps.stepKey],
			set: { payload: chapterFindings },
		})
}

type ChapterEvidence = { fingerprint: string; mechanism: string; fix: string }
function toChapterEvidence(reports: ChapterEvidence[]): Map<string, ChapterEvidence> {
	return new Map(reports.map((report) => [report.fingerprint, report]))
}

/** Restore the recording evidence for a historical report that predates chapter receipts. */
export async function restoreInspectionChapters(
	inspectionId: string,
	topicId: string,
	commitSha: string,
	inspectionKind: InspectionKind,
): Promise<void> {
	if (await readReportChapters(inspectionId)) {
		return
	}
	// Pair historical findings with their original wording, retaining later owner actions.
	const { reports, archiveReadFailed } = await recoverInspectionEvidence({ inspectionId, topicId, commitSha })
	if (archiveReadFailed) {
		// Keep the stored report deliverable when its optional archive cannot be read.
		return
	}
	const evidence = toChapterEvidence(reports)
	const historicalScope = await inspectionChapterScope(inspectionId, topicId, inspectionKind, true)
	const scope = or(historicalScope, inArray(inspectionFindings.fingerprint, [...evidence.keys()]))
	// Never overwrite a receipt added by a competing migration.
	const chapterFindings = await readInspectionChapterFindings(db, topicId, scope, evidence)
	await db
		.insert(inspectionSteps)
		.values({ inspectionId, topicId, stepKey: REPORT_CHAPTER_FINDINGS, revision: 0, payload: chapterFindings })
		.onConflictDoNothing()
}

export function toFixedFindingIds({ id: inspectionFindingId, status }: { id: string; status: string }): string[] {
	return status === "fixed" || status === "fixedUnverified" ? [inspectionFindingId] : []
}

export function toPartialInspectionFields(
	isPartialReport: boolean,
	inspectionRow?: {
		gaps?: import("@carlnotes/contracts/inspections").InspectionGap[] | null
		readReasons?: string[] | null
	},
): Partial<import("drizzle-orm/pg-core").PgUpdateSetSource<typeof inspections>> {
	// Keep aggregate counts separate from encrypted details.
	if (!isPartialReport) {
		return {}
	}
	const gaps = inspectionRow?.gaps?.length ? inspectionRow.gaps : [{ reason: "error" as const }]
	const gapCounts = Object.fromEntries(gaps.map((reportGap) => [`partial_${reportGap.reason}`, 1]))
	return {
		reportGaps: gaps,
		recoveryMetrics: sql`coalesce(${inspections.recoveryMetrics},'{}'::jsonb) || ${JSON.stringify(gapCounts)}::jsonb`,
		readReasons: [...new Set([...(inspectionRow?.readReasons ?? []), "incomplete"])],
		...(hasOnlyFollowUpGaps(gaps) ? {} : { readEvidence: null }),
	}
}

export async function closeInspectionReport(
	comparisonOptions: CompareInspectionFindingsOptions,
	transaction: import("@carlnotes/db").DbTransaction,
	topicId: string,
	commitSha: string,
	hasInterimReport: boolean,
): Promise<void> {
	if (comparisonOptions.interim || !comparisonOptions.isDurable) {
		return
	}
	// Identify interruption separately from a normal pause that releases report-only mail.
	if (comparisonOptions.interrupted) {
		await transaction.insert(inspectionSteps).values({
			topicId,
			inspectionId: comparisonOptions.inspectionId,
			stepKey: "interrupted-report",
			revision: comparisonOptions.revision ?? 0,
			payload: { replaceInterim: hasInterimReport },
		})
	}
	const completedInspection = await publishInspectionStatus(transaction, {
		inspectionId: comparisonOptions.inspectionId,
		topicId,
		commitSha,
		isDurable: true,
		interrupted: comparisonOptions.interrupted,
	})
	if (!completedInspection) {
		throw new Error("Inspection no longer running")
	}
}
