import type { DbTransaction, db } from "@carlnotes/db"
import {
	inspectionFindingEvents,
	inspectionFindings,
	inspectionSteps,
	inspections,
} from "@carlnotes/db/schema/inspections"
import { and, desc, getTableColumns, inArray, type SQL, sql } from "drizzle-orm"
import type { CompareInspectionFindingsOptions } from "./compareInspectionFindings"
import type {
	InspectionFindingMarks,
	InspectionFindingUpdate,
	toInspectionFindingChanges,
} from "./inspectionFindingChanges"
import { publishInspectionStatus } from "./inspectionStages"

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
): Promise<void> {
	const lastSeenFields = { lastSeenInspectionId: inspectionId, lastSeenCommitSha: commitSha }
	if (findingChanges.inserts.length) {
		const insertedRows = findingChanges.inserts.map((findingInsert) => ({
			...findingInsert,
			topicId,
			firstInspectionId: inspectionId,
			...lastSeenFields,
		}))
		await transaction.insert(inspectionFindings).values(insertedRows)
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
	const gapCounts = Object.fromEntries(
		(inspectionRow?.gaps ?? []).map((reportGap) => [`partial_${reportGap.reason}`, 1]),
	)
	return {
		reportGaps: inspectionRow?.gaps ?? null,
		recoveryMetrics: sql`coalesce(${inspections.recoveryMetrics},'{}'::jsonb) || ${JSON.stringify(gapCounts)}::jsonb`,
		readReasons: [...new Set([...(inspectionRow?.readReasons ?? []), "incomplete"])],
		readEvidence: null,
	}
}

export async function closeInspectionReport(
	comparisonOptions: CompareInspectionFindingsOptions,
	transaction: import("@carlnotes/db").DbTransaction,
	topicId: string,
	commitSha: string,
): Promise<void> {
	if (!comparisonOptions.isDurable) {
		return
	}
	// Identify interruption separately from a normal pause that releases report-only mail.
	if (comparisonOptions.interrupted) {
		await transaction.insert(inspectionSteps).values({
			topicId,
			inspectionId: comparisonOptions.inspectionId,
			stepKey: "interrupted-report",
			revision: comparisonOptions.revision ?? 0,
			payload: true,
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
