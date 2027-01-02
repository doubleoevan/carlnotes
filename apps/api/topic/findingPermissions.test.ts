// a topic's batched finding permissions: two reads however many topics, none for a visitor, and the rate and bookmark rules
import { afterEach, expect, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool, toSelectionRow } from "@carlnotes/db/connectionPoolStub"
import { userAccessColumns } from "@carlnotes/db/quotas"
import { canRateTopic, loadTopicFindingPermissions } from "./findingPermissions"

// put the connection pool's own query back after each test
afterEach(restoreConnectionPool)

// three topics: one the user has a role on, a public one they subscribe to, and a private one they subscribe to
const TOPIC_ROWS = [
	{ id: "topic-role", visibility: "private", topicKind: "topic" },
	{ id: "topic-subscribed", visibility: "public", topicKind: "topic" },
	{ id: "topic-private-subscribed", visibility: "private", topicKind: "topic" },
] as const

test("a visitor may rate and bookmark nothing, and nothing is read", async () => {
	const sentQueries = stubConnectionPool()
	const topicFindingPermissions = await loadTopicFindingPermissions(null, [...TOPIC_ROWS])
	expect(
		[...topicFindingPermissions.values()].every(
			(findingPermissions) => !findingPermissions.canRate && !findingPermissions.canBookmark,
		),
	).toBe(true)
	expect(sentQueries).toHaveLength(0)
})

test("a role allows both, and a subscription allows rating on a topic whose subscribers may rate", async () => {
	// the role read returns the first topic, and the subscription read the other two
	const sentQueries = stubConnectionPool(({ text }) =>
		text.includes('from "subscriptions"') ? [["topic-subscribed"], ["topic-private-subscribed"]] : [["topic-role"]],
	)
	const topicFindingPermissions = await loadTopicFindingPermissions("user-1", [...TOPIC_ROWS])

	// one read for the roles and one for the subscriptions, however many topics
	expect(sentQueries).toHaveLength(2)
	expect(Object.fromEntries(topicFindingPermissions)).toEqual({
		"topic-role": { canRate: true, canBookmark: true },
		"topic-subscribed": { canRate: true, canBookmark: false },
		"topic-private-subscribed": { canRate: false, canBookmark: false },
	})
})

test("only an admin rates the Releases Topic, and no owner, leader or follower does", async () => {
	// every read of a team role or a subscription allows the rating, so only the account's role can refuse it
	let accountRole = "user"
	stubConnectionPool(({ text }) => {
		if (text.includes('from "users"')) {
			return [toSelectionRow(userAccessColumns, { role: accountRole })]
		}
		return text.startsWith('select "role"') ? [["leader"]] : [["topic-releases"]]
	})
	const releasesTopic = {
		id: "topic-releases",
		ownerId: "owner-1",
		teamId: "team-1",
		visibility: "public",
		topicKind: "releases",
	} as const
	expect(await canRateTopic("owner-1", releasesTopic)).toBe(false)
	expect(await canRateTopic("leader-1", releasesTopic)).toBe(false)
	const leaderFindingPermissions = await loadTopicFindingPermissions("leader-1", [releasesTopic])
	expect(leaderFindingPermissions.get("topic-releases")).toEqual({ canRate: false, canBookmark: true })

	// the same reads let a leader rate an ordinary Topic and a Skill
	for (const topicKind of ["topic", "skill"] as const) {
		expect(await canRateTopic("leader-1", { ...releasesTopic, topicKind })).toBe(true)
	}

	// an admin may rate the Releases Topic, and a visitor may not
	accountRole = "admin"
	expect(await canRateTopic("admin-1", releasesTopic)).toBe(true)
	const adminFindingPermissions = await loadTopicFindingPermissions("admin-1", [releasesTopic])
	expect(adminFindingPermissions.get("topic-releases")?.canRate).toBe(true)
	expect(await canRateTopic(null, releasesTopic)).toBe(false)
})
