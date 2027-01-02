// the check every text and image other users see goes through before it is stored. a violation is rejected in Carl's
// words with the draft kept. a skipped check lets the post through. a failed text check lets the text through, and a
// failed image check returns unchecked, so its caller saves a public-bound image as unchecked. a failure is reported
// without the text or the image. an image the moderation cannot read is rejected

import {
	type ModerationCategory,
	OBJECTIONABLE_CONTENT_REJECTION,
	type ObjectionableContentResponse,
} from "@carlnotes/contracts/moderation"
import type { CustomerChat } from "@carlnotes/db/inspectionChat"
import {
	classifyImage,
	classifyUserText,
	type ModeratedTextKind,
	type ModerationClassification,
} from "@carlnotes/models/moderation"
import { reportError } from "@carlnotes/server/monitoring"
import type { Context } from "hono"

// the text under review, what it is, and what names it in a failure report. never the text itself
export type ToObjectionableCategoryOptions = {
	customerChat?: CustomerChat
	text: string
	textKind: ModeratedTextKind
	subjectKind: string
	subjectId: string
}

/**
 * Returns the category a text violates, or null if it may be stored: it is clean, or the classification was skipped
 * or failed, which is reported with the subject's kind and id and never its text.
 */
export async function toObjectionableCategory({
	customerChat,
	text,
	textKind,
	subjectKind,
	subjectId,
}: ToObjectionableCategoryOptions): Promise<ModerationCategory | null> {
	// an empty text has nothing to check
	if (!text.trim()) {
		return null
	}

	// the classification, failing open on anything but a verdict
	const classification = await classifyUserText({ text, textKind, customerChat })
	return toViolationCategory({ classification, subjectKind, subjectId })
}

// the image under review, and what names it in a failure report. never the image itself
export type ToObjectionableImageCategoryOptions = { dataUrl: string; subjectKind: string; subjectId: string }

// what an image's check came to: the category it violates, an image the moderation could not read, a check that could
// not run, or null for an image that may be stored
export type ObjectionableImageCategory = ModerationCategory | "unreadable" | "unchecked" | null

/**
 * Returns the category an image violates, unreadable if the moderation could not read it, unchecked if the check
 * could not run, or null if it may be stored: it is clean, or the check was skipped because no key is set. A check
 * that could not run is reported with the subject's kind and id and never the image.
 */
export async function toObjectionableImageCategory({
	dataUrl,
	subjectKind,
	subjectId,
}: ToObjectionableImageCategoryOptions): Promise<ObjectionableImageCategory> {
	const classification = await classifyImage({ dataUrl })
	if (classification.outcome === "unreadable") {
		return "unreadable"
	}

	// a check that could not run leaves the image unchecked, and reports which subject it was
	if (classification.outcome === "failed") {
		console.error("the image moderation could not run", classification.error)
		reportFailedModeration({ error: classification.error, subjectKind, subjectId })
		return "unchecked"
	}
	return toViolationCategory({ classification, subjectKind, subjectId })
}

// a classification, and what names its subject in a failure report
type ToViolationCategoryOptions = {
	classification: ModerationClassification
	subjectKind: string
	subjectId: string
}

// the category a classification found, or null for a clean verdict, a skip, or a failure, which is logged and reported
function toViolationCategory({
	classification,
	subjectKind,
	subjectId,
}: ToViolationCategoryOptions): ModerationCategory | null {
	// a failure posts unchecked and reports which subject it was
	if (classification.outcome === "failed") {
		console.error("the moderation check failed, so the post goes up unchecked", classification.error)
		reportFailedModeration({ error: classification.error, subjectKind, subjectId })
		return null
	}

	// no proxy or key means no check, and a clean verdict names no category
	if (classification.outcome !== "classified") {
		return null
	}
	return classification.verdict.isViolation ? classification.verdict.category : null
}

// a failed check's error, and what names its subject
type ReportFailedModerationOptions = { error: unknown; subjectKind: string; subjectId: string }

// report a check that failed with its subject's kind and id, never the text or the image
function reportFailedModeration({ error, subjectKind, subjectId }: ReportFailedModerationOptions): void {
	reportError(error, "api-route", { moderationSubjectKind: subjectKind, moderationSubjectId: subjectId })
}

/**
 * Returns the 422 a violating text or image gets, naming its category.
 */
export function toObjectionableContentResponse(context: Context, category: ModerationCategory): Response {
	const body: ObjectionableContentResponse = { rejection: OBJECTIONABLE_CONTENT_REJECTION, category }
	return context.json(body, 422)
}
