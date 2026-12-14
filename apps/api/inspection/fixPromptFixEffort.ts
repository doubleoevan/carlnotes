// the fix effort whose model lines a Fix Prompt shows: its issue's own, and an export's from its hardest issue and how
// many issues it holds
import {
	type InspectionFinding,
	type InspectionFixEffort,
	inspectionFixEfforts,
} from "@carlnotes/contracts/inspectionFindings"

// the fix effort of an issue that no report has judged yet, which shows the large lines
const UNJUDGED_FIX_EFFORT: InspectionFixEffort = "large"

// Four issues require at least medium fix effort. Ten require large.
const EXPORT_INSPECTION_FINDING_THRESHOLDS: { minInspectionFindingCount: number; fixEffort: InspectionFixEffort }[] = [
	{ minInspectionFindingCount: 10, fixEffort: "large" },
	{ minInspectionFindingCount: 4, fixEffort: "medium" },
]

/**
 * Returns the fix effort whose model lines an issue's Fix Prompt shows: the issue's own, or large if no report has
 * judged it yet.
 */
export function toFixPromptFixEffort(
	fixEffort: InspectionFixEffort | null,
	finding?: Pick<InspectionFinding, "findingType" | "filePath">,
): InspectionFixEffort {
	// Earlier manifest reviews used the migration plan’s effort even when only compatibility needed checking.
	if (finding?.findingType === "reviewPackageChange" && /(^|\/)package\.json$/.test(finding.filePath)) {
		return "medium"
	}
	return fixEffort ?? UNJUDGED_FIX_EFFORT
}

/**
 * Returns the fix effort whose model lines an export shows: its hardest issue's, raised to what its count of issues
 * calls for.
 */
export function toFixPromptExportFixEffort(fixEfforts: (InspectionFixEffort | null)[]): InspectionFixEffort {
	// the fix effort the count of issues calls for, small for a few
	const countFixEffort =
		EXPORT_INSPECTION_FINDING_THRESHOLDS.find(
			({ minInspectionFindingCount }) => fixEfforts.length >= minInspectionFindingCount,
		)?.fixEffort ?? "small"

	// the most work among the count's fix effort and each issue's
	return fixEfforts
		.map((effort) => toFixPromptFixEffort(effort))
		.reduce(
			(largestFixEffort, fixEffort) =>
				inspectionFixEfforts.indexOf(fixEffort) > inspectionFixEfforts.indexOf(largestFixEffort)
					? fixEffort
					: largestFixEffort,
			countFixEffort,
		)
}
