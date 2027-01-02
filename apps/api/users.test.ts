// account tests: a response time that owned topics leave flat, a solo team's close, the pages and the old session cookie
// a close clears, and the daily notifications email's switch

import { expect, spyOn, test } from "bun:test"
import { type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { stubRedisClient } from "@carlnotes/db/redisClientStub"
import * as sessions from "@carlnotes/db/sessions"
import * as store from "@carlnotes/db/store"
import { toVisitorDashboardPageKey, toVisitorProfilePageKey } from "@carlnotes/db/visitorPageCaches"
import * as topicDeletion from "@carlnotes/pipeline/topicDeletion"
import { TEST_ANALYTICS_PROPERTIES } from "./analyticsTestFixtures"
import { auth } from "./auth"
import { stubEdgePurge, toPurgedTags } from "./edgePurgeTestFixtures"
import * as teamDeletion from "./team/deleteTeam"
import { toJsonRequest, toSignedInApp } from "./testSession"
import * as apiTopicDeletion from "./topic/deleteTopic"
import { startAccountClose, usersRoute } from "./users"
import { registerUsersTestHooks, stubAccountCloseStart, toClosingUserRows } from "./usersTestFixtures"

// put back what each test stubs, and take each close start's lease at once
registerUsersTestHooks()

// how long a stubbed topic delete and a stubbed group of object deletes take
const TOPIC_DELETE_DELAY_MS = 25
const OBJECT_DELETE_DELAY_MS = 50

// the time a user's own close takes to respond while the account owns this many topics
async function toCloseResponseMs(ownedTopicCount: number): Promise<number> {
	// the owned topics, and the user row
	const ownedTopicRows = Array.from({ length: ownedTopicCount }, (_, index) => [`topic-${index}`, "user-1"])
	stubConnectionPool((sentQuery) =>
		sentQuery.text.includes('from "topics"') ? ownedTopicRows : toClosingUserRows(sentQuery),
	)

	// time the response
	const startedAt = performance.now()
	const closeResponse = await toSignedInApp(usersRoute, "user-1").request("/users/me", { method: "DELETE" })
	expect(closeResponse.status).toBe(202)
	return performance.now() - startedAt
}

// the request deletes no topic, so 100 owned topics respond as fast as 4
test("a close responds in the same time however many topics the account owns", async () => {
	// no configured Redis, and a start that succeeds
	delete Bun.env.REDIS_URL
	spyOn(sessions, "revokeUserSessions").mockResolvedValue(true)
	stubAccountCloseStart()

	// topic and object deletes that each take a fixed time
	const toDelay = (delayMs: number) => () => Bun.sleep(delayMs)
	const deleteTopicSpy = spyOn(apiTopicDeletion, "deleteTopic").mockImplementation(async () => {
		await Bun.sleep(TOPIC_DELETE_DELAY_MS)
		return true
	})
	const deleteAllowedTopicSpy = spyOn(topicDeletion, "deleteAllowedTopic").mockImplementation(
		toDelay(TOPIC_DELETE_DELAY_MS),
	)
	spyOn(store, "deleteStoredObjects").mockImplementation(toDelay(OBJECT_DELETE_DELAY_MS))

	// 4, 20, and 100 owned topics take the same time, well under the cost of one group of four
	const responseMsByTopicCount = [await toCloseResponseMs(4), await toCloseResponseMs(20), await toCloseResponseMs(100)]
	const oneGroupMs = 4 * TOPIC_DELETE_DELAY_MS + OBJECT_DELETE_DELAY_MS
	expect(Math.max(...responseMsByTopicCount) - Math.min(...responseMsByTopicCount)).toBeLessThan(oneGroupMs)
	expect(deleteTopicSpy).not.toHaveBeenCalled()
	expect(deleteAllowedTopicSpy).not.toHaveBeenCalled()
})

// the inserts that record object keys as pending among the sent queries
function toPendingObjectDeletionInserts(sentQueries: SentQuery[]): SentQuery[] {
	return sentQueries.filter(({ text }) => text.startsWith('insert into "pending_object_deletions"'))
}

test("account closure locks, deletes and purges each sole-leader page once", async () => {
	delete Bun.env.REDIS_URL
	spyOn(sessions, "revokeUserSessions").mockResolvedValue(true)
	stubAccountCloseStart()
	const purge = spyOn(teamDeletion, "purgeDeletedTeamsAtEdge").mockResolvedValue()
	const first = Array.from({ length: 500 }, (_, index) => [String(1000 + index)])
	let pages = 0
	// Simulate a survivor on the first page and a final solo team.
	const queries = stubConnectionPool((query) => {
		if (query.text.includes("having")) {
			return ++pages === 1 ? first : [["1500"]]
		}
		if (query.text.includes('from "teams"') && query.text.endsWith("for update")) {
			return pages === 1 ? first : [["1500"]]
		}
		// Keep the team whose successor was promoted.
		if (query.text.startsWith('update "team_members"') && pages === 1) {
			return [["1001"]]
		}
		return toClosingUserRows(query)
	})
	// Verify bounded deletes and continuation past the entire first page.
	expect(await startAccountClose("user-1", "user-1", TEST_ANALYTICS_PROPERTIES)).toBe("started")
	expect(queries.filter((q) => q.text.includes("having")).at(1)?.values).toContain("1499")
	expect(queries.filter((q) => q.text.startsWith('delete from "teams"'))).toHaveLength(2)
	expect(purge.mock.calls.map(([ids]) => ids.length)).toEqual([499, 1])
	expect(purge.mock.calls[0]?.[0]).not.toContain("1001")
})

// a team the user led alone is deleted with the request, its chat room attachment and avatar keys recorded in the
// deleting transaction for the sweep to delete, and its avatar and Team Dashboard purged from the edge
test("a close deletes a solo team with its chat room attachments and avatar", async () => {
	// the purge on, no configured Redis, a user leading one team alone, and the console quiet
	delete Bun.env.REDIS_URL
	spyOn(sessions, "revokeUserSessions").mockResolvedValue(false)
	const fetchSpy = stubEdgePurge()
	stubAccountCloseStart()
	spyOn(console, "error").mockImplementation(() => {})
	const deleteStoredObjectsSpy = spyOn(store, "deleteStoredObjects").mockResolvedValue(undefined)
	const sentQueries = stubConnectionPool(({ text }) => {
		// the only-leader read names the team, and the next-leader read finds nobody
		if (text.includes('from "team_members"') && text.includes("having")) {
			return [["team-1"]]
		}

		// Lock the sole leader's team before reserving deletion.
		if (text.includes('from "teams"') && text.includes("for update")) {
			return [["team-1"]]
		}

		// the chat room attachment delete and the team delete return their keys
		if (text.startsWith('delete from "room_attachments"')) {
			return [["topics/t1/room-attachments/r1/notes.pdf"]]
		}
		if (text.startsWith('delete from "teams"')) {
			return [["avatars/teams/team-1/9c1b.webp"]]
		}
		return toClosingUserRows({ text })
	})

	// the close starts, and both keys are recorded without a wait on the bucket
	expect(await startAccountClose("user-1", "user-1", TEST_ANALYTICS_PROPERTIES)).toBe("started")
	const pendingObjectDeletionInserts = toPendingObjectDeletionInserts(sentQueries)
	expect(pendingObjectDeletionInserts.flatMap(({ values }) => values)).toEqual(
		expect.arrayContaining(["topics/t1/room-attachments/r1/notes.pdf", "avatars/teams/team-1/9c1b.webp"]),
	)
	expect(deleteStoredObjectsSpy).not.toHaveBeenCalled()

	// the team's avatar and Team Dashboard leave the edge
	expect(toPurgedTags(fetchSpy)).toEqual(
		expect.arrayContaining(["dashboard:teamDashboard:team-1", "team-avatar:team-1"]),
	)
})

// a close clears the visitor copies of the account's profile and Dashboards in the request, and purges them and the
// avatar at the edge
test("a close clears the visitor copies of the profile and Dashboards and purges them at the edge", async () => {
	// the purge on, no configured Redis url, a start that succeeds, and the account's user row
	delete Bun.env.REDIS_URL
	spyOn(sessions, "revokeUserSessions").mockResolvedValue(true)
	const fetchSpy = stubEdgePurge()
	stubAccountCloseStart()
	stubConnectionPool(toClosingUserRows)

	// a Redis that holds the visitor copies of the profile and both Dashboards
	const visitorPageKeys = [
		toVisitorProfilePageKey("user-1"),
		toVisitorDashboardPageKey({ dashboardKind: "topicDashboard", subjectId: "user-1" }),
		toVisitorDashboardPageKey({ dashboardKind: "podcastDashboard", subjectId: "user-1" }),
	]
	const storedValueByKey = stubRedisClient(new Map(visitorPageKeys.map((visitorPageKey) => [visitorPageKey, "{}"])))

	// the close starts with every copy gone, and the edge drops the pages and the avatar
	expect(await startAccountClose("user-1", "user-1", TEST_ANALYTICS_PROPERTIES)).toBe("started")
	expect(visitorPageKeys.filter((visitorPageKey) => storedValueByKey.has(visitorPageKey))).toEqual([])
	expect(toPurgedTags(fetchSpy)).toEqual(
		expect.arrayContaining([
			"profile:user-1",
			"dashboard:topicDashboard:user-1",
			"dashboard:podcastDashboard:user-1",
			"user-avatar:user-1",
		]),
	)
})

// the token of the session that the old cookie names
const OLD_SESSION_TOKEN = "session-token-1"

// the old cookie, signed with the auth secret as Better Auth signs a session cookie
async function toOldSessionCookie(): Promise<string> {
	// an HMAC key from the auth secret
	const { secret } = await auth.$context
	const signingKey = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	)

	// the token and its signature, encoded as the cookie's value
	const sessionTokenSignature = await crypto.subtle.sign(
		"HMAC",
		signingKey,
		new TextEncoder().encode(OLD_SESSION_TOKEN),
	)
	const signedToken = `${OLD_SESSION_TOKEN}.${Buffer.from(sessionTokenSignature).toString("base64")}`
	return `better-auth.session_token=${encodeURIComponent(signedToken)}`
}

// the Redis copy of the old session, as Better Auth stores it
function toOldSessionCopy(): string {
	const now = new Date()
	return JSON.stringify({
		session: {
			id: "session-1",
			token: OLD_SESSION_TOKEN,
			userId: "user-1",
			expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
			createdAt: now,
			updatedAt: now,
		},
		user: {
			id: "user-1",
			email: "user-1@example.com",
			name: "user-1",
			emailVerified: true,
			createdAt: now,
			updatedAt: now,
		},
	})
}

// the session cookie an account's browser still holds resolves to nobody on the first request after its close is
// accepted, with no cached copy left to read
test("the old session cookie of an account whose close was accepted resolves to nobody", async () => {
	// no configured Redis url, a start that succeeds, and a Redis that holds the old session
	delete Bun.env.REDIS_URL
	stubAccountCloseStart()
	stubRedisClient(new Map([[OLD_SESSION_TOKEN, toOldSessionCopy()]]))

	// Postgres holds the old session's token until the close deletes the account's sessions
	let isSessionDeleted = false
	stubConnectionPool((sentQuery) => {
		// the close's delete of the account's sessions
		if (sentQuery.text.startsWith('delete from "sessions"')) {
			isSessionDeleted = true
		}

		// the account's session tokens, then no session once the delete has run
		if (sentQuery.text.startsWith('select "token" from "sessions"')) {
			return isSessionDeleted ? [] : [[OLD_SESSION_TOKEN]]
		}
		return toClosingUserRows(sentQuery)
	})

	// the old cookie resolves to the user before the close
	const headers = new Headers({ cookie: await toOldSessionCookie() })
	expect((await auth.api.getSession({ headers }))?.user.id).toBe("user-1")

	// the close is accepted, and the same cookie resolves to nobody on the next request
	const closeResponse = await toSignedInApp(usersRoute, "user-1").request("/users/me", { method: "DELETE" })
	expect(closeResponse.status).toBe(202)
	expect(await auth.api.getSession({ headers })).toBeNull()
})

// the switch saves its one column to the row and rewrites the sessions, and a visitor's request writes nothing
test("the notifications email switch saves to the user's row and refreshes the sessions", async () => {
	const refreshSessionUserSpy = spyOn(sessions, "refreshSessionUser").mockResolvedValue()
	const sentQueries = stubConnectionPool(() => [])
	const response = await toSignedInApp(usersRoute, "user-1").request(
		"/users/me/notifications-email",
		toJsonRequest({ isEnabled: false }),
	)
	expect(response.status).toBe(200)

	// the one column is written for this user alone
	const updateQuery = sentQueries.find((sentQuery) => sentQuery.text.startsWith('update "users"'))
	expect(updateQuery?.text).toContain('"is_notifications_email_enabled" = $1')
	expect(updateQuery?.values?.[0]).toBe(false)
	expect(updateQuery?.values?.at(-1)).toBe("user-1")
	expect(refreshSessionUserSpy).toHaveBeenCalledWith("user-1")

	// a visitor is rejected before any query
	sentQueries.length = 0
	const visitorResponse = await usersRoute.request("/users/me/notifications-email", toJsonRequest({ isEnabled: true }))
	expect(visitorResponse.status).toBe(401)
	expect(sentQueries).toHaveLength(0)
})
