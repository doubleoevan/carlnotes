// additive personal sources routes use session authority and never accept send-only credentials

import { addPersonalSourcesAiAgentPayload } from "@carlnotes/contracts/personalSourcesAccounts"
import {
	personalSourcesNumberedPageQuery,
	personalSourcesPageQuery,
} from "@carlnotes/contracts/personalSourcesPayloads"
import { loadFindingPersonalAnnotation } from "@carlnotes/db/findingPersonalAnnotations"
import { loadPersonalSourcesEntries } from "@carlnotes/db/personalSourceEntries"
import { loadSenderPersonalSourcesContext, loadTopicPersonalSources } from "@carlnotes/db/personalSources"
import { loadPersonalSourcesAiAgentRecommendations } from "@carlnotes/db/personalSourcesAiAgentRecommendations"
import { addPersonalSourcesAiAgent } from "@carlnotes/db/personalSourcesAiAgentSetup"
import { deletePersonalSource, deletePersonalSourceEntry } from "@carlnotes/db/personalSourcesLifecycle"
import { notifyPersonalSourcesChanged } from "@carlnotes/pipeline/personalSources/work"
import { trackEvent } from "@carlnotes/server/analytics"
import { zValidator } from "@hono/zod-validator"
import { Hono } from "hono"
import { type AppEnv, currentUser, toAnalyticsProperties } from "../currentUser"

// no authenticated private response may be retained by a browser or intermediary cache
export const personalSourcesRoute = new Hono<AppEnv>()
	.use("/topics/:id/personal-sources/*", async (context, next) => {
		// prevent caching of private responses
		context.header("Cache-Control", "no-store")
		await next()
	})
	.get("/topics/:id/personal-sources/findings/:findingId/annotation", async (context) => {
		// require a signed-in reader
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// load the requested annotation
		const annotation = await loadFindingPersonalAnnotation({
			userId,
			topicId: context.req.param("id"),
			findingId: context.req.param("findingId"),
		})
		return context.json(annotation)
	})
	.get("/topics/:id/personal-sources", async (context) => {
		// protect the source list from caching and anonymous access
		context.header("Cache-Control", "no-store")
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// return the available personal sources
		const personalSources = await loadTopicPersonalSources({ userId, topicId: context.req.param("id") })
		return personalSources ? context.json(personalSources) : context.json({ error: "not found" }, 404)
	})
	.get("/topics/:id/personal-sources/context", async (context) => {
		// require a signed-in sender
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// load the sender summary
		const summary = await loadSenderPersonalSourcesContext({ userId, topicId: context.req.param("id") })
		return summary ? context.json(summary) : context.json({ error: "not found" }, 404)
	})
	.get("/topics/:id/personal-sources/ai-agents/recommendations", async (context) => {
		// identify the requesting user
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// return ids of connected AI agents that match the topic
		const aiAgentIds = await loadPersonalSourcesAiAgentRecommendations({ userId, topicId: context.req.param("id") })
		return aiAgentIds ? context.json({ aiAgentIds }) : context.json({ error: "not found" }, 404)
	})
	.post(
		"/topics/:id/personal-sources/ai-agents",
		zValidator("json", addPersonalSourcesAiAgentPayload),
		async (context) => {
			const userId = currentUser(context)
			if (!userId) {
				return context.json({ error: "unauthorized" }, 401)
			}
			const outcome = await addPersonalSourcesAiAgent({
				userId,
				topicId: context.req.param("id"),
				clientId: context.req.valid("json").clientId,
			})
			if (outcome === "added") {
				trackEvent("source_added", userId, {
					...toAnalyticsProperties(context),
					topicId: context.req.param("id"),
					sourceType: "ai_agent",
				})
			}
			// each outcome returns its own http status
			if (outcome === "added" || outcome === "alreadyAdded") {
				return context.json({ ok: true as const })
			}
			if (outcome === "not_found") {
				return context.json({ error: "not found" }, 404)
			}
			return context.json({ error: outcome }, 403)
		},
	)
	.get(
		"/topics/:id/personal-sources/entries",
		zValidator("query", personalSourcesNumberedPageQuery),
		async (context) => {
			const userId = currentUser(context)
			if (!userId) {
				return context.json({ error: "unauthorized" }, 401)
			}
			const entries = await loadPersonalSourcesEntries({
				userId,
				topicId: context.req.param("id"),
				cursor: context.req.valid("query").cursor,
				pageNumber: context.req.valid("query").page,
			})
			if (entries === "invalid_cursor") {
				return context.json({ error: "invalid cursor" }, 400)
			}
			return entries ? context.json(entries) : context.json({ error: "not found" }, 404)
		},
	)
	.get(
		"/topics/:id/personal-sources/sources/:sourceId/titles",
		zValidator("query", personalSourcesPageQuery),
		async (context) => {
			const userId = currentUser(context)
			if (!userId) {
				return context.json({ error: "unauthorized" }, 401)
			}
			const page = await loadPersonalSourcesEntries({
				isTitlePage: true,
				userId,
				topicId: context.req.param("id"),
				sourceId: context.req.param("sourceId"),
				cursor: context.req.valid("query").cursor,
			})
			if (page === "invalid_cursor") {
				return context.json({ error: "invalid cursor" }, 400)
			}
			return page
				? context.json({
						nextCursor: page.nextCursor,
						entries: page.entries.map(({ id, title, receivedAt, expiresAt }) => ({ id, title, receivedAt, expiresAt })),
					})
				: context.json({ error: "not found" }, 404)
		},
	)
	.get(
		"/topics/:id/personal-sources/sources/:sourceId/entries",
		zValidator("query", personalSourcesPageQuery),
		async (context) => {
			const userId = currentUser(context)
			if (!userId) {
				return context.json({ error: "unauthorized" }, 401)
			}
			const entries = await loadPersonalSourcesEntries({
				userId,
				topicId: context.req.param("id"),
				sourceId: context.req.param("sourceId"),
				cursor: context.req.valid("query").cursor,
			})
			if (entries === "invalid_cursor") {
				return context.json({ error: "invalid cursor" }, 400)
			}
			return entries ? context.json(entries) : context.json({ error: "not found" }, 404)
		},
	)
	.delete("/topics/:id/personal-sources/entries/:entryId", async (context) => {
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		const deleted = await deletePersonalSourceEntry({
			userId,
			topicId: context.req.param("id"),
			entryId: context.req.param("entryId"),
		})
		if (deleted) {
			await notifyPersonalSourcesChanged(context.req.param("id"))
			trackEvent("personal_source_entry_deleted", userId, {
				...toAnalyticsProperties(context),
				topicId: context.req.param("id"),
			})
		}
		return deleted ? context.json({ ok: true as const }) : context.json({ error: "not found" }, 404)
	})
	.delete("/topics/:id/personal-sources/sources/:sourceId", async (context) => {
		// only a signed-in user deletes a Personal source
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		const deletePersonalSourceResult = await deletePersonalSource({
			userId,
			topicId: context.req.param("id"),
			sourceId: context.req.param("sourceId"),
		})
		if (!deletePersonalSourceResult) {
			return context.json({ error: "not found" }, 404)
		}
		await notifyPersonalSourcesChanged(context.req.param("id"))

		// a repeated delete removes nothing, so it reports nothing
		if (deletePersonalSourceResult.deletedSourceKind) {
			trackEvent("source_removed", userId, {
				...toAnalyticsProperties(context),
				topicId: context.req.param("id"),
				sourceType: deletePersonalSourceResult.deletedSourceKind,
			})
		}
		return context.json({ ok: true as const })
	})
