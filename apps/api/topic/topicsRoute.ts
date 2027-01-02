// the topic routes: the page, the page read, the poll, the related topics, create, the one Releases Topic, update,
// delete, removing one Source, and the per-topic settings

import { cardsPageQuery } from "@carlnotes/contracts/cardPages"
import { topicPageQuery, topicPageReadQuery } from "@carlnotes/contracts/routeShapes"
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import {
	createReleasesTopicPayload,
	suggestSourcesPayload,
	updateTopicPayload,
} from "@carlnotes/contracts/topicPayloads"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { incrementDaySuggestionCount } from "@carlnotes/db/quotas"
import { cacheJson } from "@carlnotes/db/redis"
import { TOPIC_PAGE_KEY_PREFIX } from "@carlnotes/db/topicFeedCaches"
import { loadOrProvisionUserLiteLLMKey } from "@carlnotes/models/litellm"
import { suggestSources } from "@carlnotes/pipeline/suggest"
import { trackEvent } from "@carlnotes/server/analytics"
import { zValidator } from "@hono/zod-validator"
import { type Context, Hono } from "hono"
import { toAllowedUserId } from "../authorization"
import { type AppEnv, currentUser, toAnalyticsProperties } from "../currentUser"
import { PRIVATE_NO_STORE_CACHE_CONTROL, renderedPageReadCacheHeaders, setPollCacheHeaders } from "../edgeCache"
import { socialReadRateLimiter, toolCallerRateLimiter } from "../rateLimit"
import { removeTopicSource } from "../tool/topicSourceTools"
import { loadViewableTopic } from "./accessibleFindings"
import { createTopic } from "./createTopic"
import { deleteTopic } from "./deleteTopic"
import { loadTopicGateResponse } from "./helpers"
import { skillSaveFailure } from "./packageSkill"
import { loadRelatedTopics } from "./relatedTopics"
import { createReleasesTopic, loadReleasesTopicId } from "./releasesTopic"
import { loadTeamTopicOptions } from "./teamTopicOptions"
import { loadTracedTopicPageWithHeadRows, readTopicPageRead, readVisitorTopicPage } from "./topicPageRead"
import { toCreateTopicResponse, toUpdateTopicResponse } from "./topicSaveResponses"
import { loadTopicScansPage } from "./topicScansPage"
import { updateTopic } from "./updateTopic"

// how long Redis caches a topic page for poll reloads
const TOPIC_PAGE_POLL_TTL_MS = 2000

// an empty extract still belongs to a reader with permission to see the attachment text
function hasAttachmentContext(page: TopicResponse | null | undefined): boolean {
	return page?.attachments?.some(({ context }) => context !== null) ?? false
}

// the topic routes: create, source suggestions, read, update, and delete. a create, an update, and a suggestion each
// count against the tool callers' limit, because a saved url Source and a suggestion each start a paid fetch or search
export const topicsRoute = new Hono<AppEnv>()
	.post("/topics", toolCallerRateLimiter, zValidator("json", updateTopicPayload), async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// create a topic for the current user within the topic limit and the daily topic limit
		const createTopicResult = await createTopic(
			userId,
			context.req.valid("json"),
			toAnalyticsProperties(context),
		).catch(skillSaveFailure)
		return toCreateTopicResponse({ context, userId, createTopicResult })
	})
	.post(
		"/topics/suggest-sources",
		toolCallerRateLimiter,
		zValidator("json", suggestSourcesPayload),
		async (context) => {
			// reject a signed-out visitor
			const userId = currentUser(context)
			if (!userId) {
				return context.json({ error: "unauthorized" }, 401)
			}
			// the suggestion's model call bills to the user's own LiteLLM key, created first if the user has none
			const litellmApiKey = await loadOrProvisionUserLiteLLMKey(userId)

			// suggesting is not scanning, so it draws on its own daily limit instead of the scan quota
			if (!(await incrementDaySuggestionCount(userId))) {
				return context.json({ error: "daily suggestion limit reached" }, 429)
			}
			// propose sources from the topic's own text
			const { name, prompt, attachmentContext, excludeSources, limit } = context.req.valid("json")
			const suggestedSources = await suggestSources({
				userId,
				name,
				prompt,
				attachmentContext,
				excludeSources,
				limit,
				litellmApiKey,
			})
			trackEvent("sources_suggested", userId, {
				...toAnalyticsProperties(context),
				suggestedSourceCount: suggestedSources.length,
			})
			return context.json({ sources: suggestedSources })
		},
	)
	.get("/topics/addable", async (context) => {
		// the topics a signed-in user may bring to a team, in the order the picker shows them
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		return context.json({ topics: await loadTeamTopicOptions(userId, context.req.query("excludeTeam")) })
	})
	.get("/topics/releases", async (context) => {
		// return the id of the Releases Topic to an admin, or null if there is none
		const adminUserId = await toAllowedUserId(context, "admin:console")
		return typeof adminUserId === "string" ? context.json({ topicId: await loadReleasesTopicId() }) : adminUserId
	})
	.post("/topics/releases", toolCallerRateLimiter, zValidator("json", createReleasesTopicPayload), async (context) => {
		// only an admin may make the Releases Topic
		const adminUserId = await toAllowedUserId(context, "admin:console")
		if (typeof adminUserId !== "string") {
			return adminUserId
		}
		const createTopicResult = await createReleasesTopic({
			...context.req.valid("json"),
			userId: adminUserId,
			analyticsProperties: toAnalyticsProperties(context),
		})
		return toCreateTopicResponse({ context, userId: adminUserId, createTopicResult })
	})
	.get("/topics/:id", zValidator("query", topicPageQuery), async (context) => {
		// the topic detail payload's traced loader, gated by visibility. a signed-out visitor may only view a public topic
		const userId = currentUser(context)
		const topicId = context.req.param("id")
		const { poll, related, paged, topicPostsPage = 0 } = context.req.valid("query")
		const isPoll = poll === "1"
		// a signed-in client that reads the related topics in a read of their own gets the page without them. a visitor's
		// page always holds them. every page holds the newest page of scans and one page of the Topic Posts, and a paged
		// read leaves an owner's invite list for a read of its own
		const isRelatedTopicsSeparate = related === "separate" && userId !== null
		const areInvitesDeferred = Boolean(paged)
		const loadUserTopicPage = async (): Promise<TopicResponse | null> =>
			(
				await loadTracedTopicPageWithHeadRows({
					userId,
					topicId,
					isPoll,
					isRelatedTopicsSeparate,
					topicPostsPage,
					areInvitesDeferred,
				})
			)?.topicPage ?? null

		// read the page, then respond with it if it is visible
		let topicPage: TopicResponse | null
		if (isPoll) {
			// read a poll from a short Redis cache per user, topic, and invite list
			const pollKey = topicPollKey({ userId, topicId, areInvitesDeferred })
			// recheck repository grants on each poll and keep decrypted attachment context out of Redis
			topicPage = await cacheJson({
				key: pollKey,
				version: "attachment-context-v2",
				ttlMs: TOPIC_PAGE_POLL_TTL_MS,
				load: loadUserTopicPage,
				isStorable: (page) => !isInspectionTopic(page) && !hasAttachmentContext(page),
			})
		} else if (userId) {
			// load a signed-in user's page from the database
			topicPage = await loadUserTopicPage()
		} else {
			// read a visitor's page from the topic's visitor copy
			topicPage = await readVisitorTopicPage(topicId, { topicPostsPage })
		}
		const response = topicPage ? context.json(topicPage) : await toHiddenTopicResponse(context, topicId)

		// exclude decrypted context from browser storage even on a public Topic
		if (hasAttachmentContext(topicPage) || (isInspectionTopic(topicPage) && topicPage.visibility !== "public")) {
			response.headers.set("Cache-Control", PRIVATE_NO_STORE_CACHE_CONTROL)
		} else if (isPoll) {
			setPollCacheHeaders(context.req.raw, response, topicPage?.visibility === "public")
		}
		return response
	})
	// the topic's page read: the head with the page, or with the gate of an invite topic, served to visitors from the
	// topic's copy
	.get("/topics/:id/page", renderedPageReadCacheHeaders, zValidator("query", topicPageReadQuery), async (context) => {
		// every read holds the newest page of scans and one page of the Topic Posts, and a paged read leaves an owner's
		// invite list for a read of its own
		const { paged, topicPostsPage = 0 } = context.req.valid("query")
		const topicPageRead = await readTopicPageRead({
			userId: currentUser(context),
			topicId: context.req.param("id"),
			topicPostsPage,
			areInvitesDeferred: Boolean(paged),
		})
		// the initial page read and subsequent polls have the same attachment access
		if (topicPageRead?.inspectionRecovery || hasAttachmentContext(topicPageRead?.topic)) {
			context.header("Cache-Control", PRIVATE_NO_STORE_CACHE_CONTROL)
		}
		return topicPageRead ? context.json(topicPageRead) : context.json({ error: "not found" }, 404)
	})
	// one later page of the topic's scan history, gated by the page's own visibility rule
	.get("/topics/:id/scans", socialReadRateLimiter, zValidator("query", cardsPageQuery), async (context) => {
		// the topic the user may open, and its page of scans, or the page's 403 gate or 404
		const userId = currentUser(context)
		const topicId = context.req.param("id")
		const topic = await loadViewableTopic(userId, topicId)
		return topic
			? context.json(await loadTopicScansPage({ userId, topic, page: context.req.valid("query").page }))
			: toHiddenTopicResponse(context, topicId)
	})
	.get("/topics/:id/related-topics", socialReadRateLimiter, async (context) => {
		// the topic's related topics, gated by the page's own visibility rule, for a client that reads them apart from
		// the page
		const userId = currentUser(context)
		const topicId = context.req.param("id")
		const topic = await loadViewableTopic(userId, topicId)
		return topic
			? context.json({ relatedTopics: await loadRelatedTopics(topic, userId) })
			: toHiddenTopicResponse(context, topicId)
	})
	.patch("/topics/:id", toolCallerRateLimiter, zValidator("json", updateTopicPayload), async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// save the edited topic's fields and reconcile the invitee and source lists. owner or admin only.
		const updateTopicResult = await updateTopic(
			userId,
			context.req.param("id"),
			context.req.valid("json"),
			toAnalyticsProperties(context),
		).catch(skillSaveFailure)
		return toUpdateTopicResponse({ context, userId, updateTopicResult })
	})
	.delete("/topics/:id", async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// delete the topic and everything attached to it. owner or admin only.
		const isTopicDeleted = await deleteTopic(userId, context.req.param("id"), toAnalyticsProperties(context))
		return isTopicDeleted ? context.json({ ok: true }) : context.json({ error: "forbidden" }, 403)
	})
	.delete("/topics/:id/sources/:sourceId", async (context) => {
		// remove one Source through the shared topic tool
		const removeTopicSourceResult = await removeTopicSource({
			userId: currentUser(context),
			topicId: context.req.param("id"),
			sourceId: context.req.param("sourceId"),
			origin: "editor",
			analyticsProperties: toAnalyticsProperties(context),
		})

		// map the result to a status
		switch (removeTopicSourceResult.status) {
			case "saved":
				return context.body(null, 204)
			case "missing":
				return context.json({ error: "not found" }, 404)
			case "forbidden":
				return context.json({ error: "forbidden" }, 403)
			// the Sources of this kind of Topic are fixed
			case "fixedSetting":
				return context.json({ error: removeTopicSourceResult.refusalText }, 409)
			// a rule that keeps the Source is a 409 that names the rule
			default:
				return context.json({ error: removeTopicSourceResult.status }, 409)
		}
	})

// respond 403 with the gate of an invite topic, or 404 for a private or missing topic
async function toHiddenTopicResponse(context: Context<AppEnv>, topicId: string): Promise<Response> {
	const topicGateResponse = await loadTopicGateResponse(topicId, currentUser(context))
	if (topicGateResponse?.inspectionRecovery) {
		context.header("Cache-Control", PRIVATE_NO_STORE_CACHE_CONTROL)
	}
	return topicGateResponse ? context.json(topicGateResponse, 403) : context.json({ error: "not found" }, 404)
}

// the poll cache key of a user's read of a topic, apart for a read that leaves the owner's invite list for later
function topicPollKey({
	userId,
	topicId,
	areInvitesDeferred,
}: {
	userId: string | null
	topicId: string
	areInvitesDeferred: boolean
}): string {
	return `${TOPIC_PAGE_KEY_PREFIX}:${userId ?? "visitor"}:${topicId}${areInvitesDeferred ? ":paged" : ""}`
}
