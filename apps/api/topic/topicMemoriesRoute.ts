// the Journal reads and its owner and team lead feedback write. an inspection Topic's Journal is its Binder of field
// notes, which the same raters rate as they rate topic memories

import type { TopicKind } from "@carlnotes/contracts/enums"
import { isInspectionTopic } from "@carlnotes/contracts/topicKinds"
import {
	repositoryJournalQuery,
	type TopicMemoriesPage,
	topicMemoriesQuery,
	topicMemoryFeedbackPayload,
} from "@carlnotes/contracts/topicMemories"
import { db } from "@carlnotes/db"
import { saveInspectionFieldNoteFeedback } from "@carlnotes/db/inspectionFieldNoteFeedback"
import { topics } from "@carlnotes/db/schema/topics"
import { loadMemberTopicMemoriesPage, loadTopicMemoriesPage } from "@carlnotes/db/topicMemories"
import { saveTopicMemoryFeedback } from "@carlnotes/db/topicMemoryFeedback"
import { gatedTopicColumns } from "@carlnotes/db/topicPermissions"
import { rateRepositoryTakeaway } from "@carlnotes/pipeline/inspections/repositoryJournal"
import { readRepositoryJournal } from "@carlnotes/pipeline/inspections/repositoryJournalReads"
import { trackEvent } from "@carlnotes/server/analytics"
import { zValidator } from "@hono/zod-validator"
import { eq } from "drizzle-orm"
import { Hono } from "hono"
import { type GatedTopic, isAllowed } from "../authorization"
import { type AppEnv, currentUser } from "../currentUser"
import { loadInspectionFieldNotesPage } from "../inspection/inspectionFieldNotesPage"
import { socialReadRateLimiter, toolCallerRateLimiter } from "../rateLimit"

export const topicMemoriesRoute = new Hono<AppEnv>()
	.get(
		"/topics/:id/inspection-journal",
		socialReadRateLimiter,
		zValidator("query", repositoryJournalQuery),
		async (context) => {
			context.header("Cache-Control", "private, no-store")
			const { page, tag } = context.req.valid("query")
			const journal = await readRepositoryJournal(context.req.param("id"), currentUser(context), page, tag)
			return journal ? context.json(journal) : context.json({ error: "not found" }, 404)
		},
	)
	.put(
		"/topics/:id/inspection-journal/:memoryId/feedback",
		toolCallerRateLimiter,
		zValidator("json", topicMemoryFeedbackPayload),
		async (context) => {
			// keep the rating response private and require sign-in
			context.header("Cache-Control", "private, no-store")
			const userId = currentUser(context)
			if (!userId) {
				return context.json({ error: "Sign in to rate a takeaway." }, 401)
			}

			// save the rating for the requested takeaway
			const { id, memoryId } = context.req.param()
			const saved = await rateRepositoryTakeaway(id, userId, memoryId, context.req.valid("json"))
			return saved ? context.json({ status: "saved" as const }) : context.json({ error: "not found" }, 404)
		},
	)
	.get("/topics/:id/journal", socialReadRateLimiter, zValidator("query", topicMemoriesQuery), async (context) => {
		// the Journal contains the current user's rating and must never enter a shared cache
		context.header("Cache-Control", "private, no-store")
		const result = await readTopicMemories({
			topicId: context.req.param("id"),
			userId: currentUser(context),
			page: context.req.valid("query").page,
		})
		if (!result) {
			return context.json({ error: "not found" }, 404)
		}

		// the page alone, because the web and mobile apps know the Topic's kind from its page
		const { topicKind: _, ...journalPage } = result
		return context.json(journalPage)
	})
	.put(
		"/topics/:id/journal/:memoryId/feedback",
		toolCallerRateLimiter,
		zValidator("json", topicMemoryFeedbackPayload),
		async (feedbackRequestContext) => {
			// seeing the Topic does not grant a vote
			const userId = currentUser(feedbackRequestContext)
			if (!userId) {
				return feedbackRequestContext.json({ error: "sign in to rate a takeaway" }, 401)
			}
			// keep hidden and missing Topics indistinguishable to the caller
			const { id: topicId, memoryId: topicMemoryId } = feedbackRequestContext.req.param()
			const topic = await loadReadableTopic(topicId, userId)
			if (!topic) {
				return feedbackRequestContext.json({ error: "not found" }, 404)
			}
			// the storage write checks that the named topic memory or field note is still active on the Topic
			const isFieldNote = isInspectionTopic(topic)
			const feedback = feedbackRequestContext.req.valid("json")
			const feedbackStatus = isFieldNote
				? await saveInspectionFieldNoteFeedback({ topicId, fieldNoteId: topicMemoryId, userId, feedback })
				: await saveTopicMemoryFeedback({ topicId, topicMemoryId, userId, feedback })

			// a rater who may not rate is refused by the item's name, and a missing item is not found
			if (feedbackStatus === "forbidden") {
				const itemName = isFieldNote ? "field note" : "takeaway"
				return feedbackRequestContext.json({ error: `you can't rate this ${itemName}` }, 403)
			}
			if (feedbackStatus !== "missing") {
				trackEvent(isFieldNote ? "inspection_field_note_rated" : "topic_memory_rated", userId, {
					entryPoint: "api",
					rating: feedback.rating ?? "clear",
				})
			}
			return feedbackStatus === "missing"
				? feedbackRequestContext.json({ error: "not found" }, 404)
				: feedbackRequestContext.json({ status: feedbackStatus })
		},
	)

// a Journal page, and the kind of its Topic, which says whether the page is a Binder of field notes
type TopicMemoriesRead = TopicMemoriesPage & { topicKind: TopicKind }

/**
 * Applies Topic visibility. MCP also requires membership for private Topics. An inspection Topic's Journal is its
 * Binder's active field notes, newest first, which a rater rates as they rate topic memories. MCP reads no rating
 * controls.
 */
export async function readTopicMemories({
	topicId,
	userId,
	page,
	requiresPrivateMembership = false,
}: {
	topicId: string
	userId: string | null
	page: number
	requiresPrivateMembership?: boolean
}): Promise<TopicMemoriesRead | null> {
	// MCP binds private membership to the page and count read
	if (requiresPrivateMembership) {
		const result = await loadMemberTopicMemoriesPage({ topicId, userId, page })
		if (!result || !(await isAllowed(userId, "topic:view", result.topic))) {
			return null
		}

		// an inspection Topic's Binder, or the page, with no rating controls
		const { topicKind } = result.topic
		return isInspectionTopic(result.topic)
			? { ...(await loadInspectionFieldNotesPage({ topicId, userId, page })), canRate: false, topicKind }
			: { ...result.page, canRate: false, topicKind }
	}

	// never load topic memories for a caller outside the Topic's visibility
	const topic = await loadReadableTopic(topicId, userId)
	if (!topic) {
		return null
	}

	// an inspection Topic's field notes or a Scan Topic's topic memories, with the reader's rating controls
	const [result, canRate] = await Promise.all([
		isInspectionTopic(topic)
			? loadInspectionFieldNotesPage({ topicId, userId, page })
			: loadTopicMemoriesPage({ topicId, userId, page, visibility: topic.visibility }),
		isAllowed(userId, "topicMemory:rate", topic),
	])
	return { ...result, canRate, topicKind: topic.topicKind }
}

// the app inherits its Topic entitlement. the Topic's kind says whether the Journal is a Binder
async function loadReadableTopic(topicId: string, userId: string | null): Promise<GatedTopic | null> {
	const [topic] = await db.select(gatedTopicColumns).from(topics).where(eq(topics.id, topicId))
	return topic && (await isAllowed(userId, "topic:view", topic)) ? topic : null
}
