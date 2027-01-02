// the team contracts: the teams page rows, the team page, and the responses its write routes return
import { z } from "zod"
import { cardsPagePosition, optionalCardsPageNumber, pagedQuery, toCardsListPage } from "./cardPages"
import { chatMention } from "./chat"
import { avatarSources, teamRoles } from "./enums"
import { podcastEpisodeCard, topicCard } from "./home"
import { pageHead } from "./pageHead"
import { teamUserState } from "./pageUserStates"
import { tableQuery } from "./pagination"
import { profileIdentity, topic } from "./profiles"
import { socialId } from "./social"
import { teamIdentity } from "./teamIdentity"
import { displayEnum } from "./tolerantReads"
import { topicPostCard } from "./topicPosts"
import { topicUpdatesResponse } from "./topicUpdates"

// the fields every teams page row shows, shared by memberships and received invitations
const teamRowFields = teamIdentity.extend({
	isPublic: z.boolean(),
	// the description, which the table truncates into its own column
	description: z.string().nullable(),
	// the active members and held topics, whose counts open the row's subtables
	memberCount: z.number(),
	topicCount: z.number(),
	// this month's spend in cents across the team's topics, split by what produced it
	scanSpendCents: z.number(),
	chatSpendCents: z.number(),
})

export type TeamRowFields = z.infer<typeof teamRowFields>

// one row of the teams summary: a team the user belongs to and their role
export const teamSummary = teamRowFields.extend({
	role: z.enum(teamRoles),
	// whether the user is the team's only active leader, whose leave toggle points at the members instead
	isOnlyLeader: z.boolean(),
	// whether this is the user's default team, the led team they joined first, which a public or invite topic goes
	// on. absent on a team the user does not lead
	isDefaultTeam: z.boolean().optional(),
	// who invited the user onto the team, for the summary's Invited by column. null joined on their own
	invitedBy: profileIdentity.nullable(),
	// the user's unseen mentions in the team's own chat room, latest first, counted on the name's badge
	chatMentions: z.array(chatMention),
})

export type TeamSummary = z.infer<typeof teamSummary>
export const teamSummariesPage = z.object({ teams: z.array(teamSummary), nextCursor: z.string().nullable() })
export type TeamSummariesPage = z.infer<typeof teamSummariesPage>

/** Keep existing full-list consumers working while each read enriches just one page. */
export async function collectTeamSummaries<Page extends { teams: TeamSummary[]; nextCursor?: string | null }>(
	firstPage: Page,
	loadNext: (cursor: string) => Promise<{ teams: TeamSummary[]; nextCursor?: string | null }>,
): Promise<Page> {
	if (!firstPage.nextCursor) {
		return firstPage
	}

	// Accumulate in order and propagate any failure to the caller.
	const teams = [...firstPage.teams]
	let nextCursor: string | null | undefined = firstPage.nextCursor
	while (nextCursor) {
		const teamPage = await loadNext(nextCursor)
		teams.push(...teamPage.teams)
		nextCursor = teamPage.nextCursor
	}
	// Preserve the first page’s invitations and profile fields.
	return { ...firstPage, teams, nextCursor: null }
}
export const adminUserTeamsQuery = z.object({ cursor: z.string().min(1).max(1024).optional() })

// one member of a team page
const teamMember = z.object({
	cursor: z.string().optional(),
	userId: z.string(),
	username: z.string(),
	avatarSource: displayEnum(avatarSources).nullable(),
	avatarVersion: z.string().nullable(),
	role: z.enum(teamRoles),
	isMemberVisible: z.boolean(),
	// false is a request to join, shown to team leaders who can activate a new member
	isActive: z.boolean(),
})

export type TeamMember = z.infer<typeof teamMember>

const teamMemberTotals = z.object({
	rowCount: z.number(),
	activeCount: z.number(),
	leaderCount: z.number(),
	shownCount: z.number(),
})
export type TeamMemberTotals = z.infer<typeof teamMemberTotals>
export type AdminTeamMembersPage = { members: TeamMember[]; nextCursor: string | null; totals: TeamMemberTotals }
export const teamMembersPageQuery = tableQuery.extend({ cursor: z.string().min(1).max(1024).optional() })

export const teamMembersPage = z.object({
	members: z.array(teamMember),
	memberTotals: teamMemberTotals,
	nextMembersCursor: z.string().nullable(),
	hiddenMemberCount: z.number(),
})
export type TeamMembersPage = z.infer<typeof teamMembersPage>

// the team page payload
export const teamPageResponse = teamIdentity.extend({
	teamTopicUpdates: topicUpdatesResponse.nullable().optional(),
	description: z.string().nullable(),
	isPublic: z.boolean(),
	// the version of the avatar this leader uploaded, shown to them alone until its image moderation can run. absent
	// with none unchecked, and from an api older than the field. avatarVersion stays the avatar everyone else sees
	uncheckedAvatarVersion: z.string().optional(),
	// what the user is to this team, which decides the leader controls and the full team
	role: z.enum(teamRoles).nullable(),
	// whether the user has asked to join, which flips the join button to a withdraw
	hasRequestedToJoin: z.boolean(),
	members: z.array(teamMember),
	memberTotals: teamMemberTotals.optional(),
	nextMembersCursor: z.string().nullable().optional(),
	// how many members opted out of the public members list, so the team never appears smaller than it is
	hiddenMemberCount: z.number(),
	// the user's unseen chat mentions in the team's chat room, latest first, for the title badge and the pill
	chatMentions: z.array(chatMention),
	// one page of the same profile-shaped rows the profile page's topic table renders, its own topics first, then oldest
	// first, and which page it is with how many the whole table holds. the position is absent from an api older than
	// the field, whose rows were the whole table
	topics: z.array(topic),
	topicsPage: cardsPagePosition.optional(),
	// one page of those topics as cards, member or public, the ones their owners featured on their profiles first, then
	// the rest in the home's trending order, and which page it is with how many cards the whole section holds. the
	// position is absent from an api older than the field, whose cards were the whole section
	topicCards: z.array(topicCard),
	topicCardsPage: cardsPagePosition.optional(),
	// the published podcast episodes of those topics that have a ready film, as film cards: the films their topics'
	// owners featured on their profiles first, then the most listened one of each other topic. optional, so a released app
	// reads a payload without them. the field's name must not change, because the frozen api contract reads it
	topicPodcastEpisodeVideoCards: z.array(podcastEpisodeCard).optional(),
	// the published podcast episodes of those topics as cards: the featured ones first, then the most listened one of
	// each other topic
	podcastEpisodeCards: z.array(podcastEpisodeCard),
	// one page of the published Topic Posts of those topics as cards: the ones their authors featured on their profiles
	// first in their order, then the rest newest first
	topicPostCards: z.array(topicPostCard),
	// which page topicPostCards holds, and how many the whole section holds. absent from an api older than the field
	topicPostCardsPage: cardsPagePosition.optional(),
	// the team page's head, which a public team's page renders, and the team's saved Visitors count. absent from an
	// api older than the fields
	head: pageHead.optional(),
	viewerCount: z.number().int().nonnegative().optional(),
	// the user state, for a signed-in reader who asked for the shared copy and shares the visitors' copy. absent for
	// anyone else
	userState: teamUserState.optional(),
})

export type TeamPageResponse = z.infer<typeof teamPageResponse>

/** Count active members across pages, including those who opted out of the public list. */
export function toTeamMemberCount(
	team: Pick<TeamPageResponse, "memberTotals" | "members" | "hiddenMemberCount">,
): number {
	return (
		(team.memberTotals?.activeCount ?? team.members.filter((member) => member.isActive).length) + team.hiddenMemberCount
	)
}

// one later page of a team's topic cards, and how many cards the whole section holds
export const teamTopicCardsPage = toCardsListPage("topicCards", topicCard)

export type TeamTopicCardsPage = z.infer<typeof teamTopicCardsPage>

// one later page of a team's topic table, and how many rows the whole table holds
export const teamTopicsPage = toCardsListPage("topics", topic)

export type TeamTopicsPage = z.infer<typeof teamTopicsPage>

// a team page read's query: a read that asks for the visitors' shared copy with the user state beside it, which the
// apps merge into the copy. a read without it, a released app's, takes the page built for the user. a read holds one
// zero-based page of the team's Topic Posts, the first unless it names another
export const teamPageQuery = z.object({
	userState: z.literal("1").optional(),
	...pagedQuery.shape,
	topicPostsPage: optionalCardsPageNumber,
})

// the gate a private team shows a non-member: its name, and whether the user has already asked to join
export const teamGateResponse = z.object({ teamName: z.string(), hasRequestedToJoin: z.boolean() })

// the teams index: memberships and both directions of invitations
export const teamsPageResponse = z.object({
	receivedInviteCount: z.number().optional(),
	receivedInvitesCursor: z.string().nullable().optional(),
	nextCursor: z.string().nullable().optional(),
	teams: z.array(teamSummary),
	// the team invitations waiting for an answer, each naming its sender. the page links only where it opens
	receivedInvites: z.array(
		teamRowFields.extend({
			inviteId: z.string(),
			sender: profileIdentity.nullable(),
			invitedAt: z.string(),
		}),
	),
	// the invitations the user sent, each naming who it reached and whether they joined
	sentInviteCount: z.number().optional(),
	sentInvites: z.array(
		teamIdentity.extend({
			inviteId: z.string(),
			// the email address it was sent to, or the account for a username invite
			inviteeEmail: z.string().nullable(),
			invitee: profileIdentity.nullable(),
			invitedAt: z.string(),
			joinedAt: z.string().nullable(),
			acceptedCount: z.number().optional(),
			rowCount: z.number().optional(),
		}),
	),
})

export type TeamsPageResponse = z.infer<typeof teamsPageResponse>

type ReceivedTeamInvites = Pick<TeamsPageResponse, "receivedInvites" | "receivedInvitesCursor" | "receivedInviteCount">

/** Continue received invitations independently from the member and sent lists. */
export async function collectReceivedTeamInvites<Page extends ReceivedTeamInvites>(
	firstPage: Page,
	read: (cursor: string) => Promise<ReceivedTeamInvites>,
): Promise<Page> {
	if (!firstPage.receivedInvitesCursor) {
		return firstPage
	}
	// Preserve the first page's total and order.
	const receivedInvites = [...firstPage.receivedInvites]
	let nextInviteCursor: string | null | undefined = firstPage.receivedInvitesCursor
	while (nextInviteCursor) {
		const invitePage = await read(nextInviteCursor)
		receivedInvites.push(...invitePage.receivedInvites)
		nextInviteCursor = invitePage.receivedInvitesCursor
	}
	// Mark the assembled list complete.
	return { ...firstPage, receivedInvites, receivedInvitesCursor: null }
}

// what the name check returns: whether another team already has the name
export const teamNameTakenResponse = z.object({ isTaken: z.boolean() })

// what creating a team returns: the id that names the new page and where an avatar upload goes
export const teamCreateResponse = z.object({ teamId: z.string() })

// what deleting a team returns: the team is gone, or it survived under a new leader while the caller left
export const teamDeleteResponse = z.discriminatedUnion("status", [
	z.object({ status: z.literal("deleted") }),
	z.object({ status: z.literal("handedOver"), newLeaderUsername: z.string() }),
])

export type TeamDeleteResponse = z.infer<typeof teamDeleteResponse>

/**
 * Returns the heading shown above a team's details.
 */
export function toTeamPageTitle(teamName: string): string {
	return `${teamName} Coffeehouse`
}

/**
 * Returns teams in alphabetical order by name, ignoring case and accents.
 */
export function toAlphabeticalTeams<Team extends { name: string }>(teams: Team[]): Team[] {
	return [...teams].sort((first, second) => first.name.localeCompare(second.name, undefined, { sensitivity: "base" }))
}

export const TEAM_INVITES_PAGE_SIZE = 100
export const sentTeamInvitesQuery = tableQuery.extend({ page: z.coerce.number().int().min(0).max(10000000) })
export const teamsQuery = z.object({
	receivedInvitesCursor: z.string().min(1).max(2048).optional(),
	cursor: z.string().min(1).max(2048).optional(),
	deferSentInvites: z.literal("1").optional(),
})
export const TEAM_TOPIC_CHANGE_BATCH_SIZE = 50
export const teamTopicChanges = z.object({
	changes: z
		.array(z.object({ topicId: socialId, action: z.enum(["add", "remove"]) }))
		.min(1)
		.max(TEAM_TOPIC_CHANGE_BATCH_SIZE),
})
