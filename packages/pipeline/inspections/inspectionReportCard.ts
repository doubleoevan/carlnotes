// an Inspection's report card, computed in code from the Topic's findings as the comparison wrote them and the lines
// its snapshot held: penalty points by severity, times 1.5 on the hot path and 1.5 again once reopened, over the lines
// counted in units of 10,000 raised to 0.8, mapped to a score as a percent to two decimals, overall and for each of the
// kind's subjects. no model computes any of it, and it reads no database
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionFindingSeverity, InspectionFindingStatus } from "@carlnotes/contracts/inspectionFindings"
import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import type { InspectionSeverityCounts, StoredInspectionReportCard } from "@carlnotes/contracts/inspectionReportCards"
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

// each severity's penalty points, what a finding on the hot path costs against the same finding off it, and what a
// reopened finding costs against one open for the first time
const SEVERITY_POINTS: Record<InspectionFindingSeverity, number> = { critical: 20, high: 8, medium: 3, low: 1 }
const HOT_PATH_MULTIPLIER = 1.5
const REOPENED_MULTIPLIER = 1.5

// the lines in one unit of the density, the power the units are raised to so that a codebase ten times larger earns
// about six times the room, the density at which the score falls to 100% / e, which design.md D3 picks from the dev
// database's inspections, the highest score, and the hundredths of a percent the score rounds down to
const DENSITY_LINES = 10_000
const DENSITY_LINES_EXPONENT = 0.8
const SCORE_DENSITY_SCALE = 30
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
 * points score 100. The density divides the points by the lines in units of 10,000 raised to 0.8.
 */
export function toInspectionScore(points: number, inspectedLineCount: number): number {
	const density = points / (Math.max(inspectedLineCount, 1) / DENSITY_LINES) ** DENSITY_LINES_EXPONENT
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
	changes: Pick<InspectionFindingChanges, "inserts" | "updates" | "mergedFindingIds">
}): GradedInspectionFinding[] {
	// a package can have several actions for one finding, including a deprecation alongside a feature
	const deprecatedPackageFindingFingerprints = new Set(
		packageChanges.flatMap((row) =>
			row.inspectionFindingFingerprint && row.packageChangeKinds.includes("Deprecations")
				? [row.inspectionFindingFingerprint]
				: [],
		),
	)

	// each stored finding with the fields its updates set
	const findingsById = new Map(storedFindings.map((storedFinding) => [storedFinding.id, storedFinding]))
	// A historical alias contributes through the stronger issue alone.
	for (const id of changes.mergedFindingIds ?? []) {
		findingsById.delete(id)
	}
	for (const { id, fields } of changes.updates) {
		const storedFinding = findingsById.get(id)
		if (storedFinding) {
			findingsById.set(id, {
				...storedFinding,
				fingerprint: fields.fingerprint ?? storedFinding.fingerprint,
				...toGradedFields(fields),
			})
		}
	}

	// each inserted finding, with the defaults of a report from before severity
	const insertedFindings = changes.inserts.map((insert) => ({
		fingerprint: insert.fingerprint,
		findingType: insert.findingType,
		subject: insert.subject ?? null,
		severity: insert.severity ?? "medium",
		isOnHotPath: insert.isOnHotPath ?? false,
		status: "open" as const,
		isNotInspected: false,
	}))
	return [...findingsById.values(), ...insertedFindings].map((finding) =>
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
	// each finding's points, times the multipliers on the hot path and once reopened, and each severity's count
	const severityCounts: InspectionSeverityCounts = { critical: 0, high: 0, medium: 0, low: 0 }
	let points = 0
	for (const finding of findings) {
		severityCounts[finding.severity] += 1
		points += toFindingPoints(finding)
	}
	return { score: toInspectionScore(points, inspectedLineCount), severityCounts }
}

// a finding's penalty points: its severity's, times the multipliers on the hot path and once reopened
function toFindingPoints({ severity, isOnHotPath, status }: GradedInspectionFinding): number {
	const hotPathMultiplier = isOnHotPath ? HOT_PATH_MULTIPLIER : 1
	const reopenedMultiplier = status === "reopened" ? REOPENED_MULTIPLIER : 1
	return SEVERITY_POINTS[severity] * hotPathMultiplier * reopenedMultiplier
}

// the fields of an update that the score reads, without the ones it leaves unset
function toGradedFields(
	fields: InspectionFindingChanges["updates"][number]["fields"],
): Partial<GradedInspectionFinding> {
	const { findingType, subject, severity, isOnHotPath, status, isNotInspected } = fields
	const gradedFields = { findingType, subject, severity, isOnHotPath, status, isNotInspected }
	return Object.fromEntries(Object.entries(gradedFields).filter(([, value]) => value !== undefined))
}
