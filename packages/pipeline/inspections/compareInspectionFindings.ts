// Publish findings, events, counts and coverage under the same Topic lock as manual status changes.
// The publication timestamp lets retries return the stored counts without publishing twice.

import type { InspectionFindingCounts } from "@carlnotes/contracts/inspectionFindings"
import { type InspectionPackageChange, isPackageEvalFixturePath } from "@carlnotes/contracts/inspectionPackageChanges"
import type { StoredInspectionReportCard } from "@carlnotes/contracts/inspectionReportCards"
import type { InspectionGap } from "@carlnotes/contracts/inspections"
import { type DbTransaction, db } from "@carlnotes/db"
import {
	inspectionFindingEvents,
	inspectionFindings,
	inspectionSteps,
	inspections,
} from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { clearStatusReads } from "@carlnotes/db/statusReadCaches"
import { clearVisitorPagesOfTopic } from "@carlnotes/db/visitorPageCaches"
import { trackBotEvent } from "@carlnotes/server/analytics"
import { reportError } from "@carlnotes/server/monitoring"
import { and, desc, eq, getTableColumns, inArray, isNotNull, type SQL, sql } from "drizzle-orm"
import type { InspectionRecheckResult } from "./inspectionCheckpoint"
import {
	type InspectionFindingMarks,
	type InspectionFindingUpdate,
	toInspectionFindingChanges,
} from "./inspectionFindingChanges"
import { mergeInspectionGaps } from "./inspectionProgress"
import { countInspectedLines, toInspectionReportCard, toWrittenInspectionFindings } from "./inspectionReportCard"
import { publishInspectionStatus } from "./inspectionStages"
import { runPerformanceStaticChecks } from "./inspectionStaticChecks"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

// what the comparison reads beside the Inspection's row
export type CompareInspectionFindingsOptions = {
	revision?: number
	isDurable?: boolean
	preserveUnjudged?: boolean
	withoutComparison?: boolean
	interrupted?: boolean
	gaps?: InspectionGap[]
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
): Promise<InspectionFindingCounts | null> {
	// the Inspection's Topic and commit, which the pin stored
	const { inspectionId } = options
	const [inspection] = await db
		.select({
			topicId: inspections.topicId,
			inspectionKind: inspections.inspectionKind,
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
		!options.preserveUnjudged && inspectionKind === "performance"
			? new Set(runPerformanceStaticChecks(options.snapshotFiles).keys())
			: undefined

	// read durable coverage and the writer generation under the publication lock.
	const progressFields = {
		...(options.isDurable
			? {
					revision: inspections.progressRevision,
					status: inspections.status,
					gaps: inspections.reportGaps,
					readReasons: inspections.readReasons,
					budget: inspections.isPassStoppedAtBudget,
				}
			: {}),
	}
	// write once before invalidating page copies.
	const {
		counts,
		isWritten,
		stopped: isStopped,
	} = await db.transaction(async (transaction) => {
		// the Topic's row lock, then findings_written_at read under it, which a second call finds set
		await transaction.select({ id: topics.id }).from(topics).where(eq(topics.id, topicId)).for("no key update")
		const [writtenRow] = await transaction
			.select({
				findingsWrittenAt: inspections.findingsWrittenAt,
				findingCounts: inspections.findingCounts,
				inspectionPackageChanges: inspections.inspectionPackageChanges,
				...progressFields,
			})
			.from(inspections)
			.where(eq(inspections.id, inspectionId))
			.for("update")
		if (writtenRow?.findingsWrittenAt) {
			return { counts: writtenRow.findingCounts, isWritten: false, stopped: false }
		}

		// fence stale writers before applying their changes.
		if (options.isDurable && writtenRow?.revision !== options.revision) {
			throw new Error("Inspection progress superseded")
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
		const fixedIds = storedFindings.flatMap(toFixedFindingIds)
		const marksByFindingId = options.withoutComparison
			? new Map<string, InspectionFindingMarks>()
			: await readInspectionFindingMarks(transaction, fixedIds)

		// Decide coverage and the publication's own reasons only after fencing the revision.
		const packageCoverage = writtenRow?.inspectionPackageChanges
		const gaps = toPublicationGaps(writtenRow?.gaps, options.gaps, packageCoverage?.incomplete)
		const isPartialReport = isInspectionIncomplete(options, { ...writtenRow, gaps })
		// keep unjudged findings when an independent stage added a gap under the lock.
		const changes = toInspectionFindingChanges({
			...options,
			preserveUnjudged: isPartialReport || options.preserveUnjudged,
			reports: options.reports.filter(isInspectionFindingInScope),
			inspection: { id: inspectionId, commitSha, startedAt },
			storedFindings,
			marksByFindingId,
		})
		await applyFindingChanges(transaction, inspectionId, topicId, commitSha, changes)
		// the counts and the report card, with findings_written_at, which a second call finds
		const inspectedLineCount = countInspectedLines(options.snapshotFiles, inspectionKind)
		const reportCard = isPartialReport
			? null
			: gradeInspection({
					subjectsWithInspectionFindingCandidates,
					unfinishedSubjects: options.unfinishedSubjects,
					inspectionKind,
					findings: toWrittenInspectionFindings({
						storedFindings,
						changes,
						packageChanges: await readPackageChangesForGrading(transaction, topicId, storedFindings, packageCoverage),
					}),
					inspectedLineCount,
					fixedCount: changes.counts.fixedCount,
				})
		await transaction
			.update(inspections)
			.set({
				findingsWrittenAt: new Date(),
				findingCounts: options.withoutComparison ? null : changes.counts,
				inspectedLineCount,
				reportCard,
				...toPartialInspectionFields(isPartialReport, { ...writtenRow, gaps }),
			})
			.where(eq(inspections.id, inspectionId))
		await closeInspectionReport(options, transaction, topicId, commitSha)
		return {
			counts: options.withoutComparison ? null : changes.counts,
			isWritten: true,
			stopped: gaps?.some((gap) => gap.reason === "stopped"),
		}
	})

	// no visitor's copy of the Topic's pages shows a status the comparison changed
	if (isWritten && options.isDurable) {
		if (isStopped) {
			trackBotEvent("inspection_stopped", "worker", { entryPoint: "worker", inspectionId, reason: "stopped" })
		}
		trackBotEvent("inspection_succeeded", "worker", { entryPoint: "worker", inspectionId })
		await clearStatusReads("inspection", topicId)
	}
	// Invalidate visitor copies only after a successful write.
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

// Include late package omissions even if the caller took its snapshot before the package read completed.
function toPublicationGaps(
	stored: InspectionGap[] | null | undefined,
	additions?: InspectionGap[],
	isPackageReadIncomplete?: boolean,
): InspectionGap[] | null {
	const gaps = mergeInspectionGaps(stored, additions)
	return isPackageReadIncomplete ? mergeInspectionGaps(gaps, [{ reason: "package" }]) : gaps
}

function isInspectionIncomplete(
	options: CompareInspectionFindingsOptions,
	inspectionRow: { gaps?: unknown[] | null; budget?: boolean | null; readReasons?: string[] | null } | undefined,
): boolean {
	return Boolean(
		options.isDurable &&
			(options.preserveUnjudged ||
				inspectionRow?.gaps?.length ||
				inspectionRow?.budget ||
				inspectionRow?.readReasons?.includes("incomplete")),
	)
}

async function applyFindingChanges(
	transaction: import("@carlnotes/db").DbTransaction,
	inspectionId: string,
	topicId: string,
	commitSha: string,
	changes: ReturnType<typeof toInspectionFindingChanges>,
): Promise<void> {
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

	// write sparse patches without changing untouched fields.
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
}

function toFixedFindingIds({ id, status }: { id: string; status: string }): string[] {
	return status === "fixed" || status === "fixedUnverified" ? [id] : []
}

function toPartialInspectionFields(
	isPartialReport: boolean,
	inspectionRow?: {
		gaps?: import("@carlnotes/contracts/inspections").InspectionGap[] | null
		readReasons?: string[] | null
	},
): Partial<import("drizzle-orm/pg-core").PgUpdateSetSource<typeof inspections>> {
	// merge numeric coverage counts separately from encrypted details.
	if (!isPartialReport) {
		return {}
	}
	const counts = Object.fromEntries((inspectionRow?.gaps ?? []).map((gap) => [`partial_${gap.reason}`, 1]))
	return {
		reportGaps: inspectionRow?.gaps ?? null,
		recoveryMetrics: sql`coalesce(${inspections.recoveryMetrics},'{}'::jsonb) || ${JSON.stringify(counts)}::jsonb`,
		readReasons: [...new Set([...(inspectionRow?.readReasons ?? []), "incomplete"])],
		readEvidence: null,
	}
}

async function closeInspectionReport(
	options: CompareInspectionFindingsOptions,
	transaction: import("@carlnotes/db").DbTransaction,
	topicId: string,
	commitSha: string,
): Promise<void> {
	if (!options.isDurable) {
		return
	}
	// Identify interruption separately from a normal pause that releases report-only mail.
	if (options.interrupted) {
		await transaction.insert(inspectionSteps).values({
			topicId,
			inspectionId: options.inspectionId,
			stepKey: "interrupted-report",
			revision: options.revision ?? 0,
			payload: true,
		})
	}
	const completedInspection = await publishInspectionStatus(transaction, {
		inspectionId: options.inspectionId,
		topicId,
		commitSha,
		isDurable: true,
		interrupted: options.interrupted,
	})
	if (!completedInspection) {
		throw new Error("Inspection no longer running")
	}
}
