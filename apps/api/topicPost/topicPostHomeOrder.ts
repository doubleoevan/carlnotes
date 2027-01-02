// a Topic Post's position among the home Topic Posts: the admin's write, the lists the admin's rank dialog shows, and
// their routes

import { featuredOrderPayload } from "@carlnotes/contracts/topicPayloads"
import type { HomeTopicPostsResponse } from "@carlnotes/contracts/topicPosts"
import { db, isPublicAndShown } from "@carlnotes/db"
import { isNotExplainerTopicPost } from "@carlnotes/db/contentFilters"
import { topicPosts } from "@carlnotes/db/schema/topicPosts"
import { topics } from "@carlnotes/db/schema/topics"
import { zValidator } from "@hono/zod-validator"
import { and, asc, desc, eq, isNotNull } from "drizzle-orm"
import { Hono } from "hono"
import { toAllowedUserId } from "../authorization"
import type { AppEnv } from "../currentUser"
import { HOME_SECTION_FULL, type HomeOrderResult, writeHomeOrder } from "../topic/homeOrder"

// how many of the newest published Topic Posts the admin's rank dialog offers to feature
// ponytail: limits the picker to the newest posts. search the posts on the server past it
const CANDIDATE_TOPIC_POST_LIMIT = 100

// the Topic Post, the position an admin chose, and whether the caller clears the home's caches itself
type SetTopicPostHomeOrderOptions = { topicPostId: string; position: number; shouldDeferCacheClear?: boolean }

/**
 * Sets a published Topic Post's position among the home Topic Posts, with the topic rules: position 0 clears it,
 * another position inserts it there and pushes the rest down, and a position past the end appends. Only a published
 * post of a public shown topic can be featured on the home page.
 */
export async function setTopicPostHomeOrder({
	topicPostId,
	position,
	shouldDeferCacheClear = false,
}: SetTopicPostHomeOrderOptions): Promise<HomeOrderResult> {
	// the Topic Post, with whether it is published
	const [topicPost] = await db
		.select({ publishedAt: topicPosts.publishedAt })
		.from(topicPosts)
		.where(eq(topicPosts.id, topicPostId))
	if (!topicPost) {
		return "missing"
	}

	// the topic, if it is public and shown and the Topic Post isn't its explainer Topic Post
	const [publicTopic] = await db
		.select({ id: topics.id })
		.from(topics)
		.innerJoin(topicPosts, eq(topicPosts.topicId, topics.id))
		.where(and(eq(topicPosts.id, topicPostId), isPublicAndShown, isNotExplainerTopicPost))

	// a draft and a hidden topic's post cannot be featured but can be cleared
	return writeHomeOrder({
		homeOrderTable: topicPosts,
		homeOrderRowId: topicPostId,
		position,
		isFeaturable: Boolean(topicPost.publishedAt) && Boolean(publicTopic),
		shouldDeferCacheClear,
	})
}

// the columns of a Topic Post as a row of the admin's rank dialog
const homeTopicPostColumns = { id: topicPosts.id, title: topicPosts.title, topicName: topics.name }

// load the Topic Posts the admin's rank dialog shows: the featured ones in their order, and the newest published ones
// of public shown topics, which an admin may feature
async function loadHomeTopicPosts(): Promise<HomeTopicPostsResponse> {
	const [featuredTopicPosts, candidateTopicPosts] = await Promise.all([
		db
			.select(homeTopicPostColumns)
			.from(topicPosts)
			.innerJoin(topics, eq(topics.id, topicPosts.topicId))
			.where(isNotNull(topicPosts.homeOrder))
			.orderBy(asc(topicPosts.homeOrder)),
		db
			.select(homeTopicPostColumns)
			.from(topicPosts)
			.innerJoin(topics, eq(topics.id, topicPosts.topicId))
			.where(and(isNotNull(topicPosts.publishedAt), isPublicAndShown, isNotExplainerTopicPost))
			.orderBy(desc(topicPosts.publishedAt))
			.limit(CANDIDATE_TOPIC_POST_LIMIT),
	])
	return { featuredTopicPosts, candidateTopicPosts }
}

// the home Topic Posts' routes, admin only
export const topicPostHomeOrderRoute = new Hono<AppEnv>()
	.get("/home/topic-posts", async (context) => {
		// the featured Topic Posts and the ones an admin may feature, for an admin alone
		const adminUserId = await toAllowedUserId(context, "admin:setHomeOrder")
		if (typeof adminUserId !== "string") {
			return adminUserId
		}
		return context.json(await loadHomeTopicPosts())
	})
	.patch("/topic-posts/:id/home-order", zValidator("json", featuredOrderPayload), async (context) => {
		// reject a signed-out visitor, and anyone but an admin
		const adminUserId = await toAllowedUserId(context, "admin:setHomeOrder")
		if (typeof adminUserId !== "string") {
			return adminUserId
		}

		// position zero clears the post's order, and the rejection names the rule
		const homeOrderResult = await setTopicPostHomeOrder({
			topicPostId: context.req.param("id"),
			position: context.req.valid("json").position,
		})
		// Report the section limit separately from visibility restrictions.
		if (homeOrderResult === "full") {
			return context.json(HOME_SECTION_FULL, 409)
		}
		// Distinguish missing rows from ineligible rows.
		if (homeOrderResult === "missing") {
			return context.json({ error: "not found" }, 404)
		}
		return homeOrderResult === "ranked"
			? context.json({ ok: true })
			: context.json({ error: "only a published post of a public topic can be featured on the home page" }, 409)
	})
