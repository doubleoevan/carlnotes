// the image check that fails closed, for an image that other users see in public
import type { ModerationCategory } from "@carlnotes/contracts/moderation"
import { classifyImage } from "@carlnotes/models/moderation"
import { toDataUrl } from "@carlnotes/server/dataUrl"
import { reportError } from "@carlnotes/server/monitoring"

// what a check that fails closed finds in an image's frames: nothing, a violation, an image it cannot read, or no
// verdict at all
export type StrictImageModeration =
	| { outcome: "clean" }
	| { outcome: "objectionable"; category: ModerationCategory }
	| { outcome: "unreadable" }
	| { outcome: "unavailable" }

// the frames under review as jpegs, and what names them in a failure report
export type ToStrictImageModerationOptions = { frameJpegs: Uint8Array[]; subjectKind: string; subjectId: string }

/**
 * Checks every frame of an image that other users see in public. A skipped or failed check of a frame returns
 * unavailable, never clean. A failure is reported with the subject's kind and id, without the image.
 */
export async function toStrictImageModeration({
	frameJpegs,
	subjectKind,
	subjectId,
}: ToStrictImageModerationOptions): Promise<StrictImageModeration> {
	// check all frames at once
	const frameClassifications = await Promise.all(
		frameJpegs.map((frameJpeg) => classifyImage({ dataUrl: toDataUrl("image/jpeg", frameJpeg) })),
	)

	// return a violation of any frame first, then a frame that the check could not read
	for (const frameClassification of frameClassifications) {
		if (frameClassification.outcome === "classified" && frameClassification.verdict.isViolation) {
			return { outcome: "objectionable", category: frameClassification.verdict.category }
		}
	}
	if (frameClassifications.some((frameClassification) => frameClassification.outcome === "unreadable")) {
		return { outcome: "unreadable" }
	}

	// report a failed check. a frame without a verdict makes the whole image unavailable
	const failedClassification = frameClassifications.find(
		(frameClassification) => frameClassification.outcome === "failed",
	)
	if (failedClassification?.outcome === "failed") {
		reportError(failedClassification.error, "topic-image", {
			moderationSubjectKind: subjectKind,
			moderationSubjectId: subjectId,
		})
	}
	const isEveryFrameClassified =
		frameClassifications.length > 0 &&
		frameClassifications.every((frameClassification) => frameClassification.outcome === "classified")
	return isEveryFrameClassified ? { outcome: "clean" } : { outcome: "unavailable" }
}
