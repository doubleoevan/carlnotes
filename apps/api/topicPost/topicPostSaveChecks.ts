// the checks on a Topic Post's body at a save, and on a published Topic Post's edit at its publish
import { toHtmlText } from "@carlnotes/contracts/text"
import { toTopicPostBodyImageIds } from "@carlnotes/contracts/topicPostBodyImages"
import { isTopicPostComplete, toTopicPostCompleteness, toWordCount } from "@carlnotes/contracts/topicPosts"
import { loadTopicPostBodyImageLimits } from "@carlnotes/db/quotas"
import type { Context } from "hono"
import type { AppEnv } from "../currentUser"
import { toObjectionableContentResponse } from "../moderation"
import { sanitizeTopicPostHtml, sanitizeTopicPostNoteHtml } from "../noteHtml"
import { countTopicPostPublishToday, type TopicPostLinkFields, toLinkTopicPostModerationTexts } from "./linkTopicPosts"
import { loadHtmlWithoutRemovedBodyImages } from "./topicPostBodyImages"
import { toObjectionableTopicPostCategory, toTopicPostModerationTexts } from "./topicPostModeration"
import { toLimitReachedResponse } from "./topicPostRejections"
import type { TopicPostRow } from "./topicPosts"

// what a save's body is cleaned for: its author, the Topic Post as it was read, the kind and link it writes, and the
// html
type ToSavedTopicPostBodyOptions = {
	userId: string
	topicPost: TopicPostRow["topicPost"]
	linkFields: TopicPostLinkFields
	html: string
}

// a save's body once cleaned, with its text and its word count
type SavedTopicPostBody = { html: string; text: string; wordCount: number }

/**
 * Returns a save's body cleaned, with its text and word count, or null for a body with more images than the author's
 * plan allows. A written body keeps out the images an admin removed, and a link Topic Post's body is its plain-text
 * note.
 */
export async function toSavedTopicPostBody({
	userId,
	topicPost,
	linkFields,
	html,
}: ToSavedTopicPostBodyOptions): Promise<SavedTopicPostBody | null> {
	// clean the body for its kind
	const sanitizedHtml =
		linkFields.kind === "link"
			? sanitizeTopicPostNoteHtml(html)
			: await loadHtmlWithoutRemovedBodyImages(sanitizeTopicPostHtml(html, topicPost.id), topicPost.id)

	// a body names no more images than the author's plan allows. the plan is read only for a body with an image
	const imageCount = toTopicPostBodyImageIds(sanitizedHtml, topicPost.id).length
	if (imageCount > 0 && imageCount > (await loadTopicPostBodyImageLimits(userId)).imageLimit) {
		return null
	}

	// the words are counted over the body's text
	const bodyText = toHtmlText(sanitizedHtml)
	return { html: sanitizedHtml, text: bodyText, wordCount: toWordCount(bodyText) }
}

// what an edit of a published Topic Post is checked against: the Topic Post, and the new kind, link, title, html, and
// count
type ToPublishedEditRejectionOptions = {
	userId: string
	topicPost: TopicPostRow["topicPost"]
	linkFields: TopicPostLinkFields
	title: string
	html: string
	wordCount: number
}

/**
 * Returns the rejection of an edit of a published Topic Post, or null for an edit that may be published: short of its
 * title, its words, or its link, a changed link past the day's limit or to a page its screen refused, or flagged.
 */
export async function toPublishedEditRejection(
	context: Context<AppEnv>,
	{ userId, topicPost, linkFields, title, html, wordCount }: ToPublishedEditRejectionOptions,
): Promise<Response | null> {
	if (!isTopicPostComplete(toTopicPostCompleteness({ ...linkFields, title, wordCount, html }))) {
		return context.json({ error: "incomplete" }, 400)
	}

	// a changed link counts against the day like a publish, before its page is screened. the old link stays if the
	// screen refuses the new page, and a note edit screens nothing
	const isLinkChanged = linkFields.linkUrl !== topicPost.linkUrl
	const linkTopicPost = { ...linkFields, id: topicPost.id, topicId: topicPost.topicId }
	if (isLinkChanged && !(await countTopicPostPublishToday(context, userId, linkTopicPost))) {
		return toLimitReachedResponse(context)
	}

	// the new page's screen, which returns its card's texts or the response that refuses it
	const linkTopicPostModerationTexts = isLinkChanged
		? await toLinkTopicPostModerationTexts(context, userId, linkTopicPost)
		: []
	if (linkTopicPostModerationTexts instanceof Response) {
		return linkTopicPostModerationTexts
	}

	// a changed title and the new paragraphs and alt texts pass the moderation before the edit is published. an edit of
	// the formatting alone changes none of them
	const previousTexts = new Set(toTopicPostModerationTexts(topicPost.html))
	const changedTexts = [
		...(title === topicPost.title ? [] : [title]),
		...toTopicPostModerationTexts(html).filter((text) => !previousTexts.has(text)),
		...linkTopicPostModerationTexts,
	]
	const objectionableCategory = await toObjectionableTopicPostCategory(changedTexts, topicPost.id)
	return objectionableCategory ? toObjectionableContentResponse(context, objectionableCategory) : null
}
