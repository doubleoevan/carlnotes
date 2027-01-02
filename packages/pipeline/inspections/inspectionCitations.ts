import { FINDING_TYPE_SUBJECTS, type InspectionFindingType } from "@carlnotes/contracts/inspectionKinds"
import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import { z } from "zod"
import type { InspectionReadRange } from "./inspectionCheckpoint"
import type { InspectionDecision } from "./inspectionDecisions"
import { type CitedSite, distinctCitedSites, relatedSitesSchema } from "./inspectionFindingReports"
import { mergeInspectionRanges } from "./inspectionSubjectUsage"
import { findFileSecretValues, redactSecretValues } from "./secretValues"

const namingReportSchema = z.object({
	findingType: z.literal("moduleNamingAndComments"),
	filePath: z.string(),
	focusLine: z.number().int().positive(),
	relatedSites: relatedSitesSchema.optional(),
})
const rejectionSchema = z.object({
	findingType: z.string().min(1),
	reason: z.string().trim().min(1),
	sites: relatedSitesSchema.min(1),
	requiresWholeFile: z.boolean().optional(),
})

/**
 * Checks citations against complete lines delivered in earlier turns of this session.
 */
export function createInspectionCitations(
	files: Map<string, string>,
	pages: () => readonly InspectionReadRange[],
	subjects?: readonly InspectionSubject[],
	excerpts?: ReadonlyMap<string, string>,
): InspectionCitations {
	// split a cited file once even for a long list of examples
	const sourceLinesByPath = new Map<string, string[]>()
	function sourceLines(path: string): string[] {
		return sourceLinesByPath.getOrInsertComputed(path, () => files.get(path)?.split("\n") ?? [])
	}
	// require a complete, nonblank line that reached an earlier turn
	function isSiteVisible({ path, line }: CitedSite): boolean {
		return (
			pages().some((page) => page.path === path && page.start <= line && line <= page.end) &&
			!!sourceLines(path)[line - 1]?.trim()
		)
	}
	// check the union of complete pages before accepting a claim of absence
	function isWholeFileVisible(path: string): boolean {
		const lines = sourceLines(path)
		if (excerpts?.has(path) || !lines.length) {
			return false
		}
		// require continuous coverage from the first line to the last
		const [firstRange] = mergeInspectionRanges(pages().filter((page) => page.path === path))
		return firstRange?.start === 1 && firstRange.end >= lines.length
	}
	// include the focused line in the evidence count
	function namingSites(input: unknown): CitedSite[] | undefined {
		const parsedNamingReport = namingReportSchema.safeParse(input)
		if (!parsedNamingReport.success) {
			return
		}
		const { filePath, focusLine, relatedSites = [] } = parsedNamingReport.data
		return distinctCitedSites([{ path: filePath, line: focusLine }, ...relatedSites])
	}
	// record only rejections supported by verified lines
	function toRejectionDecision(input: unknown): InspectionDecision | undefined {
		const parsedRejection = rejectionSchema.safeParse(input)
		if (!parsedRejection.success) {
			return
		}
		// validate the type before consulting its assigned subject
		const { findingType, sites, reason, requiresWholeFile } = parsedRejection.data
		if (!Object.hasOwn(FINDING_TYPE_SUBJECTS, findingType)) {
			return
		}
		// require a finding type assigned to this conversation
		const subject = FINDING_TYPE_SUBJECTS[findingType as InspectionFindingType]
		if (subjects && !subjects.includes(subject)) {
			return
		}
		// require visible evidence for each distinct site
		const distinctSites = distinctCitedSites(sites)
		const firstSite = distinctSites[0]
		if (!firstSite || !distinctSites.every(isSiteVisible)) {
			return
		}
		// require complete coverage of every file cited for a missing example
		const citedPaths = [...new Set(distinctSites.map(({ path }) => path))]
		if ((requiresWholeFile || subject === "namingAndComments") && !citedPaths.every(isWholeFileVisible)) {
			return
		}
		// persist only scrubbed reasons and coordinates
		const secretValues = findFileSecretValues(files, citedPaths)
		return {
			stage: "verification",
			outcome: "rejected",
			filePath: firstSite.path,
			line: firstSite.line,
			findingType,
			reason: redactSecretValues(reason, secretValues),
			citedSites: distinctSites.map(({ path: filePath, line }) => ({ filePath, line })),
		}
	}
	return { isSiteVisible, namingSites, toRejectionDecision }
}

export type InspectionCitations = {
	isSiteVisible: (site: CitedSite) => boolean
	namingSites: (input: unknown) => CitedSite[] | undefined
	toRejectionDecision: (input: unknown) => InspectionDecision | undefined
}
