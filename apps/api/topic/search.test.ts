// topic reader tests: the view rules in the statement for a visitor, a user, and an admin, the escaped wildcard, a
// signed-in user's subscriptions, and each kind of Topic apart from the rest
import { afterEach, expect, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { searchTopics } from "./search"

// put the pool back after each test
afterEach(restoreConnectionPool)

// a visitor's search names only a public topic with enough findings, and never an owner, a team, or an invite
test("a visitor searches public topics with enough findings alone", async () => {
	// one search, with the statement recorded
	const sentQueries = stubConnectionPool()
	expect(await searchTopics({ userId: null, isAdmin: false, query: "Agents", limit: 50, topicKind: "topic" })).toEqual(
		[],
	)
	const statementText = sentQueries[0]?.text ?? ""

	// the name match and the shown-findings count, and none of a user's rules
	expect(statementText).toContain('lower("topics"."name") like $1')
	expect(statementText).toContain('(select count(*) from (select 1 from "findings"')
	expect(statementText).toMatch(/'down' limit \$\d+\) as "shown_findings"\) >= \$\d+/)
	expect(statementText).not.toContain('"owner_id" = $')
	expect(statementText).not.toContain('"team_members"')
	expect(statementText).not.toContain('"invites"')
	expect(sentQueries[0]?.values).toEqual(["%agents%", "topic", "public", "inspection", 3, 3, 50])
})

// a user's search also names their own topics, their teams' topics, and the invite topics they are invited to or
// subscribed to, before the limit
test("a user searches the topics the view rules allow, before the limit", async () => {
	// one search as a user
	const sentQueries = stubConnectionPool()
	expect(
		await searchTopics({ userId: "user-1", isAdmin: false, query: "Agents", limit: 50, topicKind: "topic" }),
	).toEqual([])
	const statement = sentQueries[0]?.text ?? ""

	// the owner, team, invite, and subscription rules in the one statement
	expect(statement).toContain('"topics"."owner_id" = $')
	expect(statement).toContain('"team_members"')
	expect(statement).toContain('"team_topics"')
	expect(statement).toContain('"invites"')
	expect(statement).toContain('"subscriptions"')
	expect(statement).toContain('"email_verified" = $')

	// the limit after the rules, and the invite visibility among the values
	expect(statement).toMatch(/order by length\("topics"\."name"\), "topics"\."id" limit \$\d+$/)
	expect(sentQueries[0]?.values).toContain("invite")
})

// an admin finds every topic that isn't an Inspection. for an Inspection an admin needs the same rights as any user
test("an admin searches every topic, and an Inspection only under the view rules", async () => {
	const sentQueries = stubConnectionPool()
	await searchTopics({ userId: "admin-1", isAdmin: true, query: "Agents", limit: 50, topicKind: "topic" })
	expect(sentQueries[0]?.text).toContain('and ("topics"."topic_kind" in ($3, $4, $5) or (((')
	expect(sentQueries[0]?.values.slice(1, 7)).toEqual(["topic", "topic", "skill", "releases", "admin-1", "admin-1"])
})

// the typed characters never act as wildcards
test("a wildcard is escaped", async () => {
	const sentQueries = stubConnectionPool()
	await searchTopics({ userId: null, isAdmin: false, query: "100%", limit: 50, topicKind: "topic" })
	expect(sentQueries[0]?.values[0]).toBe("%100\\%%")
})

// a signed-in user's rows say which topics they subscribe to, and a visitor's say nothing
test("a user's topic rows say whether they subscribe to each topic", async () => {
	// two matching topics, and a subscription to the first
	const createdAt = "2026-01-01T00:00:00Z"
	const topicRows = [
		["topic-1", "Agents", "topic", null, null, "user-2", "public", null, createdAt, 7, 3],
		["topic-2", "Agents at work", "topic", null, null, "user-2", "public", null, createdAt, 2, 0],
	]
	stubConnectionPool(({ text }) => {
		if (text.includes('from "topics"')) {
			return topicRows
		}
		return text.includes('from "subscriptions"') ? [["topic-1"]] : []
	})

	// the user subscribes to the first topic only, and a visitor's rows leave the subscription out
	const userRows = await searchTopics({
		userId: "user-1",
		isAdmin: false,
		query: "agents",
		limit: 50,
		topicKind: "topic",
	})
	expect(userRows.map((topicSearchRow) => topicSearchRow.isSubscribed)).toEqual([true, false])
	expect(userRows[0]).toEqual(
		expect.objectContaining({
			kind: "topic",
			name: "Agents",
			path: "/topics/topic-1/agents",
			count: 7,
			subscriberCount: 3,
		}),
	)
	const visitorRows = await searchTopics({
		userId: null,
		isAdmin: false,
		query: "agents",
		limit: 50,
		topicKind: "topic",
	})
	expect(visitorRows.map((topicSearchRow) => topicSearchRow.isSubscribed)).toEqual([null, null])
})

// a search reads the Topics of the one kind it names, and an inspection Topic's row has its inspection kind
test("each kind of Topic is searched apart from the rest", async () => {
	// the statement of every kind but the Inspections names the kind among its values
	for (const topicKind of ["topic", "skill", "releases"] as const) {
		const topicQueries = stubConnectionPool()
		await searchTopics({ userId: null, isAdmin: true, query: "agents", limit: 50, topicKind })
		expect(topicQueries[0]?.text).toContain('"topics"."topic_kind" = $2')
		expect(topicQueries[0]?.values[1]).toBe(topicKind)
		restoreConnectionPool()
	}

	// the Inspections' statement, and its row's inspection kind
	const createdAt = "2026-01-01T00:00:00Z"
	const inspectionRow = [
		"topic-3",
		"Agents Performance",
		"inspection",
		"performance",
		null,
		"user-2",
		"public",
		null,
		createdAt,
		1,
		0,
	]
	const inspectionQueries = stubConnectionPool(({ text }) => (text.includes('from "topics"') ? [inspectionRow] : []))
	const inspectionRows = await searchTopics({
		userId: null,
		isAdmin: true,
		query: "agents",
		limit: 50,
		topicKind: "inspection",
	})
	expect(inspectionQueries[0]?.values[1]).toBe("inspection")
	expect(inspectionRows[0]?.topic).toMatchObject({ topicKind: "inspection", inspectionKind: "performance" })
})

test("Skills are selected before limiting results", async () => {
	const queries = stubConnectionPool()
	await searchTopics({ userId: null, isAdmin: false, query: "hono", limit: 2, topicKind: "skill" })
	expect(queries[0]?.values).toContain("skill")
	expect(queries[0]?.text).not.toContain("->>")
})

test("look up a Skill only by its entire registry identity", async () => {
	const queries = stubConnectionPool()
	for (const query of ["pypi:Demo_Foo", "go:example.org/App/v3", "maven:org.demo:api", "npm:demo-foo"]) {
		await searchTopics({ userId: null, isAdmin: true, query, limit: 2, topicKind: "skill" })
	}
	// Use the indexed package key for a qualified search.
	expect(queries.map((query) => query.values.slice(0, 2))).toEqual([
		["pypi:demo-foo", "skill"],
		["go:example.org/App/v3", "skill"],
		["maven:org.demo:api", "skill"],
		["demo-foo", "skill"],
	])
	for (const query of queries) {
		expect(query.text).toContain('from "package_skills"')
		expect(query.text).toContain('"package_skills"."name" = $1')
		expect(query.text).not.toContain(" like ")
	}
})
