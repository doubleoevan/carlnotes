// user blocks: writing and clearing one, and listing a user's. the read filter is in @carlnotes/db/contentFilters
import { toAvatarVersion } from "@carlnotes/contracts/avatars"
import { type UserBlock, type UserBlocksPage, userBlocksQuery } from "@carlnotes/contracts/userBlocks"
import { db } from "@carlnotes/db"
import { deleteRedisKeys } from "@carlnotes/db/redis"
import { userBlocks } from "@carlnotes/db/schema/userBlocks"
import { users } from "@carlnotes/db/schema/users"
import { clearUnseenCommentMentions } from "@carlnotes/db/unseenCommentMentions"
import { trackEvent } from "@carlnotes/server/analytics"
import { zValidator } from "@hono/zod-validator"
import { and, desc, eq, inArray, or, sql } from "drizzle-orm"
import { Hono } from "hono"
import type { z } from "zod"
import { toUnseenChatMentionCountKey } from "./chat/mentions"
import { type AppEnv, currentUser } from "./currentUser"
import { parseJsonCursor, timedRowCursor, toCursorTimestamp, toTimedRowCursorFilter, toTimedRowPage } from "./cursors"
import { loadUsername } from "./usernames"

/**
 * Saves the blocker's user block of a user and drops the blocker's cached mention count, which the blocked user's mentions
 * no longer count toward. A repeat user block writes nothing. Blocking oneself and blocking an unknown user write
 * nothing either.
 */
export async function saveUserBlock(
	blockerUserId: string,
	blockedUserId: string,
): Promise<"saved" | "selfBlock" | "notFound"> {
	// never oneself, and only a user who exists
	if (blockedUserId === blockerUserId) {
		return "selfBlock"
	}
	if (!(await loadUsername(blockedUserId))) {
		return "notFound"
	}

	// the user block, and the cached count it changes
	const blockInsertResult = await db.insert(userBlocks).values({ blockerUserId, blockedUserId }).onConflictDoNothing()
	if (blockInsertResult.rowCount) {
		trackEvent("user_blocked", blockerUserId, { entryPoint: "api" })
	}
	await deleteRedisKeys(toUnseenChatMentionCountKey(blockerUserId))
	// a user block hides each one's comments from the other, so both read their comment mentions again
	await clearUnseenCommentMentions([blockerUserId, blockedUserId])
	return "saved"
}

/**
 * Removes the blocker's user block of a user.
 */
export async function deleteUserBlock(blockerUserId: string, blockedUserId: string): Promise<void> {
	// remove the block for this pair of accounts
	const blockDeleteResult = await db
		.delete(userBlocks)
		.where(and(eq(userBlocks.blockerUserId, blockerUserId), eq(userBlocks.blockedUserId, blockedUserId)))

	// count an unblock only when the pair existed
	if (blockDeleteResult.rowCount) {
		trackEvent("user_unblocked", blockerUserId, { entryPoint: "api" })
	}

	// clear the mention counts affected by the block
	await deleteRedisKeys(toUnseenChatMentionCountKey(blockerUserId))
	await clearUnseenCommentMentions([blockerUserId, blockedUserId])
}

/**
 * Returns whether the blocker has blocked the user.
 */
export async function hasUserBlock(blockerUserId: string, blockedUserId: string): Promise<boolean> {
	return (await loadBlockerUserIds([blockerUserId], blockedUserId)).has(blockerUserId)
}

/**
 * Loads which of the users have blocked a user.
 */
export async function loadBlockerUserIds(userIds: string[], blockedUserId: string): Promise<Set<string>> {
	const userBlockRows = await db
		.select({ blockerUserId: userBlocks.blockerUserId })
		.from(userBlocks)
		.where(and(inArray(userBlocks.blockerUserId, userIds), eq(userBlocks.blockedUserId, blockedUserId)))
	return new Set(userBlockRows.map((userBlockRow) => userBlockRow.blockerUserId))
}

const BLOCKS_PAGE_SIZE = 50

/** Return the complete list to installed clients that do not ask for a page. */
async function loadAllUserBlocks(userId: string): Promise<UserBlock[]> {
	const blockedUsers: UserBlock[] = []
	let cursor: z.infer<typeof timedRowCursor> | null = null
	// Collect only the legacy response one indexed page at a time.
	do {
		const page = await loadUserBlocks(userId, cursor)
		blockedUsers.push(...page.blockedUsers)
		cursor = page.nextCursor ? parseJsonCursor(timedRowCursor, page.nextCursor) : null
	} while (cursor)
	return blockedUsers
}

/**
 * Loads the users a user has blocked, newest user block first.
 */
export async function loadUserBlocks(
	blockerUserId: string,
	cursor: z.infer<typeof timedRowCursor> | null = null,
): Promise<UserBlocksPage> {
	// each user block joined to the blocked user's current username and avatar
	const older = toTimedRowCursorFilter({
		timedRowCursor: cursor,
		timeColumn: userBlocks.createdAt,
		idColumn: userBlocks.blockedUserId,
		direction: "before",
	})
	// Read one extra row for the continuation cursor.
	const page = db
		.select({ id: userBlocks.blockedUserId, blockedAt: userBlocks.createdAt })
		.from(userBlocks)
		.where(and(eq(userBlocks.blockerUserId, blockerUserId), older))
		.orderBy(desc(userBlocks.createdAt), desc(userBlocks.blockedUserId))
		.limit(BLOCKS_PAGE_SIZE + 1)
		.as("block_page")

	// Look up just the profiles selected by the page boundary.
	const person = db
		.select({ username: users.username, avatarSource: users.avatarSource, avatarKey: users.avatarKey })
		.from(users)
		.where(eq(users.id, page.id))
		.limit(1)
		.as("person")
	// Return the precise timestamp separately from the displayed date.
	const pageRowsPlusOne = await db
		.select({
			id: page.id,
			username: person.username,
			avatarSource: person.avatarSource,
			avatarKey: person.avatarKey,
			blockedAt: page.blockedAt,
			at: toCursorTimestamp(page.blockedAt),
		})
		// Keep the same order after the profile lookup.
		.from(page)
		.innerJoinLateral(person, sql`true`)
		.orderBy(desc(page.blockedAt), desc(page.id))

	// the avatar and the user block time as the api sends them
	const { pageRows, nextCursor } = toTimedRowPage({ pageRowsPlusOne, pageSize: BLOCKS_PAGE_SIZE })
	const blockedUsers = pageRows.map((userBlockRow) => ({
		id: userBlockRow.id,
		username: userBlockRow.username,
		avatarSource: userBlockRow.avatarSource,
		avatarVersion: toAvatarVersion(userBlockRow),
		blockedAt: userBlockRow.blockedAt.toISOString(),
	}))
	return { blockedUsers, nextCursor }
}

/**
 * Loads the ids of the people a user has blocked, for a read that filters rows after loading them.
 */
export async function loadUserBlockedIds(blockerUserId: string, authorIds: string[]): Promise<Set<string>> {
	if (!authorIds.length) {
		return new Set()
	}
	// Only a block by the reader hides an author's messages.
	const userBlockRows = await db
		.select({ blockedUserId: userBlocks.blockedUserId })
		.from(userBlocks)
		.where(and(eq(userBlocks.blockerUserId, blockerUserId), inArray(userBlocks.blockedUserId, authorIds)))
	return new Set(userBlockRows.map((userBlockRow) => userBlockRow.blockedUserId))
}

// the people a user blocked, and everyone in a user block with the user, whichever of them blocked the other
type UserBlocksBetween = { blockedUserIds: Set<string>; userBlockUserIds: Set<string> }

/** Read only blocks with people listed on this page. */
export async function loadUserBlocksBetween(userId: string, candidateUserIds: string[]): Promise<UserBlocksBetween> {
	const listedIds = [...new Set(candidateUserIds)]
	if (!listedIds.length) {
		return { blockedUserIds: new Set(), userBlockUserIds: new Set() }
	}
	// Include a block in either direction.
	const rows = await db
		.select({ blockerUserId: userBlocks.blockerUserId, blockedUserId: userBlocks.blockedUserId })
		.from(userBlocks)
		.where(
			or(
				and(eq(userBlocks.blockerUserId, userId), inArray(userBlocks.blockedUserId, listedIds)),
				and(eq(userBlocks.blockedUserId, userId), inArray(userBlocks.blockerUserId, listedIds)),
			),
		)
	return toUserBlocksBetween(userId, rows)
}

/** Check whether a hidden commenter outside the listed page could affect totals. */
export async function hasAnyUserBlock(userId: string): Promise<boolean> {
	const [block] = await db
		.select({ blockerUserId: userBlocks.blockerUserId })
		.from(userBlocks)
		.where(or(eq(userBlocks.blockerUserId, userId), eq(userBlocks.blockedUserId, userId)))
		.limit(1)
	return Boolean(block)
}

function toUserBlocksBetween(
	userId: string,
	userBlockRows: { blockerUserId: string; blockedUserId: string }[],
): UserBlocksBetween {
	// the other person of each user block, and the ones the user blocked
	const blockedUserIds = new Set<string>()
	const userBlockUserIds = new Set<string>()
	for (const { blockerUserId, blockedUserId } of userBlockRows) {
		if (blockerUserId === userId) {
			blockedUserIds.add(blockedUserId)
		}
		userBlockUserIds.add(blockerUserId === userId ? blockedUserId : blockerUserId)
	}

	// both sets of people
	return { blockedUserIds, userBlockUserIds }
}

// the user block routes: block a user, unblock them, and list the blocker's blocked users
export const userBlocksRoute = new Hono<AppEnv>()
	.post("/users/:id/block", async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}

		// write the user block, which is never of oneself or of an unknown user
		const saveUserBlockResult = await saveUserBlock(userId, context.req.param("id"))
		if (saveUserBlockResult === "selfBlock") {
			return context.json({ error: "you cannot block yourself" }, 400)
		}
		return saveUserBlockResult === "saved" ? context.json({ ok: true }) : context.json({ error: "not found" }, 404)
	})
	.delete("/users/:id/block", async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}

		// remove the user block
		await deleteUserBlock(userId, context.req.param("id"))
		return context.json({ ok: true })
	})
	.get("/users/me/blocks", zValidator("query", userBlocksQuery), async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// Preserve the complete response for clients without a limit.
		const { limit, cursor } = context.req.valid("query")
		if (!limit && !cursor) {
			return context.json({ blockedUsers: await loadAllUserBlocks(userId) })
		}
		// Reject a malformed boundary before any list query.
		const before = cursor ? parseJsonCursor(timedRowCursor, cursor) : null
		if (cursor && !before?.id) {
			return context.json({ error: "invalid cursor" }, 400)
		}
		return context.json(await loadUserBlocks(userId, before))
	})
