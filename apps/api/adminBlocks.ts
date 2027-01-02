// the admin block, which stops one user from reactions and comments everywhere, and its two routes
import { db } from "@carlnotes/db"
import { comments } from "@carlnotes/db/schema/social"
import { users } from "@carlnotes/db/schema/users"
import { clearUnseenCommentMentions, loadAuthorMentionPages } from "@carlnotes/db/unseenCommentMentions"
import { and, eq, gt, isNotNull } from "drizzle-orm"
import { Hono } from "hono"
import { toAllowedUserId } from "./authorization"
import type { AppContext, AppEnv } from "./currentUser"
import { clearTopicPostPages } from "./edgeCache"

const TOPIC_POST_BATCH_SIZE = 500

/**
 * Sets or clears the admin block on a user, and clears the cached unseen Comment Mentions of each user their Comments
 * mention. Returns whether the user exists.
 */
export async function setAdminBlock(userId: string, blockingAdminUserId: string | null): Promise<boolean> {
	// an admin block records when it was set and by which admin, and clearing it clears both
	const adminBlockedRows = await db
		.update(users)
		.set({ adminBlockedAt: blockingAdminUserId ? new Date() : null, adminBlockedByUserId: blockingAdminUserId })
		.where(eq(users.id, userId))
		.returning({ id: users.id })
	if (adminBlockedRows.length === 0) {
		return false
	}

	// the block hides the user's Comments and clearing it shows them, so each user they mention reads again, and each
	// Topic Post page that shows one of their Comments is read again
	for await (const recipients of loadAuthorMentionPages(userId)) {
		await clearUnseenCommentMentions(recipients)
	}
	await clearCommentedTopicPosts(userId)
	return true
}

// clear each distinct Topic Post once and release the batch before fetching more
async function clearCommentedTopicPosts(userId: string): Promise<void> {
	let cursor: string | undefined
	while (true) {
		// seek past the last cleared post for this author
		const after = cursor === undefined ? undefined : gt(comments.postId, cursor)
		const posts: { topicPostId: string | null }[] = await db
			.selectDistinct({ topicPostId: comments.postId })
			.from(comments)
			.where(and(eq(comments.authorUserId, userId), isNotNull(comments.postId), after))
			.orderBy(comments.postId)
			.limit(TOPIC_POST_BATCH_SIZE)

		// stop after a short batch or an empty final read
		const postIds = posts.flatMap(({ topicPostId }) => (topicPostId === null ? [] : [topicPostId]))
		cursor = postIds.at(-1)
		if (cursor === undefined) {
			return
		}
		// finish clearing this batch before starting the next read
		await clearTopicPostPages(...postIds)
		if (posts.length < TOPIC_POST_BATCH_SIZE) {
			return
		}
	}
}

// sets or clears the admin block on a user as the signed-in admin. clearing it restores what it hid
async function toAdminBlockResponse(context: AppContext, userId: string, isAdminBlocked: boolean): Promise<Response> {
	// only an admin blocks a user everywhere
	const adminUserId = await toAllowedUserId(context, "admin:setAdminBlock")
	if (typeof adminUserId !== "string") {
		return adminUserId
	}
	const isUserFound = await setAdminBlock(userId, isAdminBlocked ? adminUserId : null)
	return isUserFound ? context.json({ ok: true }) : context.json({ error: "not found" }, 404)
}

// the admin block routes, each behind the admin:setAdminBlock capability
export const adminBlocksRoute = new Hono<AppEnv>()
	.post("/admin/users/:id/block", (context) => toAdminBlockResponse(context, context.req.param("id"), true))
	.delete("/admin/users/:id/block", (context) => toAdminBlockResponse(context, context.req.param("id"), false))
