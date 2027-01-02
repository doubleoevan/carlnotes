// team membership tests: the subscriptions a leaving or deleting member keeps on the team's topics, and the visitor
// page copies a membership change clears
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { db } from "@carlnotes/db"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { toVisitorProfilePageKey, toVisitorTeamPageKey } from "@carlnotes/db/visitorPageCaches"
import * as analytics from "@carlnotes/server/analytics"
import { joinTeam, removeTeamMember, setTeamMemberRole } from "./members"
import { deactivateTeamTopicSubscriptions, subscribeActiveMembers } from "./teamSubscriptions"

// put the connection pool's own query and the Redis client back after each test
afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
	mock.restore()
})

// the team's page and the member's profile list the member's role
test("a leader's role change for a member clears the team's page copy and the member's profile copy", async () => {
	// every membership read finds a leader, so the acting leader may change the role and the team keeps a leader
	stubConnectionPool(({ text }) => (text.startsWith("select") ? [["leader"]] : []))
	const storedValueByKey = stubRedisClient()
	storedValueByKey.set(toVisitorTeamPageKey("team-1"), "{}")
	storedValueByKey.set(toVisitorProfilePageKey("member-1"), "{}")
	storedValueByKey.set(toVisitorTeamPageKey("team-2"), "{}")

	// the copies that show the membership go, and another team's stays
	expect(await setTeamMemberRole("leader-1", "team-1", "member-1", "leader")).toBe("saved")
	expect([...storedValueByKey.keys()]).toEqual([toVisitorTeamPageKey("team-2")])
})

test("a failed shared Topic batch reports none of the earlier subscriptions", async () => {
	// Set up a Team with one owned and one shared Topic.
	const events = spyOn(analytics, "trackEvent").mockImplementation(() => {})
	let writes = 0
	// Allow the join under the locked Team row.
	stubConnectionPool(({ text }) => {
		if (text.includes('inner join "users"')) {
			return [["plus", "user"]]
		}
		if (text.includes('from "teams"')) {
			return [["team-1"]]
		}

		// Only the Topic page reads select frequency.
		if (text.startsWith("select") && text.includes('"frequency"')) {
			expect(text).toContain(" limit ")
			return [[text.includes('from "topics"') ? "owned" : "shared", "weekly"]]
		}

		// Fail the share's write and preserve the original error path.
		if (text.startsWith('insert into "subscriptions"')) {
			if (++writes === 2) {
				throw new Error("failed share")
			}
			return [["owned", "reader"]]
		}
		return []
	})
	// Check the event queue after the failed transaction.
	await expect(joinTeam("reader", "team-1", null)).rejects.toThrow()
	expect(writes).toBe(2)
	expect(events).not.toHaveBeenCalled()
})

test("attaching a Topic pages active members and recounts once", async () => {
	// Keep the final member of the first page out of RETURNING.
	const events = spyOn(analytics, "trackEvent").mockImplementation(() => {})
	const members = Array.from({ length: 500 }, (_, i) => [`member-${i}`])
	let reads = 0
	const queries = stubConnectionPool(({ text, values }) => {
		if (text.includes('from "team_members"')) {
			expect(values.at(-1)).toBe(500)
			return ++reads === 1 ? members : [["last"]]
		}

		// Each write activates just one member.
		if (text.startsWith('insert into "subscriptions"')) {
			return [["topic-1", reads === 1 ? "member-1" : "last"]]
		}
		return []
	})
	await db.transaction((tx) => subscribeActiveMembers(tx, "team-1", { id: "topic-1", frequency: "weekly" }))

	// Continue by membership, independent of the upsert results.
	expect(queries.filter((query) => query.text.includes('from "team_members"'))[1]?.values).toContain("member-499")
	expect(queries.filter((query) => query.text.startsWith('update "topics"'))).toHaveLength(1)
	expect(events.mock.calls.map((call) => call[1])).toEqual(["member-1", "last"])
})

// the topic read returns the team's one owned topic, and every other query returns no rows
test("deactivateTeamTopicSubscriptions leaves out the topics the member owns themself", async () => {
	const sentQueries = stubConnectionPool(({ text }) =>
		text.startsWith("select") && text.includes('from "topics"') ? [["topic-1", "weekly"]] : [],
	)
	await db.transaction((transaction) => deactivateTeamTopicSubscriptions(transaction, ["team-1"], ["owner-1"]))

	// the deactivation leaves out the member's own topics, beside the ones their other teams reach or own
	const deactivation = sentQueries.find(({ text }) => text.startsWith('update "subscriptions"'))
	expect(deactivation?.text).toContain('"topics"."owner_id" = $')
	expect(deactivation?.values).toContain("owner-1")
})

// the member's own news showed the team's topics, which the removal stops delivering to them
test("a member who leaves a team has their own news cleared", async () => {
	// every membership read finds a plain member, who may remove themself
	stubConnectionPool(({ text }) => (text.startsWith("select") ? [["member"]] : []))
	const storedValueByKey = stubRedisClient()
	storedValueByKey.set("own-news:member-1:week", "{}")
	storedValueByKey.set("own-news:member-2:week", "{}")

	// the leaving member's own news goes, and another member's stays
	expect(await removeTeamMember("member-1", "team-1", "member-1")).toBe("removed")
	expect([...storedValueByKey.keys()]).toEqual(["own-news:member-2:week"])
})
