// the read preview's activity. a large selection's preview runs on the `inspections` queue in a slot beside the finding
// passes, and any other preview on the `inspection-previews` queue

import type { InspectionReadPreviewInput } from "@carlnotes/contracts/inspectionWork"
import { type InspectionQuotes, previewInspectionReadHere } from "@carlnotes/pipeline/inspections/inspectionReadPreview"
import { runWithHeartbeat } from "../activityHeartbeat"

/**
 * Estimates the Topic's next read on this worker. Returns the read's quotes or null if the Topic cannot be inspected.
 */
export function previewInspectionReadActivity(
	previewInput: InspectionReadPreviewInput,
): Promise<InspectionQuotes | null> {
	return runWithHeartbeat((signal) => previewInspectionReadHere(previewInput, signal))
}
