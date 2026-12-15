// user block tests: a block is written once and clears the cached mention count, a self block is rejected, an unblock
// removes the row, and the list shapes each blocked user
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as redis from "@carlnotes/db/redis"
import * as sessions from "@carlnotes/db/sessions"
import * as analytics from "@carlnotes/server/analytics"
import { pushDevicesRoute } from "./pushDevices"
import { termsAcceptanceRoute } from "./termsAcceptance"
import { toJsonRequest, toSignedInApp } from "./testSession"
import { deleteUserBlock, saveUserBlock, userBlocksRoute } from "./userBlocks"
import { saveNotificationsEmailSwitch } from "./users"

// put the spied Redis delete and the connection pool back after each test
afterEach(() => {
	mock.restore()
	restoreConnectionPool()
})

// a block of a known user inserts the pair, ignoring a repeat, and drops the user's cached mention count
test("a block is written once and clears the mention count", async () => {
	const deleteRedisKeysSpy = spyOn(redis, "deleteRedisKeys").mockResolvedValue(1)
	const sentQueries = stubConnectionPool(({ text }) => (text.includes('from "users"') ? [["vienna"]] : []))
	const response = await toSignedInApp(userBlocksRoute, "user-1").request("/users/user-2/block", toJsonRequest({}))
	expect(response.status).toBe(200)

	// the insert names the pair and tolerates a repeat, and the cached count goes
	const insertQuery = sentQueries.find((sentQuery) => sentQuery.text.startsWith('insert into "user_blocks"'))
	expect(insertQuery?.values).toEqual(["user-1", "user-2"])
	expect(insertQuery?.text).toContain("on conflict do nothing")
	expect(deleteRedisKeysSpy).toHaveBeenCalledWith("unseen-chat-mention-count:user-1")
})

// a user cannot block their own account, and an unknown account is not found
test("a self block and an unknown user are rejected", async () => {
	stubConnectionPool(() => [])
	const selfResponse = await toSignedInApp(userBlocksRoute, "user-1").request("/users/user-1/block", toJsonRequest({}))
	expect(selfResponse.status).toBe(400)
	const unknownResponse = await toSignedInApp(userBlocksRoute, "user-1").request(
		"/users/user-9/block",
		toJsonRequest({}),
	)
	expect(unknownResponse.status).toBe(404)
})

// an unblock deletes the pair and the list shapes each blocked user with the user block's time
test("an unblock removes the pair, and the list names each blocked person", async () => {
	spyOn(redis, "deleteRedisKeys").mockResolvedValue(1)
	const sentQueries = stubConnectionPool(({ text }) =>
		text.includes('from "user_blocks"') ? [["user-2", "vienna", "generated", null, "2026-10-29T10:00:00.000Z"]] : [],
	)
	const userUnblockResponse = await toSignedInApp(userBlocksRoute, "user-1").request("/users/user-2/block", {
		method: "DELETE",
	})
	expect(userUnblockResponse.status).toBe(200)
	const deleteQuery = sentQueries.find((sentQuery) => sentQuery.text.startsWith('delete from "user_blocks"'))
	expect(deleteQuery?.values).toEqual(["user-1", "user-2"])

	// the list
	const listResponse = await toSignedInApp(userBlocksRoute, "user-1").request("/users/me/blocks")
	expect(await listResponse.json()).toEqual({
		blockedUsers: [
			{
				id: "user-2",
				username: "vienna",
				avatarSource: "generated",
				avatarVersion: null,
				blockedAt: "2026-10-29T10:00:00.000Z",
			},
		],
	})
})

// the module itself rejects a self block before any query, as the MCP block_user tool calls it
test("saveUserBlock rejects blocking oneself and writes nothing", async () => {
	const sentQueries = stubConnectionPool(() => [])
	expect(await saveUserBlock("user-1", "user-1")).toBe("selfBlock")
	expect(sentQueries).toHaveLength(0)
})

test("repeated blocks, terms and notifications count only the database transitions", async () => {
	// isolate the analytics, cache and session updates
	const trackUserEventSpy = spyOn(analytics, "trackEvent").mockImplementation(() => {})
	spyOn(redis, "deleteRedisKeys").mockResolvedValue(1)
	spyOn(sessions, "refreshSessionUser").mockResolvedValue(undefined)

	// model one changed row per distinct write
	const seenQueries = new Set<string>()
	stubConnectionPool(({ text: queryText }) => {
		if (queryText.startsWith("select")) {
			return queryText.includes("username") ? [["private"]] : []
		}

		// return no rows for repeated writes
		if (seenQueries.has(queryText)) {
			return []
		}
		seenQueries.add(queryText)
		return [[]]
	})

	// sign in to both account routes as the same user
	const pushPreferencesApp = toSignedInApp(pushDevicesRoute, "user-1")
	const termsAcceptanceApp = toSignedInApp(termsAcceptanceRoute, "user-1")

	// repeat each action to check for duplicate events
	for (let i = 0; i < 2; i++) {
		await saveUserBlock("user-1", "private")
		await deleteUserBlock("user-1", "private")
		await saveNotificationsEmailSwitch("user-1", false)

		// exercise the notification preference through its route
		expect(
			(
				await pushPreferencesApp.request(
					"/users/me/push-preferences",
					toJsonRequest({ kind: "topic-scan", isEnabled: false }),
				)
			).status,
		).toBe(200)
		expect((await termsAcceptanceApp.request("/users/me/terms-acceptance", toJsonRequest({}))).status).toBe(200)
	}
	expect(trackUserEventSpy.mock.calls.map((userEventArguments) => userEventArguments[0])).toEqual([
		"user_blocked",
		"user_unblocked",
		"notifications_email_changed",
		"push_preferences_changed",
		"terms_accepted",
	])
	expect(JSON.stringify(trackUserEventSpy.mock.calls)).not.toContain("private")
})
