// Per-Finding reads and writes for the Topic Finding popup.

import { teamBookmarksQuery } from "@carlnotes/contracts/findings"
import {
	bookmarkPayload,
	consumedPayload,
	findingFeedbackPayload,
	findingRatingPayload,
} from "@carlnotes/contracts/payloads"
import { makeSkillPayload } from "@carlnotes/contracts/topicPayloads"
import { db } from "@carlnotes/db"
import { findings, resources } from "@carlnotes/db/schema/scans"
import { trackEvent } from "@carlnotes/server/analytics"
import { zValidator } from "@hono/zod-validator"
import { eq } from "drizzle-orm"
import { Hono } from "hono"
import { toAllowedUserId } from "../authorization"
import { loadOrFetchLinkPreview } from "../chat/linkPreviews"
import {
	countFindingDailyView,
	countSenderRateLimitHit,
	countWithinRateLimit,
	isCountedSender,
	toRequestSender,
} from "../counts/viewerCounts"
import { type AppEnv, currentUser, toAnalyticsProperties } from "../currentUser"
import { linkPreviewRateLimiter, toolCallerRateLimiter } from "../rateLimit"
import { isSameOriginRequest } from "../sameOrigin"
import {
	countVisitorFindingView,
	loadFindingRatingNote,
	recordView,
	saveFindingFeedback,
	setBookmarked,
	setConsumed,
	setRating,
} from "./findingFeedback"
import { isTopicFindingVisible } from "./findingPermissions"
import { makeSkill } from "./makeSkill"
import { loadTeamBookmarkPage } from "./teamBookmarks"
import { toCreateTopicResponse } from "./topicSaveResponses"

// the per-finding routes. rating, consume, bookmark, and record a view need a signed-in user, and Make a Skill an
// admin. the link preview card the topic finding popup shows is for anyone who can see the finding
export const findingsRoute = new Hono<AppEnv>()
	.get("/topic-findings/:id/team-bookmarks", zValidator("query", teamBookmarksQuery), async (context) => {
		// Recheck access on every continuation, even when the first five names came from a cached feed.
		const findingId = context.req.param("id")
		if (!(await isTopicFindingVisible(currentUser(context), findingId))) {
			return context.json({ error: "not found" }, 404)
		}
		return context.json(await loadTeamBookmarkPage(findingId, context.req.valid("query").cursor))
	})
	.get("/topic-findings/:id/link-preview", linkPreviewRateLimiter, async (context) => {
		// a visitor sees the card wherever they can see a topic finding
		const userId = currentUser(context)
		if (!(await isTopicFindingVisible(userId, context.req.param("id")))) {
			return context.json({ error: "not found" }, 404)
		}

		// the topic finding's page resolves through the shared link preview cache
		const [findingRow] = await db
			.select({ url: resources.url })
			.from(findings)
			.innerJoin(resources, eq(resources.id, findings.resourceId))
			.where(eq(findings.id, context.req.param("id")))
		// a topic finding whose resource is gone has no page to preview
		if (!findingRow) {
			return context.json({ error: "not found" }, 404)
		}
		return context.json({ linkPreview: await loadOrFetchLinkPreview(findingRow.url) })
	})
	.get("/topic-findings/:id/rating", async (context) => {
		// the user's own rating, never cached, for a signed-in user alone
		const userId = currentUser(context)
		context.header("Cache-Control", "private, no-store")
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}

		// keep a private Finding's existence hidden from readers who cannot see it
		const findingId = context.req.param("id")
		const feedback = await loadFindingRatingNote(userId, findingId)
		if (feedback) {
			return context.json(feedback)
		}

		// no rating: a Finding the user may see is a 403, and any other a 404
		return (await isTopicFindingVisible(userId, findingId))
			? context.json({ error: "forbidden" }, 403)
			: context.json({ error: "not found" }, 404)
	})
	.post("/topic-findings/:id/rating", zValidator("json", findingRatingPayload), async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// rate this topic finding up, down, or clear the rating
		const { rating, note } = context.req.valid("json")
		const isRated = await setRating(userId, context.req.param("id"), rating, toAnalyticsProperties(context), note)
		return isRated ? context.json({ ok: true }) : context.json({ error: "forbidden" }, 403)
	})
	.post("/topic-findings/:id/consume", zValidator("json", consumedPayload), async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// mark this topic finding consumed or unread for the current user
		const { isConsumed: isMarkedConsumed, cause } = context.req.valid("json")
		const isConsumed = await setConsumed(
			userId,
			context.req.param("id"),
			isMarkedConsumed,
			toAnalyticsProperties(context),
			cause,
		)
		return isConsumed ? context.json({ ok: true }) : context.json({ error: "forbidden" }, 403)
	})
	.post("/topic-findings/:id/bookmark", zValidator("json", bookmarkPayload), async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// bookmark or unbookmark this topic finding for the current user
		const { isBookmarked } = context.req.valid("json")
		const isBookmarkSet = await setBookmarked(
			userId,
			context.req.param("id"),
			isBookmarked,
			toAnalyticsProperties(context),
		)
		return isBookmarkSet ? context.json({ ok: true }) : context.json({ error: "forbidden" }, 403)
	})
	.post("/topic-findings/:id/skill", toolCallerRateLimiter, zValidator("json", makeSkillPayload), async (context) => {
		// only an admin may make a Skill
		const adminUserId = await toAllowedUserId(context, "admin:console")
		if (typeof adminUserId !== "string") {
			return adminUserId
		}
		const makeSkillResult = await makeSkill({
			userId: adminUserId,
			findingId: context.req.param("id"),
			scheduledTimeZone: context.req.valid("json").scheduledTimeZone,
			analyticsProperties: toAnalyticsProperties(context),
		})
		if (makeSkillResult.status === "notFound") {
			return context.json({ error: "not found" }, 404)
		}

		// return the draft for the Skill form. no Skill exists until the admin saves the form
		if (makeSkillResult.status === "incomplete") {
			const { skillDraft, missingField } = makeSkillResult
			trackEvent("skill_save_rejected", adminUserId, { status: 422, missingField })
			return context.json({ skillDraft, missingField })
		}
		return toCreateTopicResponse({ context, userId: adminUserId, createTopicResult: makeSkillResult })
	})
	.post("/topic-findings/:id/view", async (context) => {
		// a visitor's open counts a view of a finding a visitor may see, sent by a person from the app's own origin
		// within the count rate limit. it returns 204 in every case, so the response never says whether the finding exists
		const userId = currentUser(context)
		if (!userId) {
			const requestSender = toRequestSender(context)
			if (isSameOriginRequest(context.req.raw) && isCountedSender(requestSender)) {
				await countWithinRateLimit({
					requestSender,
					rateLimitName: "finding-view",
					count: async () => {
						if (await countVisitorFindingView(context.req.param("id"))) {
							await countFindingDailyView(requestSender, context.req.param("id"))
						}
					},
				})
			}
			return context.body(null, 204)
		}
		// opening a resource marks the finding consumed, and counts a view within the count rate limit among the finding's
		// views and the day's views
		const requestSender = toRequestSender(context)
		const isViewCounted = await countSenderRateLimitHit(requestSender, "finding-view")
		const isViewed = await recordView({
			userId,
			findingId: context.req.param("id"),
			analyticsProperties: toAnalyticsProperties(context),
			isViewCounted,
		})
		if (isViewed && isViewCounted) {
			void countFindingDailyView(requestSender, context.req.param("id"))
		}
		return isViewed ? context.json({ ok: true }) : context.json({ error: "forbidden" }, 403)
	})
	.post("/topic-findings/:id/feedback", zValidator("json", findingFeedbackPayload), async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// store the words as written. recording only
		const isFindingFeedbackSaved = await saveFindingFeedback({
			userId,
			findingId: context.req.param("id"),
			feedback: context.req.valid("json").feedback,
			analyticsProperties: toAnalyticsProperties(context),
		})
		return isFindingFeedbackSaved ? context.json({ ok: true }) : context.json({ error: "forbidden" }, 403)
	})
