// the report each inspection kind's model sends for a finding, with each field's limit, and the snapshot lines that a
// Quality or a Security report cites beside its own
import type { InspectionKind } from "@carlnotes/contracts/enums"
import {
	inspectionFindingImpacts,
	inspectionFindingSeverities,
	inspectionFixEfforts,
	MAX_FINDING_FIX_CHARS,
	MAX_FINDING_MECHANISM_CHARS,
	MAX_FIX_SKETCH_LINES,
} from "@carlnotes/contracts/inspectionFindings"
import { z } from "zod"
import { toFileLines } from "./inspectionFindingFingerprint"

// a report as the model sends it, with each field's limit
const inspectionFindingReport = z.object({
	filePath: z.string().min(1),
	symbolName: z.string().min(1),
	findingType: z.string().min(1),
	startLine: z.number().int().positive(),
	endLine: z.number().int().positive(),
	focusLine: z.number().int().positive(),
	mechanism: z.string().trim().min(1).max(MAX_FINDING_MECHANISM_CHARS),
	fix: z.string().trim().min(1).max(MAX_FINDING_FIX_CHARS),
	impact: z.enum(inspectionFindingImpacts),
	severity: z.enum(inspectionFindingSeverities),
	isOnHotPath: z.boolean(),
	subject: z.string().min(1),
	fixEffort: z.enum(inspectionFixEfforts),
	fixSketch: z
		.string()
		.refine((fixSketch) => toFileLines(fixSketch).length <= MAX_FIX_SKETCH_LINES, {
			error: `Too big: expected at most ${MAX_FIX_SKETCH_LINES} lines`,
		})
		.optional(),
})

// Reuse the primary location contract for supporting control sites.
const performanceFindingReport = inspectionFindingReport.extend({
	supportingSites: z
		.array(
			inspectionFindingReport.pick({
				filePath: true,
				symbolName: true,
				startLine: true,
				endLine: true,
				focusLine: true,
			}),
		)
		.max(20)
		.optional(),
	controlCheckExplanation: z.string().trim().min(1).max(2000).optional(),
})

// one line of the snapshot that a report cites
const citedSite = z.object({ path: z.string().min(1), line: z.number().int().positive() })

export const MAX_CITED_SITES = 500
export const relatedSitesSchema = z.array(citedSite).max(MAX_CITED_SITES)

// a Quality report, with its other affected sites and the evidence of its responsibilities and its names
const qualityFindingReport = inspectionFindingReport.extend({
	relatedSites: relatedSitesSchema.optional(),
	responsibilities: z.array(z.string().trim().min(3).max(300)).max(12).optional(),
	namingEvidence: z.enum(["ordinary", "brokenWrittenRule", "contradiction", "unexplained"]).optional(),
})

// a Security report: the untrusted source or the route first, then each hop and the sink, the controls read that do not
// block the path, who can reach the weakness from an external entry point, and whether every control on it was read
const securityFindingReport = inspectionFindingReport.extend({
	pathSites: z.array(citedSite).max(20).optional(),
	controlSites: z.array(citedSite).max(20).optional(),
	reachability: z.enum(["public", "signedIn", "privileged", "internal", "unknown"]),
	isEveryControlRead: z.boolean(),
})

// a cited line, and the parsed reports of every kind, of Quality, and of Security
export type CitedSite = z.infer<typeof citedSite>
export type InspectionFindingReport = z.infer<typeof inspectionFindingReport>
export type PerformanceFindingReport = z.infer<typeof performanceFindingReport>
export type QualityFindingReport = z.infer<typeof qualityFindingReport>
export type SecurityFindingReport = z.infer<typeof securityFindingReport>

/**
 * Returns the report schema of an inspection kind.
 */
export function toFindingReportSchema(
	inspectionKind: InspectionKind,
):
	| typeof inspectionFindingReport
	| typeof performanceFindingReport
	| typeof qualityFindingReport
	| typeof securityFindingReport {
	// select the performance report
	if (inspectionKind === "performance") {
		return performanceFindingReport
	}
	// resolve the remaining inspection kinds
	if (inspectionKind === "quality") {
		return qualityFindingReport
	}
	return inspectionKind === "security" ? securityFindingReport : inspectionFindingReport
}

/**
 * Returns each cited path and line once.
 */
export function distinctCitedSites(citedSites: CitedSite[]): CitedSite[] {
	return [
		...new Map(
			citedSites.map((reportedSite) => [JSON.stringify([reportedSite.path, reportedSite.line]), reportedSite]),
		).values(),
	]
}

/**
 * Returns each cited site once, or null if one of them is not a nonempty line of the snapshot.
 */
export function toCitedSites(citedSites: CitedSite[], snapshotFiles: Map<string, string>): CitedSite[] | null {
	const distinctSites = distinctCitedSites(citedSites)
	const isEverySiteNonempty = distinctSites.every(({ path: sitePath, line: siteLine }) =>
		snapshotFiles.get(sitePath)?.split("\n")[siteLine - 1]?.trim(),
	)
	return isEverySiteNonempty ? distinctSites : null
}
