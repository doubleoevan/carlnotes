// the typed api client for the activity routes
import {
	type ActivityResponse,
	type ActivityScan,
	activityInvitesPage,
	activityResponse,
	activityScansPage,
	activitySubscriptionsPage,
	type SubscriptionRow,
} from "@carlnotes/contracts/activity"
import {
	type InviteAcceptResponse,
	type InviteRow,
	inviteAcceptResponse,
	type TopicInviteBadge,
} from "@carlnotes/contracts/invites"
import { type TableQuery, toTableQuery } from "@carlnotes/contracts/pagination"
import { topicInviteBadgesResponse } from "@carlnotes/contracts/routeShapes"
import { apiClient, readApiResponse, readPageResponse } from "./apiClient"

// the activity payload: monthly spend against budget, owned topics, subscriptions, and sent invitations
export async function fetchActivity(userId?: string, topicsCursor?: string): Promise<ActivityResponse> {
	const response = await apiClient().api.activity.$get({ query: { userId, topicsCursor } })
	if (!response.ok) {
		throw new Error(`activity failed: ${response.status}`)
	}
	return readApiResponse(activityResponse, response)
}

// the page and order an Activity table asks for, the user an admin reads, and the signal that stops the read
type ActivityTableReadOptions = { table: TableQuery; userId?: string; signal?: AbortSignal }

/**
 * Reads one page of the topics a user follows and the invites waiting for their answer, in the table's order.
 */
export async function fetchActivitySubscriptions(options: ActivityTableReadOptions): Promise<SubscriptionRow[]> {
	const { table, userId, signal } = options
	const query = { ...toTableQuery(table), userId }
	const pageRequest = apiClient().api.activity.subscriptions.$get({ query }, { init: { signal } })
	return (await readPageResponse(activitySubscriptionsPage, pageRequest, "activity subscriptions")).subscriptions
}

/**
 * Reads one page of the topic invites a user sent, in the table's order.
 */
export async function fetchActivityInvites(options: ActivityTableReadOptions): Promise<InviteRow[]> {
	const { table, userId, signal } = options
	const query = { ...toTableQuery(table), userId }
	const pageRequest = apiClient().api.activity.invites.$get({ query }, { init: { signal } })
	return (await readPageResponse(activityInvitesPage, pageRequest, "activity invites")).invites
}

/**
 * Reads one page of a topic's scans this month, in the table's order.
 */
export async function fetchTopicMonthScans({
	topicId,
	table,
	signal,
}: {
	topicId: string
	table: TableQuery
	signal?: AbortSignal
}): Promise<ActivityScan[]> {
	const pageRequest = apiClient().api.activity.topics[":id"].scans.$get(
		{ param: { id: topicId }, query: toTableQuery(table) },
		{ init: { signal } },
	)
	return (await readPageResponse(activityScansPage, pageRequest, "topic month scans")).scans
}

// delete one invitation on a topic the user owns, which drops that invitee's subscription with it
export async function sendDeleteTopicInvite(topicId: string, inviteId: string): Promise<void> {
	const response = await apiClient().api.topics[":id"].invite.$delete({ param: { id: topicId }, json: { inviteId } })
	if (!response.ok) {
		throw new Error(`invite delete failed: ${response.status}`)
	}
}

// answer a received invitation, the same way the join page answers its token
export async function sendAcceptInvite(inviteId: string): Promise<InviteAcceptResponse> {
	const response = await apiClient().api.invites[":id"].accept.$post({ param: { id: inviteId } })
	if (!response.ok) {
		throw new Error(`invite accept failed: ${response.status}`)
	}
	return readApiResponse(inviteAcceptResponse, response)
}

// decline a received invitation. the sender isn't told
export async function sendDeclineInvite(inviteId: string): Promise<void> {
	const response = await apiClient().api.invites[":id"].decline.$post({ param: { id: inviteId } })
	if (!response.ok) {
		throw new Error(`invite decline failed: ${response.status}`)
	}
}

/**
 * Fetches the topic invitations waiting for the user's response.
 */
export async function fetchTopicInviteBadges(
	cursor?: string,
): Promise<{ invites: TopicInviteBadge[]; totalCount: number; nextCursor: string | null }> {
	const pendingInvitesResponse = await apiClient().api.invites.topics.pending.$get({ query: { cursor } })
	if (!pendingInvitesResponse.ok) {
		throw new Error(`topic invite badges failed: ${pendingInvitesResponse.status}`)
	}
	// read the total separately so a preview can represent more than one page
	const invites = await readApiResponse(topicInviteBadgesResponse, pendingInvitesResponse)
	const totalCount = Number(pendingInvitesResponse.headers.get("X-Total-Count") ?? invites.length)
	return { invites, totalCount, nextCursor: pendingInvitesResponse.headers.get("X-Next-Cursor") }
}
