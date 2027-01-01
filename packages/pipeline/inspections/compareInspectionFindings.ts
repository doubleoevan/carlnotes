// Publish findings, events, counts and coverage under the same Topic lock as manual status changes.
// The publication timestamp lets retries return the stored counts without publishing twice.

import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionFindingCounts, InspectionFindingUsage } from "@carlnotes/contracts/inspectionFindings"
import { type InspectionPackageChange, inspectionPathExclusion } from "@carlnotes/contracts/inspectionPackageChanges"
import type { StoredInspectionReportCard } from "@carlnotes/contracts/inspectionReportCards"
import {
	INSPECTION_KINDS,
	type InspectionGap,
	type InspectionSubject,
	toInspectionFindingSubject,
} from "@carlnotes/contracts/inspections"
import type { SecurityProof } from "@carlnotes/contracts/securityProof"
import { type DbTransaction, db } from "@carlnotes/db"
import { inspectionLineage } from "@carlnotes/db/inspectionDispatchLimits"
import { publishedReportFilter } from "@carlnotes/db/inspectionReports"
import { inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { clearStatusReads } from "@carlnotes/db/statusReadCaches"
import { clearVisitorPagesOfTopic } from "@carlnotes/db/visitorPageCaches"
import { trackBotEvent } from "@carlnotes/server/analytics"
import { reportError } from "@carlnotes/server/monitoring"
import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm"
import { type InspectionApplicableSubjects, toInspectionApplicableSubjects } from "./inspectionApplicableSubjects"
import type { InspectionRecheckResult } from "./inspectionCheckpoint"
import { type InspectionFindingMarks, toInspectionFindingChanges } from "./inspectionFindingChanges"
import { mergeInspectionGaps } from "./inspectionProgress"
import { countInspectedLines, toInspectionReportCard, toWrittenInspectionFindings } from "./inspectionReportCard"
import { readSnapshotSource } from "./readAvailableSource"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"
import {
	applyFindingChanges,
	closeInspectionReport,
	readInspectionFindingMarks,
	toFixedFindingIds,
	toPartialInspectionFields,
} from "./writeInspectionComparison"

// what the comparison reads beside the Inspection's row
export type CompareInspectionFindingsOptions = {
	interim?: boolean
	revision?: number
	isDurable?: boolean
	preserveUnjudged?: boolean
	withoutComparison?: boolean
	interrupted?: boolean
	gaps?: InspectionGap[]
	unfinishedSubjects?: string[]
	readLines?: number
	scopedReads?: boolean
	// the subjects that the finding pass found applicable. absent if the pass was saved without these subjects
	applicableSubjects?: InspectionApplicableSubjects
	inspectionId: string
	reports: VerifiedInspectionFinding[]
	recheckResults: Record<string, InspectionRecheckResult>
	securityProofUpdates?: Record<string, SecurityProof>
	// the findings that report a query again, each by its fingerprint with the fingerprint of the finding at the query
	repeatedQueries?: Record<string, string>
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
	// take the start of the first Inspection of its chain. the ones that continue it read the commit that it pinned
	const { inspectionId } = options
	const firstInspectionStartedAt = sql`(select min(${inspections.startedAt}) from ${inspections}
		where ${inspections.id} in (select id from ${inspectionLineage(inspectionId)}))`.mapWith(inspections.startedAt)

	// the Inspection's Topic and commit, which the pin stored
	const [inspection] = await db
		.select({
			topicId: inspections.topicId,
			inspectionKind: inspections.inspectionKind,
			commitSha: inspections.commitSha,
			startedAt: firstInspectionStartedAt,
		})
		.from(inspections)
		.where(eq(inspections.id, inspectionId))

	// a deleted Topic or a row with no pin has nothing to compare
	const { topicId, inspectionKind, commitSha, startedAt } = inspection ?? {}
	if (!topicId || !inspectionKind || !commitSha || !startedAt) {
		throw new Error(`inspection ${inspectionId} has no Topic or no pinned commit to compare`)
	}

	// Recompute applicability over the whole selection, including unchanged files outside an incremental session.
	const { subjectsWithInspectionFindingCandidates, emptySubjects } = await readApplicableSubjects(
		options,
		inspectionKind,
		topicId,
	)
	// read durable coverage and the writer generation under the publication lock.
	const progressFields = {
		...(options.isDurable
			? {
					revision: inspections.progressRevision,
					status: inspections.status,
					gaps: inspections.reportGaps,
					readReasons: inspections.readReasons,
					budget: inspections.isPassStoppedAtBudget,
					usage: inspections.findingUsage,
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
				hasInterimReport: isNotNull(inspections.reportCard),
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
				firstInspectionId: inspectionFindings.firstInspectionId,
				lastSeenInspectionId: inspectionFindings.lastSeenInspectionId,
				status: inspectionFindings.status,
				filePath: inspectionFindings.filePath,
				symbolName: inspectionFindings.symbolName,
				findingType: inspectionFindings.findingType,
				startLine: inspectionFindings.startLine,
				endLine: inspectionFindings.endLine,
				symbolLinesHash: inspectionFindings.symbolLinesHash,
				isNotInspected: inspectionFindings.isNotInspected,
				privateServerPlaceholders: inspectionFindings.privateServerPlaceholders,
				securityProof: inspectionFindings.securityProof,
				// and the fields the report card grades
				subject: inspectionFindings.subject,
				severity: inspectionFindings.severity,
				impact: inspectionFindings.impact,
				isOnHotPath: inspectionFindings.isOnHotPath,
			})
			.from(inspectionFindings)
			.where(eq(inspectionFindings.topicId, topicId))
		// A resumed checkpoint can contain the same historical fixture as a stored finding.
		const isInspectionFindingInScope = ({ filePath }: { filePath: string }): boolean =>
			inspectionKind !== "upgrades" || !inspectionPathExclusion(filePath)
		const storedFindings = allInspectionFindings.filter(isInspectionFindingInScope)
		const fixedIds = storedFindings.flatMap(toFixedFindingIds)
		const marksByFindingId = options.withoutComparison
			? new Map<string, InspectionFindingMarks>()
			: await readInspectionFindingMarks(transaction, fixedIds)

		// the findings that the last report merged into another one
		const [lastReport] = await transaction
			.select({ reportCard: inspections.reportCard })
			.from(inspections)
			.where(publishedReportFilter(topicId))
			.orderBy(desc(inspections.startedAt))
			.limit(1)

		// Decide coverage and the publication's own reasons only after fencing the revision.
		const packageCoverage = writtenRow?.inspectionPackageChanges
		const reportedGaps = toPublicationGaps(writtenRow?.gaps, options.gaps, packageCoverage?.incomplete)
		const isPartialReport = isInspectionIncomplete(options, { ...writtenRow, gaps: reportedGaps })
		const gaps = reportedGaps ?? missingCoverage(options, isPartialReport, writtenRow?.budget)
		// keep unjudged findings when an independent stage added a gap under the lock.
		const changes = toInspectionFindingChanges({
			...options,
			preserveUnjudged: isPartialReport || options.preserveUnjudged,
			reports: options.reports.filter(isInspectionFindingInScope),
			inspection: { id: inspectionId, commitSha, startedAt },
			storedFindings,
			marksByFindingId,
			lastMergedFindings: lastReport?.reportCard?.mergedFindings,
		})
		await applyFindingChanges(transaction, inspectionId, topicId, commitSha, changes, inspectionKind !== "upgrades")
		// the counts and the report card, with findings_written_at, which a second call finds
		const inspectedLineCount = options.readLines ?? countInspectedLines(options.snapshotFiles, inspectionKind)
		const reportCard: StoredInspectionReportCard = {
			...gradeInspection({
				isPartial: isPartialReport,
				usage: writtenRow?.usage,
				gaps,
				subjectsWithInspectionFindingCandidates,
				emptySubjects,
				unfinishedSubjects: options.unfinishedSubjects,
				inspectionKind,
				findings: toWrittenInspectionFindings({
					storedFindings,
					changes,
					packageChanges: await readPackageChangesForGrading(transaction, topicId, storedFindings, packageCoverage),
				}),
				inspectedLineCount,
				fixedCount: changes.counts.fixedCount,
			}),
			mergedFindings: changes.mergedFindings,
		}
		countProofTests(inspectionKind, reportCard, changes)
		await transaction
			.update(inspections)
			.set({
				findingCounts: options.withoutComparison ? null : changes.counts,
				inspectedLineCount,
				reportCard,
				...publicationFields(options, isPartialReport, { ...writtenRow, gaps }),
			})
			.where(eq(inspections.id, inspectionId))
		await closeInspectionReport(options, transaction, topicId, commitSha, !!writtenRow?.hasInterimReport)
		return {
			counts: options.withoutComparison ? null : changes.counts,
			isWritten: true,
			stopped: gaps?.some((gap) => gap.reason === "stopped"),
		}
	})

	// no visitor's copy of the Topic's pages shows a status the comparison changed
	if (isWritten && options.isDurable && !options.interim) {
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

function publicationFields(
	options: CompareInspectionFindingsOptions,
	isPartial: boolean,
	coverageFields: Parameters<typeof toPartialInspectionFields>[1],
): ReturnType<typeof toPartialInspectionFields> {
	return options.interim
		? {}
		: { findingsWrittenAt: new Date(), ...toPartialInspectionFields(isPartial, coverageFields) }
}

// the Performance subjects that have a candidate and the subjects of a scoped read that have no file
async function readApplicableSubjects(
	{ preserveUnjudged, scopedReads, snapshotFiles, applicableSubjects, inspectionId }: CompareInspectionFindingsOptions,
	inspectionKind: InspectionKind,
	topicId: string,
): Promise<{
	subjectsWithInspectionFindingCandidates?: Set<InspectionSubject>
	emptySubjects?: InspectionSubject[]
}> {
	// skip the read if the comparison uses neither list
	if ((preserveUnjudged && !applicableSubjects) || (inspectionKind !== "performance" && !scopedReads)) {
		return {}
	}
	// use the subjects that the finding pass kept. a pass saved without kept subjects reads the source again
	const { subjectsWithInspectionFindingCandidates, emptySubjects } =
		applicableSubjects ??
		toInspectionApplicableSubjects({
			inspectionKind,
			snapshotFiles,
			sourceRead: await readSnapshotSource({
				snapshotFiles,
				inspectionKind,
				pinnedInspection: { inspectionId, topicId },
			}),
		})
	return {
		subjectsWithInspectionFindingCandidates:
			inspectionKind === "performance" ? new Set(subjectsWithInspectionFindingCandidates) : undefined,
		emptySubjects: scopedReads ? emptySubjects : undefined,
	}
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

/**
 * Applies the same grading rules to live and recovered reports.
 */
export function gradeInspection(
	options: Parameters<typeof toInspectionReportCard>[0] & {
		usage?: InspectionFindingUsage | null
		gaps?: InspectionGap[] | null
	},
): StoredInspectionReportCard {
	// Recover subject scope from the last settled counters when a checkpoint is missing.
	const bySubject = options.usage?.bySubject
	const subjects = INSPECTION_KINDS[options.inspectionKind].subjects
	const unfinishedSubjects = new Set(options.unfinishedSubjects)
	const emptySubjects = new Set(options.emptySubjects)
	// Infer only from inspected findings on legacy reports without a saved candidate set.
	const subjectsWithCandidates = new Set(
		options.findings.filter((finding) => !finding.isNotInspected).map((finding) => toInspectionFindingSubject(finding)),
	)
	// Include unfinished areas preserved by a prior publication.
	const unfinishedAreaNames = (options.gaps ?? [])
		.filter((gap) => gap.reason === "subject")
		.flatMap((gap) => gap.items ?? [])
	for (const areaName of unfinishedAreaNames) {
		unfinishedSubjects.add(areaName)
	}

	// Distinguish an interrupted session from a subject with no applicable source.
	for (const subject of subjects) {
		const subjectUsage = bySubject?.[subject]
		if (subjectUsage?.coverage === "noEvidence") {
			emptySubjects.add(subject)
		}
		// Retain applicable subjects even without findings.
		if (subjectUsage?.scopeFiles) {
			subjectsWithCandidates.add(subject)
		}
		// Treat an explicit list as the settled pass's record of the areas it could not finish.
		const lacksCompletion = options.unfinishedSubjects === undefined && subjectUsage?.coverage !== "read"
		if (options.isPartial && (lacksCompletion || ["incomplete", "unread"].includes(subjectUsage?.coverage ?? ""))) {
			unfinishedSubjects.add(subject)
		}
	}
	try {
		return toInspectionReportCard({
			...options,
			unfinishedSubjects: [...unfinishedSubjects],
			emptySubjects: [...emptySubjects],
			subjectsWithInspectionFindingCandidates:
				options.subjectsWithInspectionFindingCandidates ?? subjectsWithCandidates,
		})
	} catch (error) {
		// Retain evidence and mark every area ungraded when historic metadata cannot be interpreted.
		reportError(error, "inspection")
		return toInspectionReportCard({ ...options, findings: [], isPartial: true, unfinishedSubjects: subjects })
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

// Retain a reason for older interrupted reads even when no gap was saved before publication.
function missingCoverage(
	options: CompareInspectionFindingsOptions,
	isPartial: boolean,
	budget?: boolean | null,
): InspectionGap[] | null {
	if (!isPartial) {
		return null
	}
	if (options.unfinishedSubjects?.length) {
		return [{ reason: "subject", items: options.unfinishedSubjects }]
	}
	// Prefer the known stop over a nonspecific interruption.
	if (budget) {
		return [{ reason: "budget" }]
	}
	return [{ reason: options.withoutComparison ? "comparison" : "error" }]
}

function isInspectionIncomplete(
	options: CompareInspectionFindingsOptions,
	inspectionRow: { gaps?: unknown[] | null; budget?: boolean | null; readReasons?: string[] | null } | undefined,
): boolean {
	return Boolean(
		options.unfinishedSubjects?.length ||
			options.gaps?.length ||
			(options.isDurable &&
				(options.preserveUnjudged ||
					inspectionRow?.gaps?.length ||
					inspectionRow?.budget ||
					inspectionRow?.readReasons?.includes("incomplete"))),
	)
}

// Count only transitions that this report confirmed.
function countProofTests(
	inspectionKind: string,
	reportCard: StoredInspectionReportCard,
	changes: ReturnType<typeof toInspectionFindingChanges>,
): void {
	if (inspectionKind === "security") {
		reportCard.fixedWithProofTestCount = changes.updates.filter(
			({ fields }) => fields.status === "fixed" && fields.securityProof?.behavior?.proofTest?.coverage === "all",
		).length
	}
}
