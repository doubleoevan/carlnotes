// the team page read: the team, its members, its topics, and what the user may do on it
import { toAvatarKeyVersion, toAvatarVersion } from "@carlnotes/contracts/avatars"
import { type CardsPagePosition, TOPIC_TABLE_PAGE_SIZE } from "@carlnotes/contracts/cardPages"
import type { TableQuery } from "@carlnotes/contracts/pagination"
import type { TeamMembersPage, TeamPageResponse, TeamTopicsPage } from "@carlnotes/contracts/teams"
import { db } from "@carlnotes/db"
import { toOwnedOrSharedTopicFilter } from "@carlnotes/db/memberTeamTopics"
import { teamMembers } from "@carlnotes/db/schema/teams"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { loadTeamPageAccess, type TeamPageAccess } from "@carlnotes/db/teamPageAccess"
import { and, asc, eq, type SQL, sql } from "drizzle-orm"
import { isLeaderRole } from "../authorization"
import { loadTeamChatMentions } from "../chat/mentions"
import {
	parseJsonCursor,
	timedRowCursor,
	toCursorTimestamp,
	toJsonCursor,
	toTimedRowCursorFilter,
	toTimedRowPage,
} from "../cursors"
import { toNameSortColumn, toPageWindow, toSortOrder } from "../tableSorts"
import { toTopicTableRows } from "../topic/topicTableRows"
import { loadProfileOrderTopicPostPage, toTopicPostCards } from "../topicPost/topicPostCards"
import { loadClampedPage, loadTopicRowPage } from "../topicRowPages"
import { loadTeamCards } from "./teamCards"

// a team page as one user may see it: the whole page, the gate a private team shows a non-member, or no team at all
export type TeamPageResult =
	| { status: "visible"; team: TeamPageResponse }
	| { status: "gated"; teamName: string; hasRequestedToJoin: boolean }
	| { status: "missing" }

const TEAM_MEMBERS_PAGE_SIZE = 50
type MemberPage = { cursor?: { at: string; id: string } | null; table?: TableQuery }

/** Load a later page only if the reader can still open this team. */
export async function readTeamMembers({
	userId,
	teamId,
	cursor,
	...table
}: TableQuery & { userId: string | null; teamId: string; cursor?: string }): Promise<
	TeamMembersPage | null | "invalidCursor"
> {
	// Keep cursor and numbered table requests separate.
	const boundary = cursor ? parseJsonCursor(timedRowCursor, cursor) : null
	if (cursor && (!boundary || table.sortKey || table.page)) {
		return "invalidCursor"
	}
	const access = await loadTeamPageAccess(userId, teamId)
	return access?.canOpen ? loadTeamMemberRows(access, { cursor: boundary, table }) : null
}

// Read a team in join order unless a table requests an explicit sort.
async function loadTeamMemberRows(
	{ team, role }: TeamPageAccess,
	{ cursor = null, table = {} }: MemberPage = {},
): Promise<TeamMembersPage> {
	// Show join requests to leaders alone and hide private rows from visitors.
	const teamFilter = eq(teamMembers.teamId, team.id)
	const active = eq(teamMembers.isActive, true)
	const visible = eq(teamMembers.isMemberVisible, true)
	const filter = and(teamFilter, role && isLeaderRole(role) ? undefined : active, role ? undefined : visible)
	const after = toTimedRowCursorFilter({
		timedRowCursor: cursor,
		timeColumn: teamMembers.createdAt,
		idColumn: teamMembers.userId,
		direction: "after",
	})

	// Break ties in every order by join time and user ID.
	const order = toSortOrder(table, {
		member: toNameSortColumn(sql`${users.username}`),
		role: sql`${teamMembers.role}::text`,
		visibility: sql`${teamMembers.isMemberVisible}`,
		active: sql`${teamMembers.isActive}`,
	})
	const { offset, pageSize } = toPageWindow({
		...table,
		pageSize: Math.min(table.pageSize ?? TEAM_MEMBERS_PAGE_SIZE, TEAM_MEMBERS_PAGE_SIZE),
	})

	// Count the full visible list and active members separately for the table footers.
	const included = role ? sql`true` : visible
	const [[counts], pageRowsPlusOne] = await Promise.all([
		db
			.select({
				rowCount: sql`count(*) filter(where ${included})`.mapWith(Number),
				activeCount: sql`count(*) filter(where ${included} and ${active})`.mapWith(Number),
				leaderCount: sql`count(*) filter(where ${included} and ${active} and ${teamMembers.role}='leader')`.mapWith(
					Number,
				),
				shownCount: sql`count(*) filter(where ${active} and ${visible})`.mapWith(Number),
				hiddenMemberCount: sql`count(*) filter(where not (${included}) and ${active})`.mapWith(Number),
			})
			.from(teamMembers)
			.where(and(teamFilter, role && isLeaderRole(role) ? undefined : active)),
		db
			.select({
				id: teamMembers.userId,
				at: toCursorTimestamp(teamMembers.createdAt),
				username: users.username,
				avatarSource: users.avatarSource,
				avatarKey: users.avatarKey,
				role: teamMembers.role,
				isMemberVisible: teamMembers.isMemberVisible,
				isActive: teamMembers.isActive,
			})
			.from(teamMembers)
			.innerJoin(users, eq(users.id, teamMembers.userId))
			.where(and(filter, after))
			.orderBy(...order, asc(teamMembers.createdAt), asc(teamMembers.userId))
			.limit(pageSize + 1)
			.offset(offset),
	])

	// Keep a boundary for a tool result shortened by its text budget.
	const { pageRows, nextCursor } = toTimedRowPage({ pageRowsPlusOne, pageSize })
	const members = pageRows.map(({ id, at, avatarKey, ...member }) => ({
		...member,
		userId: id,
		avatarVersion: toAvatarVersion({ ...member, avatarKey }),
		cursor: order.length ? undefined : toJsonCursor({ at, id }),
	}))
	// Separate the public hidden count from the visible table's totals.
	const { hiddenMemberCount, ...memberTotals } = counts ?? {
		rowCount: 0,
		activeCount: 0,
		leaderCount: 0,
		shownCount: 0,
		hiddenMemberCount: 0,
	}
	return {
		members,
		memberTotals,
		hiddenMemberCount,
		nextMembersCursor: order.length ? null : nextCursor,
	}
}

// the zero-based page of the team's Topic Posts
type TeamPagePages = { topicPostsPage?: number; memberPage?: MemberPage }

/**
 * Loads a team's page as the user may see it, with one page of each list it pages, or the gate a private team shows a
 * non-member. A caller that already loaded what the user is to the team passes it.
 */
export async function loadTeamPage(
	userId: string | null,
	teamId: string,
	loadedTeamPageAccess?: TeamPageAccess,
	{ topicPostsPage = 0, memberPage }: TeamPagePages = {},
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

	// Read just the first page of each list alongside the team's cards and mentions.
	const [membersPage, topicTablePage, { topicVideoCards, ...teamCards }, chatMentionsByTeam] = await Promise.all([
		loadTeamMemberRows(teamPageAccess, memberPage),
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

	// build the page from the members and topics the user may see
	const teamPage: TeamPageResponse = {
		teamId: team.id,
		name: team.name,
		description: team.description,
		isPublic: team.isPublic,
		avatarVersion: toAvatarKeyVersion(team.avatarKey),
		role,
		hasRequestedToJoin,
		...membersPage,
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
 * Returns the ids of one zero-based page of the topics a team holds, its own first, then oldest first, with where the
 * page sits.
 */
export async function loadTeamTopicIdsPage(
	teamId: string,
	page: number,
): Promise<{ topicIds: string[] } & CardsPagePosition> {
	const topicFilter = toOwnedOrSharedTopicFilter([teamId])
	const { rows, position } = await loadClampedPage({
		page,
		pageSize: TOPIC_TABLE_PAGE_SIZE,
		loadPageRows: (handle, pageIndex) =>
			handle
				.select({ id: topics.id, totalCount: sql<number>`count(*) over ()`.mapWith(Number) })
				.from(topics)
				.where(topicFilter)
				.orderBy(toOwnTeamTopicsFirstOrder(teamId), asc(topics.createdAt), asc(topics.id))
				.limit(TOPIC_TABLE_PAGE_SIZE)
				.offset(pageIndex * TOPIC_TABLE_PAGE_SIZE),
		loadListCounts: async (handle) => ({ totalCount: await handle.$count(topics, topicFilter), featuredCount: 0 }),
	})
	return { topicIds: rows.map((topicRow) => topicRow.id), ...position }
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
