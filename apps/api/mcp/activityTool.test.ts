// read_activity: the topic and team invites waiting for the caller come back with the ids respond_to_invite takes,
// fenced, and a visitor is asked to connect an account
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import type { ActivityResponse } from "@carlnotes/contracts/activity"
import { MCP_VIEW_META_KEY } from "@carlnotes/contracts/mcpViews"
import { SITE_URL } from "@carlnotes/contracts/site"
import { UNTRUSTED_DATA_TAG } from "@carlnotes/models/prompts/write"
import * as activity from "../activity"
import * as receivedInvites from "../invite/receivedInvites"
import * as teamsPage from "../team/teamsPage"
import * as transferNotices from "../topicTransfer/transferNotices"
import * as mcpViewData from "./mcpViewData"
import { CONNECT_ACCOUNT_TEXT } from "./results"
import { toResultText, toToolHandler, VISITOR } from "./toolTestFixtures"

// no offer of an Inspection, unless a test lists one
beforeEach(() => {
	spyOn(transferNotices, "loadUserTransferOffers").mockResolvedValue({ listedOffers: [], offerCount: 0 })
})

// put the spies back after each test
afterEach(() => {
	mock.restore()
})

// a received invite as read_activity lists it
type McpReceivedInvite = { inviteId: string; kind: string; pageName: string }

// the sender both invites name
const SENDER = { userId: "user-2", username: "vienna", avatarSource: null, avatarVersion: null }

test("respond_to_invite accepts a team invite by the id read_activity lists", async () => {
	// a topic invite waiting on the activity page, and a team invite waiting on the teams page
	spyOn(activity, "loadActivity").mockResolvedValue({
		topics: [],
		subscriptions: [{ topicId: "topic-1", name: "Espresso", owner: SENDER, inviteId: "invite-1" }],
		invites: [],
	} as unknown as ActivityResponse)
	spyOn(activity, "loadInvitedTopicSubscriptions").mockResolvedValue({
		totalCount: 1,
		nextCursor: null,
		expiresAt: null,
		subscriptions: [
			{ topicId: "topic-1", name: "Espresso", owner: SENDER, inviteId: "invite-1" },
		] as unknown as Awaited<ReturnType<typeof activity.loadInvitedTopicSubscriptions>>["subscriptions"],
	})
	spyOn(teamsPage, "loadActivityTeamInvites").mockResolvedValue({
		receivedInviteCount: 1,
		receivedInvites: [{ inviteId: "invite-2", teamId: "team-1", name: "Roasters", sender: SENDER }],
		sentInvites: [],
	} as unknown as Awaited<ReturnType<typeof teamsPage.loadActivityTeamInvites>>)
	spyOn(mcpViewData, "loadMcpViewSession").mockResolvedValue(null)
	const toolResult = await toToolHandler("read_activity")({})
	const receivedInviteItems = (toolResult.structuredContent as { receivedInvites: { items: McpReceivedInvite[] } })
		.receivedInvites.items

	// both invites, each with its id and its fenced name
	expect(receivedInviteItems.map((receivedInvite) => [receivedInvite.kind, receivedInvite.inviteId])).toEqual([
		["topic", "invite-1"],
		["team", "invite-2"],
	])
	expect(receivedInviteItems[1]?.pageName).toContain(UNTRUSTED_DATA_TAG)

	// the activity MCP view reads the activity as the Activity page reads it, unfenced
	expect(toolResult._meta?.[MCP_VIEW_META_KEY]).toMatchObject({
		activity: { activity: { subscriptions: [{ topicId: "topic-1", name: "Espresso" }] } },
	})

	// the listed team invite's id accepts it
	const acceptSpy = spyOn(receivedInvites, "acceptInvite").mockResolvedValue({
		status: "joinedTeam",
		teamId: "team-1",
		teamName: "Roasters",
	})
	const acceptResult = await toToolHandler("respond_to_invite")({ invite_id: "invite-2", is_accepted: true })
	expect(acceptSpy.mock.calls[0]?.slice(0, 2)).toEqual(["user-1", "invite-2"])
	expect(acceptResult.structuredContent).toMatchObject({ status: "joinedTeam", teamId: "team-1" })
})

test("a table argument reads that table's page, and the totals count every row", async () => {
	// a second page of followed topics, of 120 rows with one invite among them, and 70 sent invites
	const loadActivitySpy = spyOn(activity, "loadActivity").mockResolvedValue({
		topics: [],
		subscriptions: [{ topicId: "topic-6", name: "Espresso", owner: SENDER, inviteId: null }],
		subscriptionCounts: { rowCount: 120, activeCount: 100, emailOnCount: 90 },
		invites: [],
		inviteCounts: { rowCount: 70, acceptedCount: 3 },
	} as unknown as ActivityResponse)
	spyOn(activity, "loadInvitedTopicSubscriptions").mockResolvedValue({
		totalCount: 1,
		nextCursor: null,
		expiresAt: null,
		subscriptions: [
			{ topicId: "topic-1", name: "Pour over", owner: SENDER, inviteId: "invite-1" },
		] as unknown as Awaited<ReturnType<typeof activity.loadInvitedTopicSubscriptions>>["subscriptions"],
	})
	spyOn(teamsPage, "loadActivityTeamInvites").mockResolvedValue({
		receivedInviteCount: 0,
		receivedInvites: [],
		sentInvites: [],
	} as unknown as Awaited<ReturnType<typeof teamsPage.loadActivityTeamInvites>>)
	spyOn(mcpViewData, "loadMcpViewSession").mockResolvedValue(null)
	const toolResult = await toToolHandler("read_activity")({
		table: { name: "subscriptions", page: 1, page_size: 5, sort_key: "name", is_descending: false },
	})

	// the page and its order reach the activity read, and the text counts the rows off the page
	expect(loadActivitySpy.mock.calls[0]?.[2]).toEqual({
		subscriptions: { page: 1, pageSize: 5, sortKey: "name", descending: undefined },
	})
	expect(toolResult.structuredContent).toMatchObject({
		followedTopics: { totalCount: 119 },
		receivedInvites: { totalCount: 1 },
		sentInvites: { totalCount: 70 },
	})
})

// an activity with the owned Topics alone: no follows, no invites and no Teams
function stubActivityWithOwnedTopics(ownedTopics: object[]): void {
	spyOn(activity, "loadActivity").mockResolvedValue({
		topics: ownedTopics,
		subscriptions: [],
		invites: [],
	} as unknown as ActivityResponse)
	spyOn(activity, "loadInvitedTopicSubscriptions").mockResolvedValue({
		totalCount: 0,
		subscriptions: [],
		expiresAt: null,
		nextCursor: null,
	})
	spyOn(teamsPage, "loadActivityTeamInvites").mockResolvedValue({
		receivedInviteCount: 0,
		receivedInvites: [],
		sentInvites: [],
	} as unknown as Awaited<ReturnType<typeof teamsPage.loadActivityTeamInvites>>)
	spyOn(mcpViewData, "loadMcpViewSession").mockResolvedValue(null)
}

test("an owned inspection topic is listed with how often its inspections run", async () => {
	// a scan topic, and an inspection topic whose own frequency is an unused default
	const ownedTopics = [
		{ id: "topic-1", name: "Espresso", frequency: "weekly" },
		{ id: "topic-2", name: "Timer inspection", frequency: "daily", inspectionFrequency: "monthly" },
	]
	stubActivityWithOwnedTopics(ownedTopics)
	expect((await toToolHandler("read_activity")({})).structuredContent).toMatchObject({
		ownedTopics: {
			items: [
				{ id: "topic-1", frequency: "weekly" },
				{ id: "topic-2", frequency: "monthly" },
			],
		},
	})
})

test("an offer of an inspection comes with its state and its page, and its names are fenced", async () => {
	stubActivityWithOwnedTopics([])

	// an open offer and a declined offer, and a count above what the list holds
	const transferOfferFields = {
		offerToken: "transfer-1",
		isSentByUser: false,
		otherPersonName: "evan",
		offerExpiresAt: "2027-01-30T09:00:00.000Z",
	}
	spyOn(transferNotices, "loadUserTransferOffers").mockResolvedValue({
		listedOffers: [
			{ ...transferOfferFields, repositoryName: "acme/shop", inspectionKinds: ["performance"], offerOutcome: null },
			{
				...transferOfferFields,
				repositoryName: null,
				inspectionKinds: ["quality"],
				offerOutcome: "declined",
				isSentByUser: true,
			},
		],
		offerCount: 25,
	})
	const { structuredContent } = await toToolHandler("read_activity")({})
	const { inspectionOffers } = structuredContent as {
		inspectionOffers: { items: Record<string, unknown>[]; totalCount: number }
	}
	expect(inspectionOffers.totalCount).toBe(25)
	expect(inspectionOffers.items).toMatchObject([
		{
			status: "open",
			isSentByCaller: false,
			expiresAt: transferOfferFields.offerExpiresAt,
			url: `${SITE_URL}/invite/transfer-1`,
		},
		{ status: "declined", isSentByCaller: true, repositoryName: null },
	])
	expect(inspectionOffers.items[0]?.repositoryName).toContain(UNTRUSTED_DATA_TAG)
	expect(inspectionOffers.items[0]?.otherPersonName).toContain(UNTRUSTED_DATA_TAG)
})

test("a character-limited page resumes at the last visible Topic and invitation", async () => {
	// make a single row fill the text budget
	const ownerTopic = { id: "topic", name: "x".repeat(9500), frequency: "weekly", cursor: "topic-boundary" }
	spyOn(activity, "loadActivity").mockResolvedValue({
		topics: [ownerTopic, ownerTopic],
		topicCount: 500,
		subscriptions: [],
		subscriptionCounts: { rowCount: 501 },
		invites: [],
	} as unknown as ActivityResponse)
	const invitation = {
		topicId: "topic",
		name: ownerTopic.name,
		owner: SENDER,
		inviteId: "invite",
		cursor: "invitation-boundary",
	}
	spyOn(activity, "loadInvitedTopicSubscriptions").mockResolvedValue({
		subscriptions: [invitation, invitation],
		totalCount: 500,
		nextCursor: "later",
	} as unknown as Awaited<ReturnType<typeof activity.loadInvitedTopicSubscriptions>>)
	spyOn(teamsPage, "loadActivityTeamInvites").mockResolvedValue({
		receivedInviteCount: 0,
		receivedInvites: [],
		sentInvites: [],
	} as unknown as Awaited<ReturnType<typeof teamsPage.loadActivityTeamInvites>>)
	spyOn(mcpViewData, "loadMcpViewSession").mockResolvedValue(null)

	// count the hidden rows without skipping them on the next read
	const activityTool = toToolHandler("read_activity")
	expect((await activityTool({})).structuredContent).toMatchObject({
		ownedTopics: { totalCount: 500, nextCursor: "topic-boundary" },
		receivedInvites: { totalCount: 500, nextCursor: "invitation-boundary" },
		followedTopics: { totalCount: 1 },
	})
	expect((await activityTool({ owned_topics_cursor: "broken" })).isError).toBe(true)
	expect((await activityTool({ received_invites_cursor: "broken" })).isError).toBe(true)
})

test("a visitor is asked to connect an account", async () => {
	expect(toResultText(await toToolHandler("read_activity", VISITOR)({}))).toBe(CONNECT_ACCOUNT_TEXT)
})
