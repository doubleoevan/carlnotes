// the user profile api client
import {
	type ProfileRankChoicesPage,
	type ProfileRankChoicesSection,
	type ProfileResponse,
	type ProfileTopicCardsPage,
	type ProfileTopicsPage,
	profileRankChoicesPage,
	profileResponse,
	profileTopicCardsPage,
	profileTopicsPage,
} from "@carlnotes/contracts/profilePage"
import {
	type ProfileAudience,
	type ProfileTeamStatus,
	type ProfileTeamStatusesPage,
	profileTeamStatusesResponse,
} from "@carlnotes/contracts/profiles"
import { collectTeamSummaries, type TeamSummariesPage, teamSummariesPage } from "@carlnotes/contracts/teams"
import type { FeaturedOrderBatch } from "@carlnotes/contracts/topicPayloads"
import { type TopicPostCardsPage, topicPostCardsPage } from "@carlnotes/contracts/topicPosts"
import { apiClient, fetchApi, readApiErrorMessage, readApiResponse, readPageResponse } from "./apiClient"

// a user's public profile by id, read for the user audience unless the visitor audience is named, or null if there is
// no such user. any other rejected read throws
export async function fetchProfile(userId: string, audience?: ProfileAudience): Promise<ProfileResponse | null> {
	const response = await apiClient().api.profiles[":userId"].$get({
		param: { userId },
		query: { audience, pagedTeams: "1" },
	})
	if (response.ok) {
		return collectTeamSummaries(await readApiResponse(profileResponse, response), (cursor) =>
			fetchProfileTeamsPage(userId, cursor, audience),
		)
	}
	// an access rejection is no such user, and any other rejection throws
	if (response.status === 403 || response.status === 404) {
		return null
	}
	throw new Error(`profile load failed: ${response.status}`)
}

/** Keep the original profile and audience on every subsequent Team read. */
export async function fetchProfileTeamsPage(
	userId: string,
	cursor: string,
	audience?: ProfileAudience,
	signal?: AbortSignal,
): Promise<TeamSummariesPage> {
	const response = await apiClient().api.profiles[":userId"].teams.$get(
		{
			param: { userId },
			query: { cursor, audience },
		},
		{ init: { signal } },
	)
	if (!response.ok) {
		throw new Error(`profile teams load failed: ${response.status}`)
	}
	return readApiResponse(teamSummariesPage, response)
}

// one zero-based page of a person's Topic Posts as the user reads them, in the user audience unless the visitor
// audience is named. a rejected read throws
export async function fetchProfileTopicPostsPage(
	userId: string,
	page: number,
	audience?: ProfileAudience,
): Promise<TopicPostCardsPage> {
	return readPageResponse(
		topicPostCardsPage,
		apiClient().api.profiles[":userId"]["topic-posts"].$get({
			param: { userId },
			query: { page: String(page), audience },
		}),
		"profile topic posts",
	)
}

/**
 * Fetches one zero-based page of a person's topic cards as the user reads them, in the user audience unless the visitor
 * audience is named. Named topic kinds limit the page to those kinds. A failed read rejects.
 */
export async function fetchProfileTopicCardsPage(
	userId: string,
	page: number,
	{ audience, topicFeedKindsQuery }: { audience?: ProfileAudience; topicFeedKindsQuery?: string } = {},
): Promise<ProfileTopicCardsPage> {
	return readPageResponse(
		profileTopicCardsPage,
		apiClient().api.profiles[":userId"]["topic-cards"].$get({
			param: { userId },
			query: { page: String(page), audience, topicKind: topicFeedKindsQuery },
		}),
		"profile topic cards",
	)
}

/**
 * Fetches one zero-based page of a person's topic table as the user reads it, rejecting a failed read.
 */
export async function fetchProfileTopicsPage(userId: string, page: number): Promise<ProfileTopicsPage> {
	return readPageResponse(
		profileTopicsPage,
		apiClient().api.profiles[":userId"].topics.$get({ param: { userId }, query: { page: String(page) } }),
		"profile topics",
	)
}

/**
 * Fetches one zero-based page of the topics or the Topic Posts that the signed-in user may feature on their own
 * profile, the featured ones first, rejecting a failed read.
 */
export async function fetchProfileRankChoicesPage(
	section: ProfileRankChoicesSection,
	page: number,
): Promise<ProfileRankChoicesPage> {
	return readPageResponse(
		profileRankChoicesPage,
		apiClient().api["profile-order"].$get({ query: { section, page: String(page) } }),
		"profile rank choices",
	)
}

// set the signed-in user's username. returns null on success, or which rule rejected it on failure
export async function sendUsername(username: string): Promise<string | null> {
	const response = await apiClient().api.usernames.$post({ json: { username } })
	if (response.ok) {
		return null
	}
	const body = (await response.json()) as { error?: string }
	return body.error ?? "taken"
}

// upload an avatar image. returns null on success, or which rule rejected it on failure
export async function uploadAvatar(file: File): Promise<string | null> {
	const body = new FormData()
	body.append("avatar", file)
	return uploadAvatarBody(body)
}

/**
 * Sends an avatar encoded by either platform through the same upload endpoint.
 */
export async function uploadAvatarBody(body: FormData): Promise<string | null> {
	const response = await fetchApi("/api/avatars", { method: "POST", body })
	if (response.ok) {
		return null
	}
	// an unsupported type or an oversized upload names its rule. a missing error falls back to unsupported-type
	return (await readApiErrorMessage(response)) ?? "unsupported-type"
}

// report an avatar file nothing could decode, by its content type and byte size
export async function sendAvatarDecodeFailure(avatarDecodeFailure: {
	contentType: string
	byteSize: number
}): Promise<void> {
	await apiClient()
		.api.avatars["decode-failures"].$post({ json: avatarDecodeFailure })
		.catch(() => undefined)
}

// use the generated initials or the provider photo. the photo stays private until this asks for it
export async function sendAvatarSource(avatarSource: "generated" | "oauth"): Promise<void> {
	const body = new FormData()
	body.append("avatarSource", avatarSource)
	const response = await fetchApi("/api/avatars", { method: "POST", body })
	if (!response.ok) {
		throw new Error(`avatar source change failed: ${response.status}`)
	}
}

// close the signed-in user's own account. throws an error on a rejection so the account page can show it failed
export async function sendDeleteAccount(): Promise<void> {
	const response = await fetchApi("/api/users/me", { method: "DELETE" })
	if (!response.ok) {
		throw new Error(`account delete failed: ${response.status}`)
	}
}

// the user's teams, each with the profile user's status there
export async function fetchProfileTeamStatuses(profileUserId: string, cursor = ""): Promise<ProfileTeamStatusesPage> {
	const response = await fetchApi(
		`/api/profiles/${encodeURIComponent(profileUserId)}/team-statuses?cursor=${encodeURIComponent(cursor)}`,
	)
	if (!response.ok) {
		throw new Error(`profile team statuses load failed: ${response.status}`)
	}
	return readApiResponse(profileTeamStatusesResponse, response)
}

/** Load the complete set for a profile's chat context. */
export async function collectProfileTeamStatuses(profileUserId: string): Promise<ProfileTeamStatus[]> {
	// Reuse one array as further pages arrive.
	let page = await fetchProfileTeamStatuses(profileUserId)
	const teams = page.teams
	while (page.nextCursor) {
		page = await fetchProfileTeamStatuses(profileUserId, page.nextCursor)
		teams.push(...page.teams)
	}
	return teams
}

/**
 * Turns the signed-in user's daily notifications email on or off. Throws an error on a rejection.
 */
export async function sendNotificationsEmailPreference(isEnabled: boolean): Promise<void> {
	const response = await apiClient().api.users.me["notifications-email"].$post({ json: { isEnabled } })
	if (!response.ok) {
		throw new Error(`notifications email update failed: ${response.status}`)
	}
}

// set who may invite the user: anyone, connected senders, or nobody
export async function sendInviteAccess(inviteAccess: "anyone" | "connected" | "nobody"): Promise<void> {
	const response = await apiClient().api.users.me["invite-access"].$post({ json: { inviteAccess } })
	if (!response.ok) {
		throw new Error(`invite-access update failed: ${response.status}`)
	}
}

export async function sendProfileOrderBatch(json: FeaturedOrderBatch): Promise<void> {
	const response = await apiClient().api["profile-order"].$patch({ json })
	if (!response.ok) {
		throw new Error(`profile order update failed: ${response.status}`)
	}
}
