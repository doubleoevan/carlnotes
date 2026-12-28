// the Fix Prompt's read of Inspection Findings: up to a limit of a Topic's findings in the read's order, each with the
// fix sketch, the fix guidance, and the fix effort that only a Fix Prompt reads

import type {
	InspectionFinding,
	InspectionFindingStatus,
	InspectionFixEffort,
} from "@carlnotes/contracts/inspectionFindings"
import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { inspectionFindings } from "@carlnotes/db/schema/inspections"
import { restoreFindingServerNames } from "@carlnotes/pipeline/inspections/serverPlaceholders"
import { and, eq, inArray } from "drizzle-orm"
import {
	type InspectionFindingsOrder,
	readFindingContext,
	selectInspectionFindingRows,
	toFindingsFilters,
	toInspectionFinding,
} from "./inspectionFindingRows"

// a finding as every read returns it, with the fix sketch only a Fix Prompt quotes and the fix effort whose model lines
// it shows
export type FixPromptFinding = {
	finding: InspectionFinding
	fixSketch: string | null
	fixGuidance?: string | null
	fixEffort: InspectionFixEffort | null
}

// the columns that only a Fix Prompt reads, and the real names of the private package servers in their text
export const fixFieldColumns = {
	fixSketch: inspectionFindings.fixSketch,
	fixEffort: inspectionFindings.fixEffort,
	fixGuidance: inspectionFindings.fixGuidance,
	privateServerPlaceholders: inspectionFindings.privateServerPlaceholders,
}

// what an export's read asks for: the Topic and the reader, then the statuses and the subject, every one if none
type FixPromptFindingsOptions = {
	selectedIds?: string[]
	topicId: string
	userId: string
	statuses?: InspectionFindingStatus[]
	subject?: InspectionSubject
	// the read's order, whether it keeps only the findings the latest Inspection read, and how many it reads at most
	order?: InspectionFindingsOrder
	isInspected?: boolean
	limit: number
}

/**
 * Reads up to a limit of a Topic's Inspection Findings of the statuses, every status if none, in the read's order, each
 * with its fix sketch and the reader's thumbs. `isInspected` keeps only the findings the latest Inspection read.
 */
export async function readFixPromptFindings({
	topicId,
	userId,
	statuses,
	subject,
	order,
	isInspected: shouldShowLatestReadOnly,
	selectedIds,
	limit,
}: FixPromptFindingsOptions): Promise<FixPromptFinding[]> {
	// the Topic's findings of the list's statuses, every status if none, of the subject if one, and only those the latest
	// Inspection read if asked
	const findingsFilter = and(
		...toFindingsFilters({ topicId, statuses, subject, isInspected: shouldShowLatestReadOnly }),
		selectedIds ? inArray(inspectionFindings.id, selectedIds) : undefined,
	)

	// Limit decryption to the same ordered findings that the export returns.
	const [findingRows, findingContext] = await Promise.all([
		selectInspectionFindingRows({ filter: findingsFilter, limit, userId, order }),
		readFindingContext(topicId),
	])
	if (!findingRows.length) {
		return []
	}

	// read the fields that only a Fix Prompt shows
	const fixFieldRows = await db
		.select({ id: inspectionFindings.id, ...fixFieldColumns })
		.from(inspectionFindings)
		.where(
			and(
				eq(inspectionFindings.topicId, topicId),
				inArray(
					inspectionFindings.id,
					findingRows.map((row) => row.id),
				),
			),
		)

	// each finding with its fix sketch and fix effort
	const fixFieldsById = new Map(
		fixFieldRows.map((fixFieldRow) => [fixFieldRow.id, restoreFindingServerNames(fixFieldRow)]),
	)
	return findingRows.map((findingRow) => ({
		finding: toInspectionFinding(findingRow, findingContext, true),
		fixSketch: fixFieldsById.get(findingRow.id)?.fixSketch ?? null,
		fixGuidance: fixFieldsById.get(findingRow.id)?.fixGuidance,
		fixEffort: fixFieldsById.get(findingRow.id)?.fixEffort ?? null,
	}))
}
