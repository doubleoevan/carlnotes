import { withInspectionCalls } from "@carlnotes/models/inspectionModelCalls"
// the activities that record an inspection podcast episode: the plan, the outline, each chapter, the saved script, and
// the publish. a script failure that another attempt cannot fix is marked non-retryable. the chapters, the encode, the
// image, and the failure are a Scan's recording's own activities
import type { InspectionPodcastEpisodeOutline } from "@carlnotes/pipeline/inspections/inspectionPodcastEpisodeScript"
import * as writeInspectionPodcastEpisodeScript from "@carlnotes/pipeline/inspections/writeInspectionPodcastEpisodeScript"
import { withNonRetryableScriptFailures } from "../nonRetryableScriptFailures"

export { planInspectionPodcastEpisode } from "@carlnotes/pipeline/inspections/planInspectionPodcastEpisode"
export { publishInspectionPodcastEpisode } from "@carlnotes/pipeline/inspections/publishInspectionPodcastEpisode"
export const narrateStoredInspection = writeInspectionPodcastEpisodeScript.narrateStoredInspection

/**
 * Writes the outline and saves its title and description. Fails for good on a rejected script or a spent budget.
 */
export async function outlineInspectionPodcastEpisode(
	scriptCallOptions: writeInspectionPodcastEpisodeScript.InspectionScriptCallOptions,
): Promise<InspectionPodcastEpisodeOutline> {
	return withNonRetryableScriptFailures(() =>
		withInspectionCalls(scriptCallOptions.inspectionId, "outline", () =>
			writeInspectionPodcastEpisodeScript.outlineInspectionPodcastEpisode(scriptCallOptions),
		),
	)
}

/**
 * Writes one chapter's turns. Fails for good on a rejected script, which a last draft that leaves a part of the chapter
 * with no turn is, or on a spent budget.
 */
export async function writeInspectionPodcastEpisodeChapter(
	writeInspectionChapterOptions: writeInspectionPodcastEpisodeScript.WriteInspectionChapterOptions,
): Promise<writeInspectionPodcastEpisodeScript.WrittenInspectionChapter> {
	return withNonRetryableScriptFailures(() =>
		withInspectionCalls(writeInspectionChapterOptions.inspectionId, "chapter", () =>
			writeInspectionPodcastEpisodeScript.writeInspectionPodcastEpisodeChapter(writeInspectionChapterOptions),
		),
	)
}

/**
 * Builds and saves the whole script, and returns its chapters' titles and each narrated finding's highlight. Fails for
 * good if the chapters are not the planned ones in order.
 */
export function saveInspectionPodcastEpisodeScript(
	saveInspectionScriptOptions: writeInspectionPodcastEpisodeScript.SaveInspectionScriptOptions,
): Promise<writeInspectionPodcastEpisodeScript.SavedInspectionScript> {
	return withNonRetryableScriptFailures(() =>
		writeInspectionPodcastEpisodeScript.saveInspectionPodcastEpisodeScript(saveInspectionScriptOptions),
	)
}
