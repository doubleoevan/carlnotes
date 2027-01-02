import { withInspectionCalls } from "@carlnotes/models/inspectionModelCalls"
import { chargeInspection, readInspectionStep } from "@carlnotes/pipeline/inspections/inspectionCost"
import { refreshReportChapterTitlesAndRanks } from "@carlnotes/pipeline/inspections/inspectionReportChapters"
import { loadPinnedInspection } from "@carlnotes/pipeline/inspections/inspectionStages"
import { rankInspectionFindings } from "@carlnotes/pipeline/inspections/rankInspectionFindings"
import { updateInspectionFieldNotes } from "@carlnotes/pipeline/inspections/updateInspectionFieldNotes"
import { writeInspectionFindingTitles } from "@carlnotes/pipeline/inspections/writeInspectionFindingTitles"
import { INSPECTION_SHORT_ATTEMPTS } from "@carlnotes/pipeline/stageTimeouts"
import { reportError } from "@carlnotes/server/monitoring"
import { Context } from "@temporalio/activity"
import type { InspectionActivityInput } from "./runInspectionActivities"

/**
 * Writes the Inspection's field notes once. The last failed attempt is reported, because the workflow goes on to the
 * recording without the field notes.
 */
export async function updateInspectionFieldNotesActivity(input: InspectionActivityInput): Promise<void> {
	// Reuse a committed field-note update on retry.
	try {
		if (input.isDurable && (await readInspectionStep(input.inspectionId, "fieldNotes"))) {
			return
		}
		await withInspectionCalls(input.inspectionId, "fieldNotes", () => updateInspectionFieldNotes(input))
	} catch (error) {
		// Report only the exhausted attempt.
		if (Context.current().info.attempt >= INSPECTION_SHORT_ATTEMPTS) {
			reportError(error, "inspection", { step: "fieldNotes", inspectionId: input.inspectionId })
		}
		throw error
	}
}

/**
 * Titles the Topic's untitled findings, charging the call to the Inspection. The last failed attempt is reported,
 * because the workflow goes on to the recording with the findings untitled, and the next Inspection titles them.
 */
export async function writeInspectionFindingTitlesActivity({
	isDurable,
	inspectionId,
	reservedCents,
}: InspectionActivityInput): Promise<void> {
	// Charge the title call once across retries.
	try {
		if (isDurable && (await readInspectionStep(inspectionId, "findingTitles"))) {
			await refreshReportChapterTitlesAndRanks(inspectionId)
			return
		}
		const { topicId, billedUserId, inspectionKind } = await loadPinnedInspection(inspectionId)
		const { dollars } = await withInspectionCalls(inspectionId, "findingTitles", () =>
			writeInspectionFindingTitles({ topicId, inspectionKind }),
		)
		await chargeInspection({
			inspectionId,
			billedUserId,
			reservedCents,
			dollars,
			stepKey: isDurable ? "findingTitles" : undefined,
		})
		if (isDurable) {
			await refreshReportChapterTitlesAndRanks(inspectionId)
		}
	} catch (error) {
		// Report only the exhausted attempt.
		if (Context.current().info.attempt >= INSPECTION_SHORT_ATTEMPTS) {
			reportError(error, "inspection", { step: "findingTitles", inspectionId })
		}
		throw error
	}
}

/**
 * Ranks the Topic's open and reopened findings by severity, charging the call to the Inspection. The last failed
 * attempt is reported, because the workflow goes on to the recording with the findings in impact order.
 */
export async function rankInspectionFindingsActivity({
	isDurable,
	inspectionId,
	reservedCents,
}: InspectionActivityInput): Promise<void> {
	// Charge the ranking call once across retries.
	try {
		if (isDurable && (await readInspectionStep(inspectionId, "findingRanks"))) {
			await refreshReportChapterTitlesAndRanks(inspectionId)
			return
		}
		const { topicId, billedUserId, inspectionKind } = await loadPinnedInspection(inspectionId)
		const { dollars } = await withInspectionCalls(inspectionId, "findingRanks", () =>
			rankInspectionFindings({ topicId, inspectionKind }),
		)
		await chargeInspection({
			inspectionId,
			billedUserId,
			reservedCents,
			dollars,
			stepKey: isDurable ? "findingRanks" : undefined,
		})
		if (isDurable) {
			await refreshReportChapterTitlesAndRanks(inspectionId)
		}
	} catch (error) {
		// Report only the exhausted attempt.
		if (Context.current().info.attempt >= INSPECTION_SHORT_ATTEMPTS) {
			reportError(error, "inspection", { step: "findingRanks", inspectionId })
		}
		throw error
	}
}
