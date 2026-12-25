// a link Topic Post's save, publish, and card: the kind and the link a save writes, checked by the url guard, the page
// screen a publish runs, and its stored link card

import { toCanonicalUrl } from "@carlnotes/contracts/canonicalUrl"
import { type ChatLinkPreview, toUrlOnlyLinkPreview } from "@carlnotes/contracts/chat"
import type { TopicPostKind } from "@carlnotes/contracts/enums"
import { PENDING_WAIT_HEADER, toPendingWait } from "@carlnotes/contracts/pendingWork"
import {
	type LinkTopicPostRejection,
	type TopicPostSavePayload,
	toLinkTopicPostUrl,
} from "@carlnotes/contracts/topicPosts"
import { countSocialWriteToday } from "@carlnotes/db/socialLimits"
import { screenLinkTopicPostPage } from "@carlnotes/pipeline/topicPosts/linkTopicPostScreen"
import { toFetchableUrl } from "@carlnotes/server/publicFetch"
import type { Context } from "hono"
import { loadOrFetchLinkPreview, loadStoredLinkPreview } from "../chat/linkPreviews"
import type { AppEnv } from "../currentUser"
import { toPendingResponse } from "../pendingResponse"
import { isLinkTopicPostScreenStored, waitForLinkTopicPostScreen } from "./linkTopicPostScreenWait"
import { toSpentBudgetResponse } from "./topicPostRejections"
import type { TopicPostRow } from "./topicPosts"

// the kind and the link a save writes
export type TopicPostLinkFields = { kind: TopicPostKind; linkUrl: string | null }

// what a save's kind and link come to: the fields to write, or why the save is rejected. a link the url guard refuses
// is unusable, and a published Topic Post never changes its kind
export type TopicPostLinkFieldsResult =
	| { status: "ready"; linkFields: TopicPostLinkFields }
	| { status: "rejected"; error: LinkTopicPostRejection | "invalid" }

/**
 * Returns the kind and the canonical link a save writes. A save that names no kind keeps the stored ones. A link that
 * is malformed, not http or https, or names an internal address is rejected before anything fetches it.
 */
export function toTopicPostLinkFields(
	topicPost: Pick<TopicPostRow["topicPost"], "kind" | "linkUrl" | "publishedAt">,
	{ kind, linkUrl }: Pick<TopicPostSavePayload, "kind" | "linkUrl">,
): TopicPostLinkFieldsResult {
	// a save with no kind keeps the stored kind and link
	if (kind === undefined) {
		return { status: "ready", linkFields: { kind: topicPost.kind, linkUrl: topicPost.linkUrl } }
	}

	// a published Topic Post keeps its kind, and a written Topic Post names no link
	if (topicPost.publishedAt && kind !== topicPost.kind) {
		return { status: "rejected", error: "invalid" }
	}
	if (kind === "written" || !linkUrl) {
		return { status: "ready", linkFields: { kind: "written", linkUrl: null } }
	}

	// a link the url guard refuses is never stored, and a kept one is stored in its canonical form
	try {
		const fetchableUrl = toFetchableUrl(linkUrl)
		return { status: "ready", linkFields: { kind: "link", linkUrl: toCanonicalUrl(fetchableUrl.toString()) } }
	} catch {
		return { status: "rejected", error: "unusable-link" }
	}
}

/**
 * Loads a link Topic Post's stored link card with no fetch, or its url alone if its preview failed. The card shows its
 * page's image only while that image is the Topic Post's own image. A written Topic Post has none.
 */
export async function loadLinkTopicPostPreview(
	topicPost: Pick<TopicPostRow["topicPost"], "kind" | "linkUrl" | "imageOrigin">,
): Promise<ChatLinkPreview | undefined> {
	// a written Topic Post has no card
	const linkUrl = toLinkTopicPostUrl(topicPost)
	if (!linkUrl) {
		return undefined
	}

	// a page image that the Topic Post's own image moderation did not pass is never shown
	const linkPreview = (await loadStoredLinkPreview(linkUrl)) ?? toUrlOnlyLinkPreview(linkUrl)
	return topicPost.imageOrigin === "linkPreview" ? linkPreview : { ...linkPreview, imagePath: null }
}

/**
 * Counts a publish against the author's day and returns whether it is within the day's limit. The polls of one publish
 * count once.
 */
export async function countTopicPostPublishToday(
	context: Context<AppEnv>,
	userId: string,
	topicPost: Pick<TopicPostRow["topicPost"], "id" | "kind" | "linkUrl" | "topicId">,
): Promise<boolean> {
	// a stored page screen belongs to a publish that already counted
	const linkUrl = toLinkTopicPostUrl(topicPost)
	const isPolled = toPendingWait(context.req.header(PENDING_WAIT_HEADER)) !== undefined
	const { id: topicPostId, topicId } = topicPost
	if (linkUrl && isPolled && (await isLinkTopicPostScreenStored({ userId, topicId, topicPostId, linkUrl }))) {
		return true
	}
	return countSocialWriteToday(userId, "topicPost")
}

/**
 * Screens a link Topic Post's page and returns the texts its publish classifies beside the title and the note: its
 * card's title and description. Returns the refusal for an unsafe page, an unchecked one, and a spent budget, and a 202
 * to a client that polls while the screen runs. A written Topic Post has no texts.
 */
export async function toLinkTopicPostModerationTexts(
	context: Context<AppEnv>,
	userId: string,
	topicPost: Pick<TopicPostRow["topicPost"], "id" | "kind" | "linkUrl" | "topicId">,
): Promise<string[] | Response> {
	// a written Topic Post has no page
	const linkUrl = toLinkTopicPostUrl(topicPost)
	if (!linkUrl) {
		return []
	}

	// screen the page. a page that could not be read publishes on its card, and a client that polls sends the publish
	// again while the screen runs
	const screenOptions = { userId, topicId: topicPost.topicId, linkUrl }
	const pendingWait = toPendingWait(context.req.header(PENDING_WAIT_HEADER))
	const screenLinkTopicPostPageResult = pendingWait
		? await waitForLinkTopicPostScreen({ ...screenOptions, topicPostId: topicPost.id }, pendingWait)
		: await screenLinkTopicPostPage(screenOptions)

	// return a 202 if the screen is still running
	if (screenLinkTopicPostPageResult === "pending") {
		return toPendingResponse(context)
	}

	// refuse an unsafe page and one whose judgment failed, and stop the publish on a spent budget
	if (screenLinkTopicPostPageResult === "unsafe" || screenLinkTopicPostPageResult === "unchecked") {
		const linkTopicPostRejection: LinkTopicPostRejection =
			screenLinkTopicPostPageResult === "unsafe" ? "unsafe-page" : "unchecked-page"
		return context.json({ error: linkTopicPostRejection }, 422)
	}
	if (screenLinkTopicPostPageResult === "budgetSpent") {
		return toSpentBudgetResponse(context)
	}

	// classify the card's title and description whether or not the page was read
	const linkPreview = await loadOrFetchLinkPreview(linkUrl)
	return [linkPreview?.title, linkPreview?.description].filter((previewText): previewText is string =>
		Boolean(previewText),
	)
}
