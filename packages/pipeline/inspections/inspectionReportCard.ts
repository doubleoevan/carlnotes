// an Inspection's report card, computed in code from the Topic's findings as the comparison wrote them and the lines
// its snapshot held: penalty points by severity, times 1.5 on the hot path and 1.5 again once reopened. each further
// finding of one type in one subject adds less than the one before. the points over the square root of the lines map to
// a score as a percent to two decimals, overall and for each of the kind's subjects. no model computes any of it, and it
// reads no database
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionFindingSeverity, InspectionFindingStatus } from "@carlnotes/contracts/inspectionFindings"
import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import {
	INSPECTION_SCORE_FORMULA_VERSION,
	type InspectionSeverityCounts,
	type StoredInspectionReportCard,
} from "@carlnotes/contracts/inspectionReportCards"
import {
	INSPECTION_KINDS,
	type InspectionFindingType,
	type InspectionSubject,
	isPerformanceControlSubject,
	toInspectionFindingSubject,
} from "@carlnotes/contracts/inspections"
import type { InspectionFindingChanges } from "./inspectionFindingChanges"
import { toFileLines } from "./inspectionFindingFingerprint"
import { isGuideCandidate } from "./inspectionKindFiles"
import { isRulebookPath } from "./inspectionRulebook"
import { applyFindingUpdates } from "./mergedInspectionFindings"

// each severity's penalty points, what a finding on the hot path costs against the same finding off it, and what a
// reopened finding costs against one open for the first time
const SEVERITY_POINTS: Record<InspectionFindingSeverity, number> = { critical: 20, high: 8, medium: 3, low: 1 }
const HOT_PATH_MULTIPLIER = 1.5
const REOPENED_MULTIPLIER = 1.5

// the lines in which one penalty point costs about one percent of the score, the density at which the score falls to
// 100% / e, the highest score, and the hundredths of a percent the score rounds down to. a change of these constants or
// of the points needs a new INSPECTION_SCORE_FORMULA_VERSION
const DENSITY_LINES = 10_000
const SCORE_DENSITY_SCALE = 100
const TOP_SCORE = 100
const SCORE_HUNDREDTHS = 100

// a finding as the score reads it
export type GradedInspectionFinding = {
	findingType: InspectionFindingType
	isPackageDeprecated?: boolean
	// the subject its report named, null for one from before the subjects, which reads as its finding type's
	subject: InspectionSubject | null
	severity: InspectionFindingSeverity
	isOnHotPath: boolean
	status: InspectionFindingStatus
	isNotInspected: boolean
}

// what the score reads: the inspection kind, the Topic's findings as written, the lines the snapshot held, and how many
// findings the comparison confirmed fixed
type InspectionReportCardOptions = {
	isPartial?: boolean
	subjectsWithInspectionFindingCandidates?: ReadonlySet<InspectionSubject>
	unfinishedSubjects?: readonly string[]
	emptySubjects?: readonly string[]
	inspectionKind: InspectionKind
	findings: GradedInspectionFinding[]
	inspectedLineCount: number
	fixedCount: number
}

/**
 * Returns the report card of an Inspection: the score and the counted open findings by severity, overall and for each
 * of the kind's subjects, the findings confirmed fixed, and the findings dismissed.
 */
export function toInspectionReportCard({
	subjectsWithInspectionFindingCandidates,
	isPartial = false,
	unfinishedSubjects = [],
	emptySubjects = [],
	inspectionKind,
	findings,
	inspectedLineCount,
	fixedCount,
}: InspectionReportCardOptions): StoredInspectionReportCard {
	// the findings that count: open or reopened, in a file the Inspection inspected
	const graded = findings.filter(
		(row) =>
			row.isPackageDeprecated ||
			(row.findingType !== "adoptPackageFeature" &&
				row.findingType !== "adopt" &&
				row.findingType !== "reviewPackageChange"),
	)
	const countedFindings = graded.filter(
		({ status, isNotInspected }) => (status === "open" || status === "reopened") && !isNotInspected,
	)
	const dismissedCount = graded.filter(({ status }) => status === "dismissed").length

	// each subject's row from its own findings over the same lines
	const ungradedSubjects: NonNullable<StoredInspectionReportCard["ungradedSubjects"]> = []
	const subjects = INSPECTION_KINDS[inspectionKind].subjects.flatMap((subject) => {
		if (
			emptySubjects.includes(subject) ||
			unfinishedSubjects.includes(subject) ||
			isPerformanceControlSubject(subject)
		) {
			// check whether this control applies
			const isApplicable =
				!emptySubjects.includes(subject) &&
				(!isPerformanceControlSubject(subject) || subjectsWithInspectionFindingCandidates?.has(subject))
			if (!isApplicable || unfinishedSubjects.includes(subject)) {
				// record the ungraded subject
				ungradedSubjects.push({ subject, reason: isApplicable ? "incomplete" : "noEvidence" })
				return []
			}
		}

		// Grade each finished area against the inspected lines.
		const subjectInspectionFindings = countedFindings.filter(
			(inspectionFinding) => toInspectionFindingSubject(inspectionFinding) === subject,
		)
		return { subject, ...toGrade(subjectInspectionFindings, inspectedLineCount) }
	})
	// Keep all issues in the Fix all counts, including issues from unfinished areas.
	const finishedSubjects = new Set(subjects.map(({ subject }) => subject))
	const incompleteCount = ungradedSubjects.filter((ungradedSubject) => ungradedSubject.reason === "incomplete").length
	const hasGaps = isPartial || incompleteCount > 0 || !finishedSubjects.size
	const overallGrade = toGrade(countedFindings, inspectedLineCount)
	if (hasGaps) {
		// Grade only findings from completed areas.
		const completedFindings = countedFindings.filter((countedFinding) =>
			finishedSubjects.has(toInspectionFindingSubject(countedFinding)),
		)
		overallGrade.score = toGrade(completedFindings, inspectedLineCount).score
	}
	return {
		...overallGrade,
		scoreFormulaVersion: INSPECTION_SCORE_FORMULA_VERSION,
		...(hasGaps
			? {
					isPartial: true,
					score: finishedSubjects.size ? overallGrade.score : null,
					issueCount: findings.filter(
						(row) => (row.status === "open" || row.status === "reopened") && !row.isNotInspected,
					).length,
					coverageLabel: finishedSubjects.size
						? `Partial: ${finishedSubjects.size} of ${finishedSubjects.size + incompleteCount} areas`
						: `0 of ${incompleteCount} areas finished`,
				}
			: {}),
		fixedCount,
		dismissedCount,
		subjects,
		...(ungradedSubjects.length ? { ungradedSubjects } : {}),
	}
}

/**
 * Returns the score of penalty points over the inspected lines as a percent rounded down to two decimals, so only no
 * points score 100. The density divides the points by the square root of the lines in units of 10,000.
 */
export function toInspectionScore(points: number, inspectedLineCount: number): number {
	const density = points / Math.sqrt(Math.max(inspectedLineCount, 1) / DENSITY_LINES)
	return Math.floor(TOP_SCORE * SCORE_HUNDREDTHS * Math.exp(-density / SCORE_DENSITY_SCALE)) / SCORE_HUNDREDTHS
}

/**
 * Returns how many lines a snapshot's files hold.
 */
export function countInspectedLines(snapshotFiles: Map<string, string>, inspectionKind?: InspectionKind): number {
	let lineCount = 0
	for (const [path, fileText] of snapshotFiles) {
		// a Quality Inspection does not count the rulebook and guide files
		if (inspectionKind === "quality" && (isRulebookPath(path) || isGuideCandidate(path))) {
			continue
		}
		lineCount += toFileLines(fileText).length
	}
	return lineCount
}

/**
 * Returns a Topic's findings as the comparison writes them: each stored finding with its updates applied in order, and
 * each inserted one, open and inspected.
 */
export function toWrittenInspectionFindings({
	storedFindings,
	changes,
	packageChanges = [],
}: {
	packageChanges?: Pick<InspectionPackageChange, "inspectionFindingFingerprint" | "packageChangeKinds">[]
	storedFindings: (GradedInspectionFinding & { id: string; fingerprint?: string })[]
	changes: Pick<InspectionFindingChanges, "inserts" | "updates" | "mergedFindings">
}): GradedInspectionFinding[] {
	// a package can have several actions for one finding, including a deprecation alongside a feature
	const deprecatedPackageFindingFingerprints = new Set(
		packageChanges.flatMap((row) =>
			row.inspectionFindingFingerprint && row.packageChangeKinds.includes("Deprecations")
				? [row.inspectionFindingFingerprint]
				: [],
		),
	)

	// each inserted finding, with the defaults of a report from before severity
	const insertedFindings = changes.inserts.map((insert) => ({
		id: insert.id,
		fingerprint: insert.fingerprint,
		findingType: insert.findingType,
		subject: insert.subject ?? null,
		severity: insert.severity ?? "medium",
		isOnHotPath: insert.isOnHotPath ?? false,
		status: "open" as const,
		isNotInspected: false,
	}))

	// each finding with the fields its updates set. a merged one contributes through the finding that stays
	const findingsById = applyFindingUpdates([...storedFindings, ...insertedFindings], changes.updates)
	const unmergedFindings = [...findingsById.values()].filter(({ id }) => !changes.mergedFindings?.[id])
	return unmergedFindings.map((finding) =>
		finding.fingerprint && deprecatedPackageFindingFingerprints.has(finding.fingerprint)
			? { ...finding, isPackageDeprecated: true }
			: finding,
	)
}

// the score and the open findings by severity of a set of counted findings
function toGrade(
	findings: GradedInspectionFinding[],
	inspectedLineCount: number,
): { score: number; severityCounts: InspectionSeverityCounts } {
	const severityCounts: InspectionSeverityCounts = { critical: 0, high: 0, medium: 0, low: 0 }
	for (const { severity } of findings) {
		severityCounts[severity] += 1
	}
	return { score: toInspectionScore(toPenaltyPoints(findings), inspectedLineCount), severityCounts }
}

// the penalty points of a set of counted findings. within one finding type and subject the costliest finding counts in
// full and each further one adds less, so that n equal findings cost as much as the square root of n
function toPenaltyPoints(findings: GradedInspectionFinding[]): number {
	const repeatedFindings = Map.groupBy(
		findings,
		(finding) => `${finding.findingType} ${toInspectionFindingSubject(finding)}`,
	)
	let penaltyPoints = 0
	for (const findingsOfOneType of repeatedFindings.values()) {
		// add each finding's share, the costliest first
		const sortedPoints = findingsOfOneType.map(toFindingPoints).toSorted((first, second) => second - first)
		for (const [i, findingPoints] of sortedPoints.entries()) {
			penaltyPoints += findingPoints * (Math.sqrt(i + 1) - Math.sqrt(i))
		}
	}
	return penaltyPoints
}

// a finding's penalty points: its severity's, times the multipliers on the hot path and once reopened
function toFindingPoints({ severity, isOnHotPath, status }: GradedInspectionFinding): number {
	const hotPathMultiplier = isOnHotPath ? HOT_PATH_MULTIPLIER : 1
	const reopenedMultiplier = status === "reopened" ? REOPENED_MULTIPLIER : 1
	return SEVERITY_POINTS[severity] * hotPathMultiplier * reopenedMultiplier
}
