// the link Topic Post route: the link card of a Topic Post's saved link for its author's editor

import { toUrlOnlyLinkPreview } from "@carlnotes/contracts/chat"
import { toLinkTopicPostUrl } from "@carlnotes/contracts/topicPosts"
import { Hono } from "hono"
import { loadOrFetchLinkPreview } from "../chat/linkPreviews"
import { type AppEnv, currentUser } from "../currentUser"
import { linkPreviewRateLimiter } from "../rateLimit"
import { loadAuthoredTopicPost } from "./topicPosts"

export const linkTopicPostsRoute = new Hono<AppEnv>()
	// the link card the editor shows, read from the saved link and fetched once if none is stored
	.get("/topic-posts/:id/link-preview", linkPreviewRateLimiter, async (context) => {
		// only the author reads the card, and only for a Topic Post with a saved link. an unpublished edit's link wins
		const topicPostRow = await loadAuthoredTopicPost(currentUser(context), context.req.param("id"))
		const topicPost = topicPostRow?.topicPost
		const savedLinkUrl = topicPost?.pendingEdit ? topicPost.pendingEdit.linkUrl : topicPost?.linkUrl
		const linkUrl = topicPost ? toLinkTopicPostUrl({ kind: topicPost.kind, linkUrl: savedLinkUrl }) : null
		if (!linkUrl) {
			return context.json({ error: "not found" }, 404)
		}

		// return the card uncached, or the url alone for a preview that failed
		context.header("Cache-Control", "private, no-store")
		const linkPreview = (await loadOrFetchLinkPreview(linkUrl)) ?? toUrlOnlyLinkPreview(linkUrl)
		return context.json({ linkPreview })
	})
