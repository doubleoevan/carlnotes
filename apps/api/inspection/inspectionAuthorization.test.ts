// the gate tests of an inspection: who may offer it to another account, invite to it, create and start one, read a Fix
// Prompt, and update an Inspection Finding
import { afterEach, expect, test } from "bun:test"
import { topicKinds } from "@carlnotes/contracts/enums"
import { type Capability, isAllowed } from "@carlnotes/db/authorization"
import {
	ADMIN_USER_ACCESS_ROW,
	FREE_USER_ACCESS_ROW,
	restoreConnectionPool,
	stubConnectionPool,
	toAccessRows,
} from "@carlnotes/db/connectionPoolStub"

// put the connection pool's own query back after each test
afterEach(restoreConnectionPool)

// offering a topic to another account takes the admin role, its ownership, and a kind that can be transferred
test("only an admin who owns an inspection may offer it to another account", async () => {
	// admin-1 is an admin, leader-1 leads the team that owns the topic, and everyone but admin-1 is a free user
	stubConnectionPool(({ text, values }) => {
		if (text.includes('from "team_members"')) {
			return [
				["leader-1", "leader"],
				["admin-1", "leader"],
			]
		}
		return toAccessRows(values)
	})
	const inspectionTopic = {
		id: "topic-1",
		ownerId: "admin-1",
		visibility: "invite",
		teamId: "team-1",
		topicKind: "inspection",
	} as const
	expect(await isAllowed("admin-1", "topic:transfer", inspectionTopic)).toBe(true)

	// a leader of the owning team, a follower, and a visitor may not
	for (const userId of ["leader-1", "follower-1", null]) {
		expect(await isAllowed(userId, "topic:transfer", inspectionTopic)).toBe(false)
	}

	// an owner without the admin role may not, and neither may an admin who doesn't own the topic
	const otherOwnerTopic = { ...inspectionTopic, ownerId: "owner-1" } as const
	expect(await isAllowed("owner-1", "topic:transfer", otherOwnerTopic)).toBe(false)
	expect(await isAllowed("admin-1", "topic:transfer", otherOwnerTopic)).toBe(false)

	// no other kind of topic can be offered, and the gate refuses a check without a topic
	const otherTopicKinds = topicKinds.filter((topicKind) => topicKind !== "inspection")
	for (const topicKind of otherTopicKinds) {
		expect(await isAllowed("admin-1", "topic:transfer", { ...inspectionTopic, topicKind })).toBe(false)
	}
	expect(await isAllowed("admin-1", "topic:transfer")).toBe(false)
})

// an invite opens the inspection, so only an admin who can already open it may send one
test("an admin invites to an inspection only if they can open it", async () => {
	// admin-2 follows the inspection, and admin-1 has neither a role, a follow nor an invite on it
	stubConnectionPool(({ text, values }) => {
		if (text.includes('from "subscriptions"')) {
			return values.includes("admin-2") ? [["topic-1"]] : []
		}
		// nobody has an invite, and the owner is the one free user
		if (text.includes('from "invites"') || !text.includes('from "users"')) {
			return []
		}
		return values.includes("owner-1") ? [FREE_USER_ACCESS_ROW] : [ADMIN_USER_ACCESS_ROW]
	})

	// the inspection of a free user
	const inspectionTopic = {
		id: "topic-1",
		ownerId: "owner-1",
		visibility: "invite",
		teamId: null,
		topicKind: "inspection",
	} as const
	expect(await isAllowed("owner-1", "topic:invite", inspectionTopic)).toBe(true)
	expect(await isAllowed("admin-2", "topic:invite", inspectionTopic)).toBe(true)
	expect(await isAllowed("admin-1", "topic:invite", inspectionTopic)).toBe(false)

	// the same rule decides who publishes a Topic Post on the inspection
	expect(await isAllowed("admin-2", "topicPost:publish", inspectionTopic)).toBe(true)
	expect(await isAllowed("admin-1", "topicPost:publish", inspectionTopic)).toBe(false)

	// an ordinary topic opens for every admin
	const scanTopic = { ...inspectionTopic, topicKind: "topic" } as const
	expect(await isAllowed("admin-1", "topic:invite", scanTopic)).toBe(true)
	expect(await isAllowed("admin-1", "topicPost:publish", scanTopic)).toBe(true)
})

// the gate reads the owner's plan and the user's role on the Topic, and no repository limit
test("the inspection capabilities follow the owner's plan and the Topic's edit role", async () => {
	// owner-1 is on Enterprise, left-1 left the plan for premium, member-1 and the owner are on the owning team,
	// admin-1 is an admin on the free plan, and every other user is on the free plan
	const enterpriseAccessRow = ["user", "enterprise", null]
	stubConnectionPool(({ text, values }) => {
		if (text.includes('from "team_members"')) {
			const ownerMemberships = [
				["owner-1", "leader"],
				["left-1", "leader"],
			]
			return values.includes("member-1") ? [["member-1", "member"], ...ownerMemberships] : ownerMemberships
		}

		// each user's access row
		if (values.includes("admin-1")) {
			return [ADMIN_USER_ACCESS_ROW]
		}
		if (values.includes("left-1")) {
			return [["user", "premium", null]]
		}

		// the Enterprise users, and everyone else on the free plan
		const enterpriseUserIds = ["owner-1", "limit-1", "gone-1"]
		return enterpriseUserIds.some((userId) => values.includes(userId)) ? [enterpriseAccessRow] : [FREE_USER_ACCESS_ROW]
	})

	// a Topic of the owning team, a Topic whose owner left the plan, and the three Topic capabilities
	const teamTopic = {
		id: "topic-1",
		ownerId: "owner-1",
		visibility: "public",
		teamId: "team-1",
		topicKind: "topic",
	} as const
	const downgradedOwnerTopic = { ...teamTopic, id: "topic-2", ownerId: "left-1" } as const
	const topicCapabilities: Capability[] = ["inspection:start", "fixPrompt:read", "inspectionFinding:update"]

	// the owner and a member of the owning team pass all three Topic capabilities
	for (const topicCapability of topicCapabilities) {
		expect(await isAllowed("owner-1", topicCapability, teamTopic)).toBe(true)
		expect(await isAllowed("member-1", topicCapability, teamTopic)).toBe(true)
		expect(await isAllowed("admin-1", topicCapability, teamTopic)).toBe(true)
	}

	// a member of a team the Topic is only shared into, a subscriber on no team, and a visitor pass none of them
	for (const topicCapability of topicCapabilities) {
		expect(await isAllowed("shared-1", topicCapability, teamTopic)).toBe(false)
		expect(await isAllowed("subscriber-1", topicCapability, teamTopic)).toBe(false)
		expect(await isAllowed(null, topicCapability, teamTopic)).toBe(false)
	}

	// an owner who left the plan still reads Fix Prompts and updates Inspection Findings, and starts no Inspection
	expect(await isAllowed("left-1", "fixPrompt:read", downgradedOwnerTopic)).toBe(true)
	expect(await isAllowed("left-1", "inspectionFinding:update", downgradedOwnerTopic)).toBe(true)
	expect(await isAllowed("left-1", "inspection:start", downgradedOwnerTopic)).toBe(false)

	// an owner who left the owning team keeps every capability, and the team's members lose them
	const nonMemberOwnerTopic = { ...teamTopic, id: "topic-3", ownerId: "gone-1" } as const
	for (const topicCapability of topicCapabilities) {
		expect(await isAllowed("gone-1", topicCapability, nonMemberOwnerTopic)).toBe(true)
		expect(await isAllowed("member-1", topicCapability, nonMemberOwnerTopic)).toBe(false)
	}

	// a user at the repository limit and an admin on the free plan may create an Inspection, and a free user may not
	expect(await isAllowed("limit-1", "inspection:create")).toBe(true)
	expect(await isAllowed("admin-1", "inspection:create")).toBe(true)
	expect(await isAllowed("free-1", "inspection:create")).toBe(false)
	expect(await isAllowed(null, "inspection:create")).toBe(false)
})

// creating an inspection checks the repository limit itself, so the gate reads no repository count
test("inspection:create reads no repository count", async () => {
	const sentQueryTexts = stubConnectionPool(() => [["user", "enterprise", null]])
	expect(await isAllowed("limit-1", "inspection:create")).toBe(true)
	expect(sentQueryTexts.some(({ text }) => text.includes("topic_repositories"))).toBe(false)
})
