// the topic feed route: the home's and the topics page's sections

import { topicFeedQuery } from "@carlnotes/contracts/routeShapes"
import { topicTagsQuery } from "@carlnotes/contracts/topics"
import { zValidator } from "@hono/zod-validator"
import { Hono } from "hono"
import { type AppEnv, currentUser } from "../currentUser"
import { renderedCacheHeaders } from "../edgeCache"
import { topicFeedRateLimiter } from "../rateLimit"
import { loadTopicTags } from "./feeds"
import { loadTopicFeedResponse } from "./topicFeedResponse"

// public: a signed-out visitor gets home and popular, just no "yours"
export const topicFeedRoute = new Hono<AppEnv>()
	.get("/topic-feed/tags", topicFeedRateLimiter, zValidator("query", topicTagsQuery), async (context) => {
		// A visitor has no personal sections. Keep signed-in choices off shared caches.
		const userId = currentUser(context)
		context.header("Cache-Control", "private, no-store")
		return context.json(
			userId ? await loadTopicTags(userId, context.req.valid("query").cursor) : { tags: [], nextCursor: null },
		)
	})
	.get(
		"/topic-feed",
		topicFeedRateLimiter,
		renderedCacheHeaders,
		zValidator("query", topicFeedQuery),
		async (context) => {
			// only include consumed topic findings unless the api client asks for the "All" view
			const {
				all,
				yours = 0,
				subscribed = 0,
				tags,
				mode,
				trending,
				topicKind: topicFeedKindsQuery,
			} = context.req.valid("query")
			const topicFeedPages = {
				yours,
				subscribed,
				tags: typeof tags === "string" ? [tags] : tags,
				tagMatchMode: mode,
				isTrending: !!trending,
				topicFeedKindsQuery,
			}
			return context.json(await loadTopicFeedResponse(currentUser(context), all === "true", topicFeedPages))
		},
	)
