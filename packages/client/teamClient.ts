// the typed api client for the team routes
import { isLeaderRole } from "@carlnotes/contracts/enums"
import { type Invite, type InviteSource, inviteCreateResponse } from "@carlnotes/contracts/invites"
import { type TableQuery, toTableQuery } from "@carlnotes/contracts/pagination"
import type { CreateTeamPayload, UpdateTeamPayload } from "@carlnotes/contracts/payloads"
import {
	collectReceivedTeamInvites,
	collectTeamSummaries,
	type TeamDeleteResponse,
	type TeamMembersPage,
	type TeamPageResponse,
	type TeamSummary,
	type TeamsPageResponse,
	type TeamTopicCardsPage,
	type TeamTopicsPage,
	teamCreateResponse,
	teamDeleteResponse,
	teamGateResponse,
	teamMembersPage,
	teamNameTakenResponse,
	teamPageResponse,
	teamsPageResponse,
	teamTopicCardsPage,
	teamTopicsPage,
} from "@carlnotes/contracts/teams"
import { type TopicPostCardsPage, topicPostCardsPage } from "@carlnotes/contracts/topicPosts"
import {
	apiClient,
	fetchApi,
	parseApiResponse,
	readApiErrorMessage,
	readApiResponse,
	readPageResponse,
	showClientError,
} from "./apiClient"
import { toTopicPostsPagedQuery } from "./cardPagesQuery"

// how creating a team was rejected, for the modal to show which way it went. a failure is any other rejected response
export type CreateTeamRejection = "quota" | "name-taken" | "failed"

// fetch the teams the user belongs to, for the teams page
export async function fetchTeams(): Promise<TeamsPageResponse> {
	const memberships = await collectTeamSummaries(await fetchTeamsPage(""), (cursor) => fetchTeamsPage(cursor))
	return collectReceivedTeamInvites(memberships, (cursor) => fetchTeamsPage("", cursor))
}

// Continue only the list the cursor names.
async function fetchTeamsPage(cursor: string, receivedInvitesCursor?: string): Promise<TeamsPageResponse> {
	const response = await apiClient().api.teams.$get({ query: { deferSentInvites: "1", cursor, receivedInvitesCursor } })
	if (!response.ok) {
		throw new Error(`teams load failed: ${response.status}`)
	}
	return readApiResponse(teamsPageResponse, response)
}

// the teams that the user leads
export async function fetchLeaderTeams(): Promise<TeamSummary[]> {
	const teamsPage = await fetchTeams()
	return teamsPage.teams.filter((team) => isLeaderRole(team.role))
}

// delete one of the user's own sent team invitations
export async function sendDeleteTeamInvite(teamId: string, inviteId: string): Promise<void> {
	const response = await apiClient().api.teams[":id"].invites[":inviteId"].$delete({
		param: { id: teamId, inviteId },
	})
	if (!response.ok) {
		throw new Error(`team invite delete failed: ${response.status}`)
	}
}

// fetch one team page by id. return gated or missing if there is no page to show
export type TeamPageResult =
	| { status: "visible"; team: TeamPageResponse }
	| { status: "gated"; teamName: string; hasRequestedToJoin: boolean }
	| { status: "missing" }

// whether the read asks for the visitors' shared copy with the user state beside it, which the team page merges into
// the copy. a paged read holds one zero-based page of the team's Topic Posts
type FetchTeamPageOptions = { isUserStateAsked?: boolean; isPaged?: boolean; topicPostsPage?: number }

export async function fetchTeamPage(
	teamId: string,
	{ isUserStateAsked = false, isPaged = true, topicPostsPage }: FetchTeamPageOptions = {},
): Promise<TeamPageResult> {
	const response = await apiClient().api.teams[":id"].page.$get({
		param: { id: teamId },
		query: {
			userState: isUserStateAsked ? "1" : undefined,
			...toTopicPostsPagedQuery({ isPaged, topicPostsPage }),
		},
	})
	if (response.ok) {
		return { status: "visible", team: await readApiResponse(teamPageResponse, response) }
	}

	// reject a failed read before replacing a shown team with an access result
	if (response.status !== 403 && response.status !== 404) {
		throw new Error(`team page load failed: ${response.status}`)
	}

	// a private team returns only its name, so its page can offer a non-member a way in. a rejection with no gate in
	// its body is a missing team
	const gate = await readApiResponse(teamGateResponse, response).catch(() => null)
	return gate ? { status: "gated", ...gate } : { status: "missing" }
}

/**
 * Fetches one zero-based page of a team's Topic Posts as the user may see them, rejecting a failed read.
 */
export async function fetchTeamTopicPostsPage(teamId: string, page: number): Promise<TopicPostCardsPage> {
	return readPageResponse(
		topicPostCardsPage,
		apiClient().api.teams[":id"]["topic-posts"].$get({
			param: { id: teamId },
			query: { page: String(page) },
		}),
		"team topic posts",
	)
}

/**
 * Fetches one zero-based page of a team's topic cards as the user may see them. Named topic kinds limit the page to
 * those kinds. A failed read rejects.
 */
export async function fetchTeamTopicCardsPage(
	teamId: string,
	page: number,
	topicFeedKindsQuery?: string,
): Promise<TeamTopicCardsPage> {
	return readPageResponse(
		teamTopicCardsPage,
		apiClient().api.teams[":id"]["topic-cards"].$get({
			param: { id: teamId },
			query: { page: String(page), topicKind: topicFeedKindsQuery },
		}),
		"team topic cards",
	)
}

/** Load the next members in join order or a numbered page in table order. */
export async function fetchTeamMembersPage(
	teamId: string,
	options: { cursor?: string; table?: TableQuery; signal?: AbortSignal } = {},
): Promise<TeamMembersPage> {
	return readPageResponse(
		teamMembersPage,
		apiClient().api.teams[":id"].members.$get(
			{
				param: { id: teamId },
				query: { cursor: options.cursor, ...(options.table ? toTableQuery(options.table) : {}) },
			},
			{ init: { signal: options.signal } },
		),
		"team members",
	)
}

/**
 * Fetches one zero-based page of a team's topic table as the user may see it, rejecting a failed read.
 */
export async function fetchTeamTopicsPage(teamId: string, page: number): Promise<TeamTopicsPage> {
	return readPageResponse(
		teamTopicsPage,
		apiClient().api.teams[":id"].topics.$get({ param: { id: teamId }, query: { page: String(page) } }),
		"team topics",
	)
}

// create a team, returning the new team's id or which way it was rejected
export async function sendCreateTeam(
	payload: CreateTeamPayload,
): Promise<{ teamId: string } | { rejection: CreateTeamRejection }> {
	// a request that never reaches the server is a failure
	const response = await apiClient()
		.api.teams.$post({ json: payload })
		.catch(() => null)
	if (!response) {
		return { rejection: "failed" }
	}
	if (response.ok) {
		// the id names both the new page and where an avatar upload goes
		const { teamId } = await readApiResponse(teamCreateResponse, response)
		return { teamId }
	}

	// a taken name and the daily team limit are each reported by status, and any other rejection is a failure
	if (response.status === 409) {
		return { rejection: "name-taken" }
	}
	return { rejection: response.status === 429 ? "quota" : "failed" }
}

// the leader's team edits: name, description, and the public toggle. a taken name names itself, and any other
// rejection or a request that never reaches the server is a failed save
export async function sendUpdateTeam(
	teamId: string,
	payload: UpdateTeamPayload,
): Promise<"name-taken" | "failed" | null> {
	// a request that never reaches the server is a failed save
	const response = await apiClient()
		.api.teams[":id"].$patch({ param: { id: teamId }, json: payload })
		.catch(() => null)
	if (!response) {
		return "failed"
	}

	// a taken name names itself, and any other rejected status is a failed save
	if (response.status === 409) {
		return "name-taken"
	}
	return response.ok ? null : "failed"
}

// whether a team name is already taken, for the form's on-blur check. the save still enforces for real
export async function fetchTeamNameTaken(name: string): Promise<boolean> {
	const response = await apiClient().api.teams["name-check"].$get({ query: { name } })
	if (!response.ok) {
		return false
	}
	const { isTaken } = await readApiResponse(teamNameTakenResponse, response)
	return isTaken
}

// delete the team, or hand it over: a team with other members survives under a new leader while the caller leaves
export async function sendDeleteTeam(teamId: string): Promise<TeamDeleteResponse | null> {
	try {
		const response = await apiClient().api.teams[":id"].$delete({ param: { id: teamId } })
		// return null for a failed delete, and the deleted or handed-over result otherwise
		if (!response.ok) {
			return null
		}
		return await readApiResponse(teamDeleteResponse, response)
	} catch {
		return null
	}
}

// add a user's topic to a team, returning the conflict message if it is already on a team
export async function sendAddTopicTeam(teamId: string, topicId: string): Promise<string | null> {
	const response = await apiClient().api.teams[":id"].topics.$post({ param: { id: teamId }, json: { topicId } })
	if (response.ok) {
		return null
	}
	return (await readApiErrorMessage(response)) ?? "That topic didn't get added. Try again."
}

// remove a topic from the team, returning false and showing an error if the api rejects the removal
export async function sendRemoveTopicFromTeam(teamId: string, topicId: string): Promise<boolean> {
	const response = await apiClient().api.teams[":id"].topics[":topicId"].$delete({ param: { id: teamId, topicId } })
	if (!response.ok) {
		showClientError("That topic didn't come off the team. Try again.")
	}
	return response.ok
}

// set a team member's role, throwing an error if the last-leader rule held it
export async function sendTeamMemberRole(teamId: string, userId: string, role: "leader" | "member"): Promise<void> {
	const response = await apiClient().api.teams[":id"].members[":userId"].role.$post({
		param: { id: teamId, userId },
		json: { role },
	})
	throwTeamMemberChangeError(response)
}

// remove a team member or leave, throwing an error if the last-leader rule held it
export async function sendRemoveTeamMember(teamId: string, userId: string): Promise<void> {
	const response = await apiClient().api.teams[":id"].members[":userId"].$delete({ param: { id: teamId, userId } })
	throwTeamMemberChangeError(response)
}

// a role change or a removal that failed. a 409 is the last-leader rule
function throwTeamMemberChangeError(response: { status: number; ok: boolean }): void {
	if (response.status === 409) {
		throw new Error("Promote another leader first. A team can't lose its last one.")
	}
	if (!response.ok) {
		throw new Error("That change didn't save. Try again.")
	}
}

// the team member's own visibility opt-out on one team
export async function setTeamMemberVisibility(teamId: string, userId: string, isMemberVisible: boolean): Promise<void> {
	const response = await apiClient().api.teams[":id"].members[":userId"]["member-visibility"].$post({
		param: { id: teamId, userId },
		json: { isMemberVisible },
	})
	if (!response.ok) {
		throw new Error("Your member visibility didn't save. Try again.")
	}
}

// create an invite link for a team. "limited" is the daily invite limit
export async function sendCreateTeamInvite(teamId: string, source: InviteSource): Promise<Invite | "limited"> {
	const response = await apiClient().api.teams[":id"].invites.$post({ param: { id: teamId }, json: { source } })
	if (response.status === 429) {
		return "limited"
	}
	// throw any other failure with the api's error message, or with the status if the body has none
	if (!response.ok) {
		throw new Error((await readApiErrorMessage(response)) ?? `invite create failed: ${response.status}`)
	}
	const { invite } = await readApiResponse(inviteCreateResponse, response)
	return invite
}

// upload a team's avatar. leader only, and a team with none shows its initials until one is uploaded
export async function sendTeamAvatar(teamId: string, avatarFile: File): Promise<string | null> {
	// send the image. a network failure fails the upload instead of throwing an error
	const body = new FormData()
	body.append("avatar", avatarFile)
	return sendTeamAvatarBody(teamId, body)
}

/**
 * Uploads a platform-prepared multipart team avatar.
 */
export async function sendTeamAvatarBody(teamId: string, body: FormData): Promise<string | null> {
	const response = await fetchApi(`/api/teams/${teamId}/avatar`, { method: "POST", body }).catch(() => null)
	if (!response) {
		return "failed"
	}

	// an accepted image has no rejection. a rejected one names itself, so the picker can show which way it went
	if (response.ok) {
		return null
	}
	return (await readApiErrorMessage(response)) ?? "failed"
}

// ask to join a team, which a leader answers from their team page
export async function sendJoinRequest(teamId: string): Promise<boolean> {
	const response = await apiClient().api.teams[":id"]["join-requests"].$post({ param: { id: teamId } })
	return response.ok
}

// take back the user's own request, removing the row the leaders see
export async function sendDeleteJoinRequest(teamId: string): Promise<void> {
	const response = await apiClient().api.teams[":id"]["join-requests"].me.$delete({ param: { id: teamId } })
	if (!response.ok) {
		throw new Error("Your request wasn't withdrawn. Try again.")
	}
}

// admit a requester, a leader's power. limited means the members list is already at its limit
export async function sendApproveJoinRequest(teamId: string, userId: string): Promise<"joined" | "limited" | "failed"> {
	const response = await apiClient().api.teams[":id"]["join-requests"][":userId"].approve.$post({
		param: { id: teamId, userId },
	})
	if (response.ok) {
		return "joined"
	}
	return response.status === 409 ? "limited" : "failed"
}

/** Reads the selected invitation window in the table's order. */
export async function fetchSentTeamInvites(
	signal: AbortSignal,
	table: TableQuery = {},
): Promise<TeamsPageResponse["sentInvites"]> {
	const response = await apiClient().api.teams["sent-invites"].$get(
		{ query: toTableQuery(table) },
		{ init: { signal } },
	)
	if (!response.ok) {
		throw new Error("Could not load team invitations")
	}
	return parseApiResponse(teamsPageResponse.shape.sentInvites, await response.json(), response.url)
}

// The response counts changes saved before the first rejection.
export async function sendTeamTopicChanges(
	teamId: string,
	changes: { topicId: string; action: "add" | "remove" }[],
): Promise<{ applied: number; rejection: string | null }> {
	const response = await apiClient().api.teams[":id"].topics.$patch({ param: { id: teamId }, json: { changes } })
	if (!response.ok) {
		throw new Error(`team topics failed: ${response.status}`)
	}
	return response.json()
}
