// an Inspection's comparison: one transaction under the Topic's row lock, taken for no key update as mark fixed,
// dismiss, and restore take it, that reads each stored finding again, applies the table of toInspectionFindingChanges,
// and writes the rows, the events, the four counts, the report card with the lines it graded, and findings_written_at.
// the Topic's shared page copies are cleared after it. a second call finds findings_written_at set and writes nothing

import type { InspectionFindingCounts } from "@carlnotes/contracts/inspectionFindings"
import { type InspectionPackageChange, isPackageEvalFixturePath } from "@carlnotes/contracts/inspectionPackageChanges"
import type { StoredInspectionReportCard } from "@carlnotes/contracts/inspectionReportCards"
import { type DbTransaction, db } from "@carlnotes/db"
import { inspectionFindingEvents, inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { clearVisitorPagesOfTopic } from "@carlnotes/db/visitorPageCaches"
import { reportError } from "@carlnotes/server/monitoring"
import { and, desc, eq, getTableColumns, inArray, isNotNull, type SQL, sql } from "drizzle-orm"
import type { InspectionRecheckResult } from "./inspectionCheckpoint"
import {
	type InspectionFindingMarks,
	type InspectionFindingUpdate,
	toInspectionFindingChanges,
} from "./inspectionFindingChanges"
import { countInspectedLines, toInspectionReportCard, toWrittenInspectionFindings } from "./inspectionReportCard"
import { runPerformanceStaticChecks } from "./inspectionStaticChecks"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

// what the comparison reads beside the Inspection's row
export type CompareInspectionFindingsOptions = {
	unfinishedSubjects?: string[]
	inspectionId: string
	reports: VerifiedInspectionFinding[]
	recheckResults: Record<string, InspectionRecheckResult>
	snapshotFiles: Map<string, string>
	treePaths: Set<string>
}

/**
 * Writes an Inspection's findings by the comparison's table, once, and returns its four counts. A second call returns the
 * counts the first wrote.
 */
export async function compareInspectionFindings(
	options: CompareInspectionFindingsOptions,
): Promise<InspectionFindingCounts> {
	// the Inspection's Topic and commit, which the pin stored
	const { inspectionId } = options
	const [inspection] = await db
		.select({
			topicId: inspections.topicId,
			inspectionKind: inspections.inspectionKind,
			inspectionPackageChanges: inspections.inspectionPackageChanges,
			commitSha: inspections.commitSha,
			startedAt: inspections.startedAt,
		})
		.from(inspections)
		.where(eq(inspections.id, inspectionId))

	// a deleted Topic or a row with no pin has nothing to compare
	const { topicId, inspectionKind, commitSha, startedAt } = inspection ?? {}
	if (!topicId || !inspectionKind || !commitSha || !startedAt) {
		throw new Error(`inspection ${inspectionId} has no Topic or no pinned commit to compare`)
	}

	// Recompute applicability over the whole selection, including unchanged files outside an incremental session.
	const subjectsWithInspectionFindingCandidates =
		inspectionKind === "performance" ? new Set(runPerformanceStaticChecks(options.snapshotFiles).keys()) : undefined

	// one transaction, and the page copies cleared once it wrote
	const { counts, isWritten } = await db.transaction(async (transaction) => {
		// the Topic's row lock, then findings_written_at read under it, which a second call finds set
		await transaction.select({ id: topics.id }).from(topics).where(eq(topics.id, topicId)).for("no key update")
		const [writtenRow] = await transaction
			.select({ findingsWrittenAt: inspections.findingsWrittenAt, findingCounts: inspections.findingCounts })
			.from(inspections)
			.where(eq(inspections.id, inspectionId))
		if (writtenRow?.findingsWrittenAt && writtenRow.findingCounts) {
			return { counts: writtenRow.findingCounts, isWritten: false }
		}

		// each stored finding read again under the lock, and the latest marks of the fixed ones
		const allInspectionFindings = await transaction
			.select({
				id: inspectionFindings.id,
				fingerprint: inspectionFindings.fingerprint,
				lastSeenInspectionId: inspectionFindings.lastSeenInspectionId,
				status: inspectionFindings.status,
				filePath: inspectionFindings.filePath,
				symbolName: inspectionFindings.symbolName,
				findingType: inspectionFindings.findingType,
				startLine: inspectionFindings.startLine,
				endLine: inspectionFindings.endLine,
				symbolLinesHash: inspectionFindings.symbolLinesHash,
				isNotInspected: inspectionFindings.isNotInspected,
				// and the fields the report card grades
				subject: inspectionFindings.subject,
				severity: inspectionFindings.severity,
				isOnHotPath: inspectionFindings.isOnHotPath,
			})
			.from(inspectionFindings)
			.where(eq(inspectionFindings.topicId, topicId))
		// A resumed checkpoint can contain the same historical fixture as a stored finding.
		const isInspectionFindingInScope = ({ filePath }: { filePath: string }): boolean =>
			inspectionKind !== "upgrades" || !isPackageEvalFixturePath(filePath)
		const storedFindings = allInspectionFindings.filter(isInspectionFindingInScope)
		const fixedIds = storedFindings.flatMap(({ id, status }) =>
			status === "fixed" || status === "fixedUnverified" ? [id] : [],
		)
		const marksByFindingId = await readInspectionFindingMarks(transaction, fixedIds)

		// the table's changes, then each write
		const changes = toInspectionFindingChanges({
			...options,
			reports: options.reports.filter(isInspectionFindingInScope),
			inspection: { id: inspectionId, commitSha, startedAt },
			storedFindings,
			marksByFindingId,
		})
		const seen = { lastSeenInspectionId: inspectionId, lastSeenCommitSha: commitSha }
		if (changes.inserts.length) {
			const insertedRows = changes.inserts.map((insert) => ({
				...insert,
				topicId,
				firstInspectionId: inspectionId,
				...seen,
			}))
			await transaction.insert(inspectionFindings).values(insertedRows)
		}

		// Write sparse patches without changing untouched fields.
		await updateInspectionFindings(transaction, changes.updates, seen)

		// the events, each with the Inspection and its commit
		if (changes.events.length) {
			const eventRows = changes.events.map(({ findingId, kind, reason }) => ({
				inspectionFindingId: findingId,
				kind,
				reason,
				inspectionId,
				commitSha,
			}))
			await transaction.insert(inspectionFindingEvents).values(eventRows)
		}

		// the counts and the report card, with findings_written_at, which a second call finds
		const inspectedLineCount = countInspectedLines(options.snapshotFiles, inspectionKind)
		const reportCard = gradeInspection({
			subjectsWithInspectionFindingCandidates,
			unfinishedSubjects: options.unfinishedSubjects,
			inspectionKind,
			findings: toWrittenInspectionFindings({
				storedFindings,
				changes,
				packageChanges: await readPackageChangesForGrading(
					transaction,
					topicId,
					storedFindings,
					inspection?.inspectionPackageChanges,
				),
			}),
			inspectedLineCount,
			fixedCount: changes.counts.fixedCount,
		})
		await transaction
			.update(inspections)
			.set({ findingsWrittenAt: new Date(), findingCounts: changes.counts, inspectedLineCount, reportCard })
			.where(eq(inspections.id, inspectionId))
		return { counts: changes.counts, isWritten: true }
	})

	// no visitor's copy of the Topic's pages shows a status the comparison changed
	if (isWritten) {
		await clearVisitorPagesOfTopic(topicId)
	}
	return counts
}

/**
 * Returns the counts an Inspection's comparison wrote, or null before it writes them.
 */
export async function readWrittenFindingCounts(inspectionId: string): Promise<InspectionFindingCounts | null> {
	const [writtenRow] = await db
		.select({ findingCounts: inspections.findingCounts })
		.from(inspections)
		.where(and(eq(inspections.id, inspectionId), isNotNull(inspections.findingsWrittenAt)))
	return writtenRow?.findingCounts ?? null
}

// the report card of the findings as written, or null and reported if grading fails, so the Inspection goes on
function gradeInspection(options: Parameters<typeof toInspectionReportCard>[0]): StoredInspectionReportCard | null {
	// a thrown error is reported and leaves the report card null
	try {
		return toInspectionReportCard(options)
	} catch (error) {
		reportError(error, "inspection")
		return null
	}
}

// the latest mark fixed and the latest confirmed fix of each finding, by its id
async function readInspectionFindingMarks(
	transaction: Pick<typeof db, "selectDistinctOn">,
	findingIds: string[],
): Promise<Map<string, InspectionFindingMarks>> {
	// no fixed finding reads no events
	const marksByFindingId = new Map<string, InspectionFindingMarks>()
	if (!findingIds.length) {
		return marksByFindingId
	}

	// the newest event of each kind for each finding
	const { inspectionFindingId, kind, createdAt } = inspectionFindingEvents
	const latestEvents = await transaction
		.selectDistinctOn([inspectionFindingId, kind], {
			findingId: inspectionFindingId,
			kind,
			commitSha: inspectionFindingEvents.commitSha,
			createdAt,
		})
		.from(inspectionFindingEvents)
		.where(and(inArray(inspectionFindingId, findingIds), inArray(kind, ["markedFixed", "confirmedFixed"])))
		.orderBy(inspectionFindingId, kind, desc(createdAt))

	// each finding's two marks
	for (const event of latestEvents) {
		const marks = marksByFindingId.get(event.findingId) ?? { markedFixedAt: null, fixedCommitSha: null }
		const isMarkedFixed = event.kind === "markedFixed"
		marksByFindingId.set(event.findingId, {
			markedFixedAt: isMarkedFixed ? event.createdAt : marks.markedFixedAt,
			fixedCommitSha: isMarkedFixed ? marks.fixedCommitSha : event.commitSha,
		})
	}
	return marksByFindingId
}

// an update's column values, where a finding this Inspection saw takes its Inspection, its commit, and the time
function toUpdateValues(
	{ fields }: InspectionFindingUpdate,
	seen: { lastSeenInspectionId: string; lastSeenCommitSha: string },
): Partial<typeof inspectionFindings.$inferInsert> {
	const { isLastSeen, ...values } = fields
	return isLastSeen ? { ...values, ...seen, lastSeenAt: new Date() } : values
}

// The comparison can change two fields of the same finding in separate steps. Last write wins per field.
async function updateInspectionFindings(
	transaction: DbTransaction,
	updates: InspectionFindingUpdate[],
	seen: { lastSeenInspectionId: string; lastSeenCommitSha: string },
): Promise<void> {
	const byId = new Map<string, Partial<typeof inspectionFindings.$inferInsert>>()
	for (const update of updates) {
		byId.set(update.id, { ...byId.get(update.id), ...toUpdateValues(update, seen) })
	}

	// Bound the parameter count even when every field of a finding changes.
	const rows = [...byId]
	const columns = getTableColumns(inspectionFindings)
	for (let offset = 0; offset < rows.length; offset += 100) {
		// A bound parameter uses the same column encoder as a normal update, including encryption.
		const batch = rows.slice(offset, offset + 100)
		const values: Record<string, SQL> = {}
		for (const name of Object.keys(columns) as (keyof typeof columns)[]) {
			const column = columns[name]
			const cases = batch.flatMap(([id, fields]) =>
				fields[name] === undefined ? [] : [sql`when ${id} then ${sql.param(fields[name], column)}`],
			)
			if (cases.length) {
				values[name] = sql`case ${inspectionFindings.id} ${sql.join(cases, sql` `)} else ${column} end`
			}
		}
		// update the batch's findings in one statement
		await transaction
			.update(inspectionFindings)
			.set(values)
			.where(
				inArray(
					inspectionFindings.id,
					batch.map(([id]) => id),
				),
			)
	}
}

// Missing release evidence cannot clear a verified deprecation. Read each affected publication once.
async function readPackageChangesForGrading(
	transaction: DbTransaction,
	topicId: string,
	storedFindings: Pick<
		typeof inspectionFindings.$inferSelect,
		"fingerprint" | "findingType" | "lastSeenInspectionId" | "status"
	>[],
	publication: (typeof inspections.$inferSelect)["inspectionPackageChanges"] | undefined,
): Promise<InspectionPackageChange[]> {
	if (!publication?.incomplete) {
		return publication?.rows ?? []
	}
	// A verified replacement supersedes the corresponding review of the same declaration.
	const coveredInspectionFindingFingerprints = new Set(
		publication.rows.flatMap((row) =>
			row.inspectionFindingFingerprint
				? [row.inspectionFindingFingerprint, ...(row.replacedReviewFingerprints ?? [])]
				: [],
		),
	)
	// each open package review the publication does not cover, by the Inspection that last saw it
	const missingFingerprintsByInspectionId = new Map<string, Set<string>>()
	for (const row of storedFindings) {
		// skip a finding that is not an open package review, or one the publication covers
		if (
			row.findingType !== "reviewPackageChange" ||
			!row.lastSeenInspectionId ||
			(row.status !== "open" && row.status !== "reopened") ||
			coveredInspectionFindingFingerprints.has(row.fingerprint)
		) {
			continue
		}
		// add the review's fingerprint to its Inspection's set
		const fingerprints = missingFingerprintsByInspectionId.get(row.lastSeenInspectionId) ?? new Set<string>()
		fingerprints.add(row.fingerprint)
		missingFingerprintsByInspectionId.set(row.lastSeenInspectionId, fingerprints)
	}
	// the publication's rows as they are if no review is missing
	if (!missingFingerprintsByInspectionId.size) {
		return publication.rows
	}

	// Pair each finding only with the inspection that last verified it.
	const previousInspections = await transaction
		.select({ id: inspections.id, publication: inspections.inspectionPackageChanges })
		.from(inspections)
		.where(
			and(eq(inspections.topicId, topicId), inArray(inspections.id, [...missingFingerprintsByInspectionId.keys()])),
		)
	const previousPackageReviews = previousInspections.flatMap(
		({ id, publication }) =>
			publication?.rows.filter(
				(row) =>
					row.inspectionFindingFingerprint &&
					missingFingerprintsByInspectionId.get(id)?.has(row.inspectionFindingFingerprint),
			) ?? [],
	)
	return [...publication.rows, ...previousPackageReviews]
}
