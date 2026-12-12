// a Topic Post's author's regenerate of the summary on the author's key
import { isBudgetRejection } from "@carlnotes/models/models"
import { writeStoredTopicPostSummary } from "@carlnotes/pipeline/topicPosts/topicPostSummaries"
import { Hono } from "hono"
import { type AppEnv, currentUser } from "../currentUser"
import { toolCallerRateLimiter } from "../rateLimit"
import { toTermsOutdatedResponse } from "../termsAcceptance"
import { toSpentBudgetResponse } from "./topicPostRejections"
import { loadAuthoredTopicPost } from "./topicPosts"

export const topicPostSummaryRoute = new Hono<AppEnv>().post(
	"/topic-posts/:id/summary/regenerate",
	toolCallerRateLimiter,
	async (context) => {
		// only the author of a published Topic Post who may still publish on its Topic, and anyone else reads it as missing
		const userId = currentUser(context)
		const topicPost = (await loadAuthoredTopicPost(userId, context.req.param("id")))?.topicPost
		if (!userId || !topicPost?.publishedAt) {
			return context.json({ error: "not found" }, 404)
		}

		// a write waits on the current Terms
		const termsOutdatedResponse = toTermsOutdatedResponse(context)
		if (termsOutdatedResponse) {
			return termsOutdatedResponse
		}

		// write the summary again
		try {
			await writeStoredTopicPostSummary(topicPost.id)
		} catch (error) {
			// return the spent budget response, and rethrow any other failure
			if (isBudgetRejection(error)) {
				return toSpentBudgetResponse(context)
			}
			throw error
		}
		return context.json({ ok: true as const })
	},
)
