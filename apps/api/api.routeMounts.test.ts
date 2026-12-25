// api tree tests for the routes that moved out of api.ts into their own modules: the unsubscribe routes, the chat
// room list and its mention count, the topic feed, and the link-preview cards still answer at their paths, behind the
// api tree's middleware
import { afterEach, expect, mock, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { apiRoute } from "./api"
import { signInAs } from "./testSession"

// put the spied session read, the Redis client, and the connection pool back after each test
afterEach(() => {
	mock.restore()
	restoreRedisClient()
	restoreConnectionPool()
})

// a visitor's chat room list is empty and their mention count is zero
test("the chat room list and its mention count answer a visitor with nothing", async () => {
	signInAs(null)
	stubRedisClient()
	const roomsResponse = await apiRoute.request("/api/rooms")
	expect(roomsResponse.status).toBe(200)
	expect(await roomsResponse.json()).toEqual({ rooms: [], nextCursor: null })

	// a cursor that no page returned is rejected
	expect((await apiRoute.request("/api/rooms?cursor=nonsense")).status).toBe(400)

	// the mention count, read on its own path
	const mentionCountResponse = await apiRoute.request("/api/rooms/mention-count")
	expect(await mentionCountResponse.json()).toEqual({ count: 0 })
})

// a missing token shows the invalid page, and a one-click post with no token still gets 200 with no body
test("the unsubscribe routes answer a missing token", async () => {
	signInAs(null)
	stubRedisClient()
	const linkResponse = await apiRoute.request("/api/unsubscribe")
	expect(linkResponse.status).toBe(400)
	expect(linkResponse.headers.get("content-type")).toContain("text/html")

	// the provider's one-click post sends the List-Unsubscribe form field
	const oneClickBody = new FormData()
	oneClickBody.set("List-Unsubscribe", "One-Click")
	const oneClickResponse = await apiRoute.request("/api/unsubscribe", { method: "POST", body: oneClickBody })
	expect(oneClickResponse.status).toBe(200)
	expect(await oneClickResponse.text()).toBe("")
})

// the topic feed still validates its query before it reads anything
test("the topic feed rejects an invalid query", async () => {
	signInAs(null)
	stubRedisClient()
	stubConnectionPool()
	const topicFeedResponse = await apiRoute.request("/api/topic-feed?trending=yes")
	expect(topicFeedResponse.status).toBe(400)
})

// the NUL byte check runs before every moved route
test("a url with a NUL byte is rejected on every moved path", async () => {
	// each moved route, its query or its path holding a NUL byte
	const nulPaths = [
		"/api/unsubscribe?token=a%00b",
		"/api/rooms?sharedMembers=1%00",
		"/api/rooms/mention-count?x=%00",
		"/api/topic-feed?tags=a%00b",
		"/api/topics/a%00b/preview.png",
		"/api/profiles/a%00b/preview.png",
		"/api/teams/a%00b/preview.png",
		"/api/invites/a%00b/preview.png",
	]

	// every one is rejected
	for (const nulPath of nulPaths) {
		expect((await apiRoute.request(nulPath)).status).toBe(400)
	}
})
