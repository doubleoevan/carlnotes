// admin block route tests: only an admin sets or clears an admin block, each clears the cached unseen Comment
// Mentions of the users the blocked author mentions, and an unknown user is a 404
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import {
	ADMIN_USER_ACCESS_ROW,
	FREE_USER_ACCESS_ROW,
	restoreConnectionPool,
	stubConnectionPool,
} from "@carlnotes/db/connectionPoolStub"
import * as redis from "@carlnotes/db/redis"
import { Hono } from "hono"
import { adminBlocksRoute, setAdminBlock } from "./adminBlocks"
import type { AppEnv } from "./currentUser"
import * as edgeCache from "./edgeCache"
import { toSignedInApp } from "./testSession"

// put the connection pool and the spies back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

test("an admin sets a block that records when and who, and clears it", async () => {
	// the admin's access row, and the blocked user's row back from each update
	const sentQueries = stubConnectionPool(({ text }) =>
		text.startsWith('update "users"') ? [["user-2"]] : [ADMIN_USER_ACCESS_ROW],
	)
	const adminApp = toSignedInApp(adminBlocksRoute, "admin-1")
	expect((await adminApp.request("/admin/users/user-2/block", { method: "POST" })).status).toBe(200)
	expect((await adminApp.request("/admin/users/user-2/block", { method: "DELETE" })).status).toBe(200)

	// the admin block names the admin, and clearing it names nobody
	const [blockQuery, clearQuery] = sentQueries.filter((sentQuery) => sentQuery.text.startsWith('update "users"'))
	expect(blockQuery?.values).toContain("admin-1")
	expect(blockQuery?.values).toContain("user-2")
	expect(clearQuery?.values).not.toContain("admin-1")
})

test("an admin block and its clear each clear the cached reads of the users the author's Comments mention", async () => {
	// the blocked user's row back from each update, and the two users their Comments mention
	stubConnectionPool(({ text }) => {
		if (text.startsWith('update "users"')) {
			return [["user-2"]]
		}
		return text.includes('from "comment_mentions"')
			? [
					["comment-1", "user-ava"],
					["comment-1", "user-ben"],
				]
			: []
	})
	const deleteRedisKeysSpy = spyOn(redis, "deleteRedisKeys").mockResolvedValue(0)

	// the block hides the author's Comments, and its clear shows them again
	await setAdminBlock("user-2", "admin-1")
	await setAdminBlock("user-2", null)
	expect(deleteRedisKeysSpy.mock.calls).toEqual([
		[
			"unseen-comment-mentions:user-ava",
			"versioned-unseen-comment-mentions:user-ava",
			"unseen-comment-mentions:user-ben",
			"versioned-unseen-comment-mentions:user-ben",
		],
		[
			"unseen-comment-mentions:user-ava",
			"versioned-unseen-comment-mentions:user-ava",
			"unseen-comment-mentions:user-ben",
			"versioned-unseen-comment-mentions:user-ben",
		],
	])
})

test("an admin block clears the copies of each Topic Post page that shows one of the author's Comments", async () => {
	// the blocked user's row back from the update, and the one Topic Post they commented on
	stubConnectionPool(({ text }) => {
		if (text.startsWith('update "users"')) {
			return [["user-2"]]
		}
		return text.startsWith('select distinct "post_id"') ? [["post-1"]] : []
	})
	// the block deletes the copy of that post's page
	const deleteRedisKeysSpy = spyOn(redis, "deleteRedisKeys").mockResolvedValue(0)
	await setAdminBlock("user-2", "admin-1")
	expect(deleteRedisKeysSpy.mock.calls).toContainEqual(["visitor-page:topic-post:v2:post-1"])
})

test("a failed batch stops invalidation and retry starts from the first post", async () => {
	// supply one full batch followed by a single post
	const firstBatch = Array.from({ length: 500 }, (_, i) => ["post-" + i])
	const queries = stubConnectionPool(({ text, values }) => {
		if (text.startsWith('update "users"')) {
			return [["user"]]
		}
		// ignore the mention lookup
		if (!text.startsWith('select distinct "post_id"')) {
			return []
		}
		return values.includes("post-499") ? [["post-500"]] : firstBatch
	})

	// fail after clearing the first batch
	const purge = spyOn(edgeCache, "clearTopicPostPages").mockResolvedValue(undefined)
	purge.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("offline"))
	await expect(setAdminBlock("user", null)).rejects.toThrow("offline")
	expect(await setAdminBlock("user", null)).toBe(true)
	expect(purge.mock.calls.map((ids) => ids.length)).toEqual([500, 1, 500, 1])
	expect(queries.filter((q) => q.text.startsWith('select distinct "post_id"') && q.values.includes(500))).toHaveLength(
		4,
	)
})

test("a user who is not an admin and a visitor block nobody", async () => {
	const sentQueries = stubConnectionPool(() => [FREE_USER_ACCESS_ROW])
	const userResponse = await toSignedInApp(adminBlocksRoute, "owner-1").request("/admin/users/user-2/block", {
		method: "POST",
	})
	const visitorResponse = await new Hono<AppEnv>()
		.route("/", adminBlocksRoute)
		.request("/admin/users/user-2/block", { method: "POST" })
	expect([userResponse.status, visitorResponse.status]).toEqual([403, 401])
	expect(sentQueries.some((sentQuery) => sentQuery.text.startsWith("update"))).toBe(false)
})

test("blocking a user who does not exist is a 404", async () => {
	stubConnectionPool(({ text }) => (text.startsWith('update "users"') ? [] : [ADMIN_USER_ACCESS_ROW]))
	const response = await toSignedInApp(adminBlocksRoute, "admin-1").request("/admin/users/missing/block", {
		method: "POST",
	})
	expect(response.status).toBe(404)
})
