import { expect, spyOn, test } from "bun:test"
import * as activityClient from "@carlnotes/client/activityClient"
import type { SubscriptionRow } from "@carlnotes/contracts/activity"
import { TEST_SUBSCRIPTIONS } from "@carlnotes/contracts/activityTestFixtures"
import { INVITE_REJECTIONS } from "@carlnotes/core/lib/inviteRejections"
import { UPDATE_STORY_NOTE_BADGES, UPDATE_STORY_TOPIC_INVITES } from "@carlnotes/core/lib/updateCountStoryFixtures"
import { resetNoteBadges, setNoteBadges } from "@carlnotes/core/stores/noteBadgeStore"
import {
	acceptTopicInvite,
	beginTopicInviteBadgeRead,
	declineTopicInvite,
	setTopicInviteBadges,
	useTopicInviteBadges,
	useTopicInviteCount,
} from "@carlnotes/core/stores/topicInviteStore"
import { act } from "react"
import { renderWithRouter } from "@/components/chat/renderWithRouter"
import { renderTestHook } from "@/lib/hookTestHarness"
import { TopicSubscriptionsTable } from "./TopicSubscriptionsTable"

// render the Topic cell before the account's first badge poll
async function renderSubscriptions({
	subscriptions,
	isReadOnly = false,
}: {
	subscriptions: SubscriptionRow[]
	isReadOnly?: boolean
}): Promise<string> {
	return renderWithRouter(
		<TopicSubscriptionsTable subscriptions={subscriptions} isReadOnly={isReadOnly} onReloadPage={() => {}} />,
	)
}

function getInvitedSubscription(): SubscriptionRow {
	const invitedSubscription = TEST_SUBSCRIPTIONS.find((subscription) => subscription.inviteId)
	if (!invitedSubscription) {
		throw new Error("Missing pending invitation fixture")
	}
	return invitedSubscription
}

test("each invited Activity row counts its own invitation, including alongside a paused follow", async () => {
	const teaInvite = { ...getInvitedSubscription(), name: "Tea", topicId: "tea", inviteId: "invite-tea" }
	const tableHtml = await renderSubscriptions({ subscriptions: [...TEST_SUBSCRIPTIONS, teaInvite] })
	const invitedRows = tableHtml.split("</tr>").filter((invitedRow) => invitedRow.includes("1 topic invite"))
	expect(invitedRows).toHaveLength(2)
	for (const invitedRow of invitedRows) {
		expect(invitedRow).toContain("Invited")
		expect(invitedRow).toContain(">1</span>")
	}
	expect(tableHtml).not.toContain("2 topic invites")
})

test("one badge combines the invitation with the Topic's existing unread updates", async () => {
	const invitedSubscription = getInvitedSubscription()
	const [noteBadge] = UPDATE_STORY_NOTE_BADGES
	if (!noteBadge) {
		throw new Error("Missing note badge fixture")
	}
	resetNoteBadges("reader")
	try {
		setNoteBadges([{ ...noteBadge, topicId: invitedSubscription.topicId, unreadEdits: 1, unreadComments: 0 }])
		const tableHtml = await renderSubscriptions({ subscriptions: [invitedSubscription] })
		expect(tableHtml).toContain(">2</span>")
		expect(tableHtml).toContain(" updates, 1 unread note change, 1 topic invite")
	} finally {
		resetNoteBadges(null)
	}
})

test("accepted and declined invitations leave no invitation badge", async () => {
	const subscriptionsAfterAcceptance = TEST_SUBSCRIPTIONS.map((subscription) =>
		subscription.inviteId ? { ...subscription, inviteId: null, isActive: true } : subscription,
	)
	const subscriptionsAfterDecline = TEST_SUBSCRIPTIONS.filter((subscription) => !subscription.inviteId)
	for (const subscriptions of [subscriptionsAfterAcceptance, subscriptionsAfterDecline]) {
		const tableHtml = await renderSubscriptions({ subscriptions })
		expect(tableHtml).not.toContain("topic invite")
		expect(tableHtml).not.toContain("Invited")
	}
})

test("an admin reading someone else's Activity sees the invitation status without a personal alert", async () => {
	const tableHtml = await renderSubscriptions({ subscriptions: TEST_SUBSCRIPTIONS, isReadOnly: true })
	expect(tableHtml).toContain("Invited")
	expect(tableHtml).not.toContain("1 topic invite")
})

test("an expired invitation outside the preview leaves the confirmed total intact while offline", async () => {
	// Simulate an Activity row that predates the latest poll.
	setTopicInviteBadges([], 7)
	const count = await renderTestHook(useTopicInviteCount)
	const refresh = spyOn(activityClient, "fetchTopicInviteBadges").mockRejectedValue(new Error("Offline"))
	const accept = spyOn(activityClient, "sendAcceptInvite").mockResolvedValue({ status: "expired" })
	try {
		await act(async () => {
			expect(await acceptTopicInvite("old-invite")).toBe(INVITE_REJECTIONS.expired)
		})
		expect(count.read()).toBe(7)
	} finally {
		// Leave no account state behind.
		accept.mockRestore()
		refresh.mockRestore()
		await count.close()
		setTopicInviteBadges([])
	}
})

test("an expired or answered invitation clears only its count even if a refresh fails", async () => {
	// keep a second invitation visible while the first expires
	const [topicInvite] = UPDATE_STORY_TOPIC_INVITES
	if (!topicInvite) {
		throw new Error("Missing Topic invitation fixture")
	}
	const teaInvite = { ...topicInvite, topicId: "tea", inviteId: "invite-tea" }
	const pendingInvites = [topicInvite, teaInvite]
	setTopicInviteBadges(pendingInvites)
	const applyEarlierInvitePoll = beginTopicInviteBadgeRead()
	const inviteBadgeHook = await renderTestHook(useTopicInviteBadges)

	// simulate a response after expiry and a network failure on the next badge read
	const fetchInviteBadgesSpy = spyOn(activityClient, "fetchTopicInviteBadges").mockRejectedValue(new Error("Offline"))
	const acceptInviteSpy = spyOn(activityClient, "sendAcceptInvite").mockResolvedValue({ status: "expired" })
	const declineInviteSpy = spyOn(activityClient, "sendDeclineInvite").mockResolvedValue(undefined)
	try {
		await act(async () => {
			expect(await acceptTopicInvite(topicInvite.inviteId)).toBe(INVITE_REJECTIONS.expired)
			applyEarlierInvitePoll(pendingInvites)
		})
		expect(inviteBadgeHook.read()).toEqual([teaInvite])

		// keep a failed write visible for retry
		declineInviteSpy.mockRejectedValueOnce(new Error("Offline"))
		await expect(declineTopicInvite(teaInvite.inviteId)).rejects.toThrow("Offline")
		expect(inviteBadgeHook.read()).toEqual([teaInvite])
		await act(async () => declineTopicInvite(teaInvite.inviteId))
		expect(inviteBadgeHook.read()).toEqual([])

		// confirm the normal acceptance path and the immediate refresh after each response
		acceptInviteSpy.mockResolvedValue({ status: "joined", topicId: "tea", topicName: "Tea" })
		await act(async () => {
			setTopicInviteBadges([teaInvite])
			expect(await acceptTopicInvite(teaInvite.inviteId)).toBeNull()
		})
		expect(inviteBadgeHook.read()).toEqual([])
		expect(fetchInviteBadgesSpy).toHaveBeenCalledTimes(3)
	} finally {
		fetchInviteBadgesSpy.mockRestore()
		acceptInviteSpy.mockRestore()
		declineInviteSpy.mockRestore()
		await inviteBadgeHook.close()
		setTopicInviteBadges([])
	}
})
