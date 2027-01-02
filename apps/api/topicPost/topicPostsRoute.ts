// the Topic Post routes: a Topic's posts, a draft's create and saves, the publish, the read of one, and the delete

import { NOTE_HTML_MAX_CHARS } from "@carlnotes/contracts/notes"
import { toTopicPostBodyImageIds } from "@carlnotes/contracts/topicPostBodyImages"
import {
	isTopicPostComplete,
	topicPostSavePayload,
	topicPostsQuery,
	toTopicPostCompleteness,
} from "@carlnotes/contracts/topicPosts"
import { db } from "@carlnotes/db"
import { clearPages } from "@carlnotes/db/clearPages"
import { topics } from "@carlnotes/db/schema/topics"
import { countSocialWriteToday } from "@carlnotes/db/socialLimits"
import { clearSharedTopicFeedCaches } from "@carlnotes/db/topicFeedCaches"
import { namedTopicColumns } from "@carlnotes/db/topicPermissions"
import { clearVisitorPagesOfTopic } from "@carlnotes/db/visitorPageCaches"
import {
	rebuildTopicDashboardsAfterPublication,
	rebuildTopicDashboardsById,
} from "@carlnotes/pipeline/dashboardRebuild"
import { startTopicPostPublishWorkflow } from "@carlnotes/pipeline/temporalClient"
import { setLinkTopicPostImage } from "@carlnotes/pipeline/topicPosts/linkTopicPostImage"
import { trackEvent } from "@carlnotes/server/analytics"
import { HOME_PAGE_CACHE_TAG, toTopicPageCacheTag } from "@carlnotes/server/edgePurge"
import { zValidator } from "@hono/zod-validator"
import { eq } from "drizzle-orm"
import { Hono } from "hono"
import { isAllowed } from "../authorization"
import { toBodyLimit, toSignedOutRejection } from "../bodyLimit"
import { type AppEnv, currentUser } from "../currentUser"
import { clearProfilePage, renderedPageReadCacheHeaders } from "../edgeCache"
import { toObjectionableContentResponse } from "../moderation"
import { noteBodySaveRateLimiter, socialReadRateLimiter, toolCallerRateLimiter } from "../rateLimit"
import { toCardResponse } from "../share/cardResponse"
import { loadTopicPostPreview, toTopicPostPreviewCard } from "../share/preview"
import { toTermsOutdatedResponse } from "../termsAcceptance"
import { clearHomeCaches } from "../topic/homeOrder"
import { countTopicPostPublishToday, toLinkTopicPostModerationTexts, toTopicPostLinkFields } from "./linkTopicPosts"
import { purgeTopicPostBodyImagesAtEdge, toTopicPostBodyImageCacheTags } from "./topicPostBodyImages"
import { loadTopicPostCardsPage } from "./topicPostCards"
import { respondWithTopicPostEditPublish, startTopicPostWorkflowBestEffort } from "./topicPostEditPublish"
import { toObjectionableTopicPostCategory, toTopicPostModerationTexts } from "./topicPostModeration"
import { loadTopicPostPage, readTopicPostPageRead } from "./topicPostPageRead"
import { toLimitReachedResponse } from "./topicPostRejections"
import { toTopicPostResponse } from "./topicPostResponse"
import { toSavedTopicPostBody } from "./topicPostSaveChecks"
import { canReadTopicPost, loadAuthoredTopicPost, loadTopicPostRow, toTopicPostEventProperties } from "./topicPosts"
import { createTopicPostDraft, deleteTopicPost, publishTopicPost, saveTopicPost } from "./topicPostWrites"

// the path of a Topic Post's save, after the /api base, with a body limit of its own
export const TOPIC_POST_PATH = "/topic-posts/:id"

// the save's limit: any UTF-8 encoding of a body at the longest HTML, plus the JSON around it
const topicPostBodyLimit = toBodyLimit(NOTE_HTML_MAX_CHARS * 4 + 1024)

// a visitor's save responds like a missing Topic Post, before its body is read
const topicPostSignedOutRejection = toSignedOutRejection("not found", 404)

/**
 * The Topic Post routes. Every access rejection is a 404, so a draft and a private Topic's post read as missing.
 */
export const topicPostsRoute = new Hono<AppEnv>()
	.get("/topics/:id/topic-posts", socialReadRateLimiter, zValidator("query", topicPostsQuery), async (context) => {
		// one page of the Topic's posts for whoever may open the Topic, with the caller's own drafts first, and the count
		// of every post. a read that names no page takes the first
		const userId = currentUser(context)
		const [topic] = await db
			.select(namedTopicColumns)
			.from(topics)
			.where(eq(topics.id, context.req.param("id")))
		if (!topic || !(await isAllowed(userId, "topic:view", topic))) {
			return context.json({ error: "not found" }, 404)
		}
		// the topic's cards for this reader, and whether they may publish
		const { page = 0 } = context.req.valid("query")
		const [topicPostCards, canPublish] = await Promise.all([
			loadTopicPostCardsPage(userId, topic.id, page),
			isAllowed(userId, "topicPost:publish", topic),
		])
		return context.json({ ...topicPostCards, canPublish })
	})
	.post("/topics/:id/topic-posts", toolCallerRateLimiter, async (context) => {
		// only an editor of the Topic starts a draft on it
		const userId = currentUser(context)
		const [topic] = await db
			.select(namedTopicColumns)
			.from(topics)
			.where(eq(topics.id, context.req.param("id")))
		if (!userId || !topic || !(await isAllowed(userId, "topicPost:publish", topic))) {
			return context.json({ error: "not found" }, 404)
		}

		// a user who has not accepted the current Terms is asked to first, and the draft counts against the day
		const termsOutdatedResponse = toTermsOutdatedResponse(context)
		if (termsOutdatedResponse) {
			return termsOutdatedResponse
		}
		if (!(await countSocialWriteToday(userId, "topicPost"))) {
			return toLimitReachedResponse(context)
		}

		// the new draft as its author reads it
		const topicPostId = await createTopicPostDraft(topic.id, userId)
		const topicPostRow = await loadTopicPostRow(topicPostId)
		if (!topicPostRow) {
			return context.json({ error: "not found" }, 404)
		}
		return context.json(await toTopicPostResponse(userId, topicPostRow))
	})
	.get(TOPIC_POST_PATH, socialReadRateLimiter, async (context) => {
		// a draft for its author alone, and a published post for whoever may open its Topic
		const topicPost = await loadTopicPostPage({ userId: currentUser(context), topicPostId: context.req.param("id") })
		return topicPost ? context.json(topicPost) : context.json({ error: "not found" }, 404)
	})
	// the Topic Post's page read: the head of a published post with the post if the reader may read it
	.get(`${TOPIC_POST_PATH}/page`, renderedPageReadCacheHeaders, async (context) => {
		const topicPostPageRead = await readTopicPostPageRead({
			userId: currentUser(context),
			topicPostId: context.req.param("id"),
		})
		// the read carries its topic's edge tag too, so a topic made private or deleted purges its posts' page reads
		if (topicPostPageRead?.topicPost) {
			context.set("pageCacheTags", [toTopicPageCacheTag(topicPostPageRead.topicPost.topicId)])
		}
		return topicPostPageRead ? context.json(topicPostPageRead) : context.json({ error: "not found" }, 404)
	})
	// the link-preview card that a social platform fetches for a published Topic Post of any topic
	.get(`${TOPIC_POST_PATH}/preview.png`, async (context) => {
		// respond 404 unless the Topic Post has published, and draw the card on its first request
		const topicPostId = context.req.param("id")
		const topicPostCardResponse = await toCardResponse({
			context,
			cardKey: `topic-post:${topicPostId}`,
			loadPreview: async () => (await loadTopicPostPreview(topicPostId))?.topicPostPreview ?? null,
			toPreviewCard: toTopicPostPreviewCard,
		})
		return topicPostCardResponse?.response ?? context.json({ error: "not found" }, 404)
	})
	.put(
		TOPIC_POST_PATH,
		noteBodySaveRateLimiter,
		topicPostSignedOutRejection,
		topicPostBodyLimit,
		zValidator("json", topicPostSavePayload),
		async (context) => {
			// a save is its author's, while the author may still edit the Topic
			const userId = currentUser(context)
			const topicPostRow = await loadAuthoredTopicPost(userId, context.req.param("id"))
			if (!userId || !topicPostRow) {
				return context.json({ error: "not found" }, 404)
			}
			// a write waits on the current Terms
			const termsOutdatedResponse = toTermsOutdatedResponse(context)
			if (termsOutdatedResponse) {
				return termsOutdatedResponse
			}

			// the kind and the link the save writes. a link the url guard refuses is never stored
			const { topicPost } = topicPostRow
			const topicPostSave = context.req.valid("json")
			const { title, html, version } = topicPostSave
			const topicPostLinkFieldsResult = toTopicPostLinkFields(topicPost, topicPostSave)
			if (topicPostLinkFieldsResult.status === "rejected") {
				return context.json({ error: topicPostLinkFieldsResult.error }, 422)
			}
			const { linkFields } = topicPostLinkFieldsResult

			// the body is cleaned and counted, and names no more images than the author's plan allows
			const savedTopicPostBody = await toSavedTopicPostBody({ userId, topicPost, linkFields, html })
			if (!savedTopicPostBody) {
				return context.json({ error: "image-limit-reached" }, 422)
			}
			const { html: sanitizedHtml, wordCount } = savedTopicPostBody

			// a save at an older version is a conflict before anything is classified
			if (version !== topicPost.version) {
				return context.json({ error: "conflict", version: topicPost.version }, 409)
			}

			// write a draft, or a published Topic Post's unpublished edit, at the version the editor opened at, settling the
			// body's images. a newer version is a conflict
			const saveOutcome = await saveTopicPost({
				topicPost,
				linkFields,
				title,
				html: sanitizedHtml,
				wordCount,
				version,
			})
			if (saveOutcome.status === "conflict") {
				return context.json({ error: "conflict", version: saveOutcome.version }, 409)
			}
			if (topicPost.kind !== "link" && linkFields.kind === "link") {
				trackEvent("link_topic_post_created", userId, { entryPoint: "api" })
			}
			// a dropped image leaves the edge
			if (saveOutcome.droppedImageIds.length > 0) {
				await purgeTopicPostBodyImagesAtEdge(topicPostRow)
			}
			return context.json({ version: saveOutcome.version })
		},
	)
	.post(`${TOPIC_POST_PATH}/publish`, toolCallerRateLimiter, async (context) => {
		// publishing is the author's, on a draft or on a published Topic Post's unpublished edit
		const userId = currentUser(context)
		const topicPostRow = await loadAuthoredTopicPost(userId, context.req.param("id"))
		if (!userId || !topicPostRow) {
			return context.json({ error: "not found" }, 404)
		}
		// a write waits on the current Terms
		const termsOutdatedResponse = toTermsOutdatedResponse(context)
		if (termsOutdatedResponse) {
			return termsOutdatedResponse
		}

		// a published Topic Post publishes its unpublished edit
		const { topicPost } = topicPostRow
		if (topicPost.publishedAt) {
			return respondWithTopicPostEditPublish(context, { userId, topicPostRow })
		}

		// a draft short of a title, or of its words or its link, stays a draft
		if (!isTopicPostComplete(toTopicPostCompleteness(topicPost))) {
			return context.json({ error: "incomplete" }, 400)
		}

		// the publish counts against the day before a link Topic Post's article page is screened and its text is classified
		if (!(await countTopicPostPublishToday(context, userId, topicPost))) {
			return toLimitReachedResponse(context)
		}

		// a link Topic Post's unsafe or unchecked page keeps the draft, as does a spent budget, and its card's texts are
		// classified with the Topic Post's own
		const linkTopicPostModerationTexts = await toLinkTopicPostModerationTexts(context, userId, topicPost)
		if (linkTopicPostModerationTexts instanceof Response) {
			return linkTopicPostModerationTexts
		}

		// a flagged text keeps the draft
		const objectionableCategory = await toObjectionableTopicPostCategory(
			[topicPost.title, ...toTopicPostModerationTexts(topicPost.html), ...linkTopicPostModerationTexts],
			topicPost.id,
		)
		if (objectionableCategory) {
			return toObjectionableContentResponse(context, objectionableCategory)
		}

		// publish the version that was classified, at once, with no approval step, and report the publish by its ids
		const isPublished = await publishTopicPost(topicPost.id, topicPost.version)
		if (isPublished) {
			// report the publish, then a link Topic Post takes its page's image in the background before the workflow writes
			// a summary or draws an image
			trackEvent("social_topic_post_publish", userId, {
				...toTopicPostEventProperties(context, userId, topicPostRow),
				isLinkTopicPost: topicPost.kind === "link",
			})
			startTopicPostWorkflowBestEffort(async () => {
				await setLinkTopicPostImage(topicPost)
				await startTopicPostPublishWorkflow(topicPost.id)
			}, topicPost.id)

			// a public topic's new Topic Post joins the home's cards and its author's profile page
			if (topicPostRow.topic.visibility === "public") {
				await clearHomeCaches()
				await clearProfilePage(userId)
			}
			// clear the topic page's caches and rebuild the topic's Dashboards, whose snapshots stay until the rebuild writes
			await clearVisitorPagesOfTopic(topicPost.topicId)
			await rebuildTopicDashboardsAfterPublication(topicPost.topicId)
		}
		// return the post as it now reads
		const publishedRow = await loadTopicPostRow(topicPost.id)
		if (!publishedRow) {
			return context.json({ error: "not found" }, 404)
		}

		// a draft saved again since the classification is a conflict
		if (!isPublished && !publishedRow.topicPost.publishedAt) {
			return context.json({ error: "conflict", version: publishedRow.topicPost.version }, 409)
		}
		return context.json(await toTopicPostResponse(userId, publishedRow))
	})
	.delete(TOPIC_POST_PATH, toolCallerRateLimiter, async (context) => {
		// deleting is the author's, the Topic's owner's, and an admin's. a draft is its author's alone
		const userId = currentUser(context)
		const topicPostRow = await loadTopicPostRow(context.req.param("id"))
		if (!userId || !topicPostRow || !(await canReadTopicPost(userId, topicPostRow))) {
			return context.json({ error: "not found" }, 404)
		}
		// its author, its topic's owner, and an admin may delete it
		const { topicPost, topic } = topicPostRow
		const isAuthorOrOwner = topicPost.authorUserId === userId || topic.ownerId === userId
		if (!isAuthorOrOwner && !(await isAllowed(userId, "admin:console"))) {
			return context.json({ error: "not found" }, 404)
		}

		// the delete takes the post's thread and discussions with it, and its body images leave the edge
		await deleteTopicPost(topicPost.id)
		const bodyImageCacheTags =
			toTopicPostBodyImageIds(topicPost.html, topicPost.id).length > 0
				? toTopicPostBodyImageCacheTags(topicPostRow)
				: []

		// a published Topic Post left its own page, the home's cards, its author's profile page, and the topic's own page.
		// its own page's copy is cleared by id, because the topic's clear reads only the posts left. one edge purge
		// covers every page and image the delete removed
		if (topicPost.publishedAt) {
			await clearSharedTopicFeedCaches()
			await clearVisitorPagesOfTopic(topicPost.topicId)
			await clearPages({
				topicPostIds: [topicPost.id],
				profileUserIds: [topicPost.authorUserId],
				extraCacheTags: [...bodyImageCacheTags, HOME_PAGE_CACHE_TAG],
			})
		} else {
			await clearPages({ extraCacheTags: bodyImageCacheTags })
		}

		// the topic's Dashboards are built again
		if (topicPost.publishedAt) {
			await rebuildTopicDashboardsById(topicPost.topicId)
		}

		// report the delete
		trackEvent("social_topic_post_delete", userId, toTopicPostEventProperties(context, userId, topicPostRow))
		return context.json({ ok: true as const })
	})
