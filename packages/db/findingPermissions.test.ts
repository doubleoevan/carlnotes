import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { isTopicFindingVisible, loadVisibleNotificationFindings } from "./findingPermissions"
import { db } from "./index"
import * as personalSourcesAuthority from "./personalSourcesAuthority"
import * as quotas from "./quotas"
import * as topicPermissions from "./topicPermissions"
import * as topicSubscriptions from "./topicSubscriptions"

// a Finding on another user's Topic, with one joinedQuery row for the Finding's Topic lookup
function stubFindingTopic(visibility: "private" | "invite"): void {
	const topic = { id: "topic-1", ownerId: "owner-1", visibility, teamId: null, scanStartedAt: new Date() }
	const joinedQuery = { innerJoin: () => joinedQuery, where: () => joinedQuery, limit: async () => [topic] }
	spyOn(db, "select").mockReturnValue({ from: () => joinedQuery } as never)
	spyOn(topicPermissions, "toTopicRole").mockResolvedValue(null)
}

// the user's admin role and whether the Topic has Personal sources left to convert
function stubAccess({ isAdmin, hasPersonalSources = false }: { isAdmin: boolean; hasPersonalSources?: boolean }): void {
	spyOn(quotas, "loadUserAccess").mockResolvedValue({ isAdmin } as never)
	spyOn(personalSourcesAuthority, "hasUnconvertedPersonalSources").mockResolvedValue(hasPersonalSources)
}

afterEach(() => {
	mock.restore()
})

test("an admin sees a Finding on a private Topic", async () => {
	stubFindingTopic("private")
	stubAccess({ isAdmin: true })
	expect(await isTopicFindingVisible("admin-1", "finding-1")).toBe(true)
})

test("an admin sees no Finding on a private Topic with Personal sources left to convert", async () => {
	stubFindingTopic("private")
	stubAccess({ isAdmin: true, hasPersonalSources: true })
	expect(await isTopicFindingVisible("admin-1", "finding-1")).toBe(false)
})

test("a team member sees no Finding on a private Topic with Personal sources left to convert, and the owner does", async () => {
	stubFindingTopic("private")
	stubAccess({ isAdmin: false, hasPersonalSources: true })
	spyOn(topicPermissions, "toTopicRole").mockResolvedValue("member" as never)
	expect(await isTopicFindingVisible("member-1", "finding-1")).toBe(false)
	expect(await isTopicFindingVisible("owner-1", "finding-1")).toBe(true)
})

test("a user without a role sees no Finding on a private Topic", async () => {
	stubFindingTopic("private")
	stubAccess({ isAdmin: false })
	expect(await isTopicFindingVisible("user-1", "finding-1")).toBe(false)
})

test("a visitor sees no Finding on a private Topic", async () => {
	stubFindingTopic("private")
	stubAccess({ isAdmin: true })
	expect(await isTopicFindingVisible(null, "finding-1")).toBe(false)
})

test("an admin sees a Finding on an invite Topic before any subscription", async () => {
	stubFindingTopic("invite")
	spyOn(topicSubscriptions, "subscriptionActivatedAt").mockResolvedValue(null)
	stubAccess({ isAdmin: true })
	expect(await isTopicFindingVisible("admin-1", "finding-1")).toBe(true)
})

// one Finding on each kind of Topic, each scanned at the same time
const SCAN_STARTED_AT = new Date("2026-11-01T00:00:00.000Z")
const FINDING_TOPICS = (["public", "invite", "private"] as const).map((visibility) => ({
	findingId: `${visibility}-finding`,
	id: `${visibility}-topic`,
	ownerId: "owner-1",
	visibility,
	teamId: null,
	scanStartedAt: SCAN_STARTED_AT,
}))

// the reads of many Findings at once: the Topics the user has a role on, the Topics with Personal sources left to
// convert, and when the user's subscription to the invite Topic activated
function stubManyFindings(accessRows: {
	userId?: string
	isAdmin?: boolean
	roleTopicIds?: string[]
	unconvertedTopicIds?: string[]
	subscriptionActivatedAt?: Date
}): void {
	// Return the role and subscription on the same row as each Finding.
	const joinedQuery = {
		innerJoin: () => joinedQuery,
		where: () => joinedQuery,
		leftJoin: async () =>
			FINDING_TOPICS.map((topic) => ({
				...topic,
				hasRole: accessRows.roleTopicIds?.includes(topic.id) ?? false,
				activatedAt: topic.visibility === "invite" ? (accessRows.subscriptionActivatedAt ?? null) : null,
				role: accessRows.isAdmin ? "admin" : "user",
				userId: accessRows.userId ?? "user-1",
			})),
	}
	spyOn(db, "select").mockReturnValue({ from: () => joinedQuery } as never)
	// Supply only the private Topics awaiting conversion.
	spyOn(personalSourcesAuthority, "loadUnconvertedPersonalSourcesTopicIds").mockResolvedValue(
		new Set(accessRows.unconvertedTopicIds),
	)
}

// the Findings of the three Topics that a user sees, by visibility
async function loadVisibleFindings(userId: string): Promise<string[]> {
	const targets = FINDING_TOPICS.map(({ findingId }) => ({ userId, targetId: findingId }))
	return (await loadVisibleNotificationFindings(targets)).map(({ targetId }) => targetId.split("-")[0] ?? "")
}

test("a read of many Findings applies the same rules as a read of one: a role, a subscription's start, an admin, and Personal sources", async () => {
	// a stranger sees the public Topic's Finding alone, and a subscriber the ones scanned after the subscription began
	stubAccess({ isAdmin: false })
	stubManyFindings({})
	expect(await loadVisibleFindings("user-1")).toEqual(["public"])
	stubManyFindings({ subscriptionActivatedAt: new Date(SCAN_STARTED_AT.getTime() - 1) })
	expect(await loadVisibleFindings("user-1")).toEqual(["public", "invite"])
	stubManyFindings({ subscriptionActivatedAt: new Date(SCAN_STARTED_AT.getTime() + 1) })
	expect(await loadVisibleFindings("user-1")).toEqual(["public"])

	// a team member sees a private Topic's Finding unless Personal sources are left to convert, and the owner always does
	stubManyFindings({ userId: "member-1", roleTopicIds: ["private-topic"] })
	expect(await loadVisibleFindings("member-1")).toEqual(["public", "private"])
	stubManyFindings({ userId: "member-1", roleTopicIds: ["private-topic"], unconvertedTopicIds: ["private-topic"] })
	expect(await loadVisibleFindings("member-1")).toEqual(["public"])
	stubManyFindings({ userId: "owner-1", roleTopicIds: ["private-topic"], unconvertedTopicIds: ["private-topic"] })
	expect(await loadVisibleFindings("owner-1")).toEqual(["public", "private"])

	// an admin sees every Finding but one of a private Topic with Personal sources left to convert
	stubManyFindings({ isAdmin: true, userId: "admin-1" })
	expect(await loadVisibleFindings("admin-1")).toEqual(["public", "invite", "private"])
	stubManyFindings({ isAdmin: true, userId: "admin-1", unconvertedTopicIds: ["private-topic"] })
	expect(await loadVisibleFindings("admin-1")).toEqual(["public", "invite"])
})
