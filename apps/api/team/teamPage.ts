// the team page read: the team, its members, its topics, and what the user may do on it
import { toAvatarKeyVersion, toAvatarVersion } from "@carlnotes/contracts/avatars"
import { type CardsPagePosition, TOPIC_TABLE_PAGE_SIZE } from "@carlnotes/contracts/cardPages"
import type { TeamPageResponse, TeamTopicsPage } from "@carlnotes/contracts/teams"
import { db } from "@carlnotes/db"
import { toOwnedOrSharedTopicFilter } from "@carlnotes/db/memberTeamTopics"
import { teamMembers } from "@carlnotes/db/schema/teams"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { loadTeamPageAccess, type TeamPageAccess } from "@carlnotes/db/teamPageAccess"
import { and, asc, eq, type SQL, sql } from "drizzle-orm"
import { isLeaderRole } from "../authorization"
import { loadTeamChatMentions } from "../chat/mentions"
import { toTopicTableRows } from "../topic/topicTableRows"
import { loadProfileOrderTopicPostPage, toTopicPostCards } from "../topicPost/topicPostCards"
import { loadTopicRowPage } from "../topicRowPages"
import { loadTeamCards } from "./teamCards"

// a team page as one user may see it: the whole page, the gate a private team shows a non-member, or no team at all
export type TeamPageResult =
	| { status: "visible"; team: TeamPageResponse }
	| { status: "gated"; teamName: string; hasRequestedToJoin: boolean }
	| { status: "missing" }

// the zero-based page of the team's Topic Posts
type TeamPagePages = { topicPostsPage?: number }

/**
 * Loads a team's page as the user may see it, with one page of each list it pages, or the gate a private team shows a
 * non-member. A caller that already loaded what the user is to the team passes it.
 */
export async function loadTeamPage(
	userId: string | null,
	teamId: string,
	loadedTeamPageAccess?: TeamPageAccess,
	{ topicPostsPage = 0 }: TeamPagePages = {},
): Promise<TeamPageResult> {
	// check access before reading the page, unless the caller already did
	const teamPageAccess = loadedTeamPageAccess ?? (await loadTeamPageAccess(userId, teamId))
	if (!teamPageAccess) {
		return { status: "missing" }
	}

	// a private team shows only its gate to someone its page does not open for
	const { team, role, hasRequestedToJoin } = teamPageAccess
	const isMember = Boolean(role)
	if (!teamPageAccess.canOpen) {
		return { status: "gated", teamName: team.name, hasRequestedToJoin }
	}

	// only a leader sees who asked to join
	const isTeamLeader = isMember && isLeaderRole(role)

	// the team page's independent reads run together: the members, one page of the topic table, which lists every topic
	// to a member or someone with a pending invite and the public ones to anyone else, the cards, which show every topic
	// to a member and the public ones to anyone else, a pending invitee included, and the user's chat mentions
	const [memberRows, topicTablePage, { topicVideoCards, ...teamCards }, chatMentionsByTeam] = await Promise.all([
		// the activated members, with the requests to join for a leader alone
		db
			.select({
				userId: users.id,
				username: users.username,
				avatarSource: users.avatarSource,
				avatarKey: users.avatarKey,
				role: teamMembers.role,
				isMemberVisible: teamMembers.isMemberVisible,
				isActive: teamMembers.isActive,
			})
			.from(teamMembers)
			.innerJoin(users, eq(users.id, teamMembers.userId))
			.where(and(eq(teamMembers.teamId, team.id), isTeamLeader ? undefined : eq(teamMembers.isActive, true)))
			.orderBy(teamMembers.createdAt),
		loadTeamTopicsPage({
			userId,
			teamId: team.id,
			isAllTopicsShown: isAllTeamTopicsShown(teamPageAccess),
			page: 0,
		}),
		loadTeamCards({
			topicFilter: toShownTeamTopicFilter({ teamId: team.id, isAllTopicsShown: isMember }),
			userId,
			topicCardsPage: 0,
			topicPostsPage,
		}),
		loadTeamChatMentions(userId, [team.id]),
	])

	// a member sees every row read, and anyone else the visible ones with a count of the hidden. a non-member reads
	// activated rows alone, so a request to join never shows through the number
	const shownMembers = isMember ? memberRows : memberRows.filter((memberRow) => memberRow.isMemberVisible)
	const hiddenActiveCount = memberRows.length - shownMembers.length

	// build the page from the members and topics the user may see
	const teamPage: TeamPageResponse = {
		teamId: team.id,
		name: team.name,
		description: team.description,
		isPublic: team.isPublic,
		avatarVersion: toAvatarKeyVersion(team.avatarKey),
		role,
		hasRequestedToJoin,
		members: shownMembers.map((memberRow) => ({
			userId: memberRow.userId,
			username: memberRow.username,
			avatarSource: memberRow.avatarSource,
			avatarVersion: toAvatarVersion(memberRow),
			role: memberRow.role,
			isMemberVisible: memberRow.isMemberVisible,
			isActive: memberRow.isActive,
		})),
		hiddenMemberCount: hiddenActiveCount,
		chatMentions: chatMentionsByTeam.get(team.id) ?? [],
		topics: topicTablePage.topics,
		topicsPage: { page: topicTablePage.page, totalCount: topicTablePage.totalCount },
		...teamCards,
		topicPodcastEpisodeVideoCards: topicVideoCards,
		viewerCount: team.viewerCount,
	}
	return { status: "visible", team: teamPage }
}

/**
 * Returns the topics a team holds: its own plus the ones shared into it.
 */
export function loadTeamTopics(teamId: string): Promise<(typeof topics.$inferSelect)[]> {
	// one read of its own topics and the shared ones, its own first
	return db
		.select()
		.from(topics)
		.where(toOwnedOrSharedTopicFilter([teamId]))
		.orderBy(toOwnTeamTopicsFirstOrder(teamId))
}

// the order of a team's topics that puts its own before the ones shared into it
function toOwnTeamTopicsFirstOrder(teamId: string): SQL {
	return sql`${topics.teamId} is not distinct from ${teamId} desc`
}

/**
 * Returns whether a team's topic table lists every one of its topics to the reader: to a member or someone with a
 * pending invite. Anyone else reads the public ones alone.
 */
export function isAllTeamTopicsShown(teamPageAccess: TeamPageAccess): boolean {
	return Boolean(teamPageAccess.role) || teamPageAccess.isInvited
}

// the reader, the team, whether the table lists every one of the team's topics or the public ones alone, and the
// zero-based page
type LoadTeamTopicsPageOptions = { userId: string | null; teamId: string; isAllTopicsShown: boolean; page: number }

/**
 * Loads one zero-based page of a team's topic table: its own topics first, then oldest first, with where the page
 * sits. A member or someone with a pending invite reads every topic, and anyone else the public ones alone.
 */
export async function loadTeamTopicsPage({
	userId,
	teamId,
	isAllTopicsShown,
	page,
}: LoadTeamTopicsPageOptions): Promise<TeamTopicsPage & CardsPagePosition> {
	const { rows: topicRows, position: topicsPagePosition } = await loadTopicRowPage({
		topicFilter: toShownTeamTopicFilter({ teamId, isAllTopicsShown }),
		order: [toOwnTeamTopicsFirstOrder(teamId), asc(topics.createdAt)],
		page,
		pageSize: TOPIC_TABLE_PAGE_SIZE,
	})
	return { topics: await toTopicTableRows(topicRows, userId), ...topicsPagePosition }
}

// the team, and whether the reader sees every one of its topics or the public ones alone
type ShownTeamTopicFilterOptions = { teamId: string; isAllTopicsShown: boolean }

/**
 * Returns the filter of the topics a team holds, its own plus the ones shared into it, that a reader sees: every one
 * of them if all are shown, and the public ones alone otherwise.
 */
export function toShownTeamTopicFilter({ teamId, isAllTopicsShown }: ShownTeamTopicFilterOptions): SQL | undefined {
	return and(toOwnedOrSharedTopicFilter([teamId]), isAllTopicsShown ? undefined : eq(topics.visibility, "public"))
}

/**
 * Loads one zero-based page of the cards of a team's published Topic Posts, of every one of its topics for a member
 * and of its public topics for anyone else, a pending invitee included, with where the page sits.
 */
export async function loadTeamTopicPostCards(
	teamId: string,
	isMember: boolean,
	page: number,
): Promise<Pick<TeamPageResponse, "topicPostCards" | "topicPostCardsPage">> {
	const posts = await loadProfileOrderTopicPostPage(
		toShownTeamTopicFilter({ teamId, isAllTopicsShown: isMember }),
		page,
	)
	return { topicPostCards: await toTopicPostCards(posts.rows), topicPostCardsPage: posts.position }
}
