// a team's page read: the team page with its head, served to visitors from one copy per team, and to a signed-in
// non-member of a public team who asks for it from that copy with their own part beside it
import type { TeamUserState } from "@carlnotes/contracts/pageUserStates"
import type { TeamPageResponse, TeamTopicCardsPage, TeamTopicsPage } from "@carlnotes/contracts/teams"
import type { TopicPostCardsPage } from "@carlnotes/contracts/topicPosts"
import type { TopicFeedKind } from "@carlnotes/contracts/topics"
import { loadTeamPageAccess, type TeamPageAccess } from "@carlnotes/db/teamPageAccess"
import { readVisitorPage, toVisitorTeamPageKey } from "@carlnotes/db/visitorPageCaches"
import { reportError } from "@carlnotes/server/monitoring"
import { and } from "drizzle-orm"
import { loadTeamChatMentions } from "../chat/mentions"
import { toTopicCards } from "../home/topicCards"
import { readTopicUpdates } from "../news/readTopicUpdates"
import { loadTeamTopicCardRowPage } from "../profileCards"
import { toTeamPageHeadFromPage } from "../share/pageHead"
import { loadTopicsUserState } from "../topic/topicsUserState"
import { toTopicFeedKindFilter } from "../topicRowPages"
import { overlayUncheckedTeamAvatar } from "../uncheckedImageOverlays"
import { loadUserBlocksBetween } from "../userBlocks"
import {
	isAllTeamTopicsShown,
	loadTeamPage,
	loadTeamTopicPostCards,
	loadTeamTopicsPage,
	type TeamPageResult,
	toShownTeamTopicFilter,
} from "./teamPage"

// the user, null for a visitor, the team, whether the read asks for the visitors' copy with the user's own part, and the
// zero-based page of the Topic Posts, the first unless it names another
type ReadTeamPageReadOptions = {
	userId: string | null
	teamId: string
	isUserStateAsked?: boolean
	topicPostsPage?: number
}

/**
 * Returns a team's page read with its head: the whole page, the gate a private team shows a non-member, or no team at
 * all. A visitor's read of a page they may open is served from the team's copy, and so is the read of a signed-in
 * non-member of a public team with no pending invite who asks for it, with their own part beside it. Any other user's
 * read is built for them, with a leader's unchecked avatar, and never stored.
 */
export async function readTeamPageRead(options: ReadTeamPageReadOptions): Promise<TeamPageResult> {
	if (!options.userId) {
		return readVisitorTeamPageRead(options.teamId, options.topicPostsPage)
	}
	return readTeamWithUpdates(options, await readTeamPageWithoutUpdates(options))
}

async function readTeamWithUpdates(options: ReadTeamPageReadOptions, result: TeamPageResult): Promise<TeamPageResult> {
	if (result.status !== "visible" || (!result.team.isPublic && !result.team.role)) {
		return result
	}

	// read the current Team membership and reader blocks after resolving any shared visitor copy
	try {
		// the week's news of a team that holds any topic
		const teamTopicUpdates = result.team.topics.length
			? await readTopicUpdates({ teamId: options.teamId, userId: options.userId, window: "week", page: 1 })
			: { newsEvents: [], podcastEpisodes: [], cursor: "", total: 0, hasRecentUpdatesVideo: false }
		return { ...result, team: { ...result.team, teamTopicUpdates } }
	} catch (error) {
		// a failed news read leaves the page without its news
		reportError(error, "api-route", { teamId: options.teamId })
		return { ...result, team: { ...result.team, teamTopicUpdates: null } }
	}
}

async function readTeamPageWithoutUpdates({
	userId,
	teamId,
	isUserStateAsked = false,
	topicPostsPage,
}: ReadTeamPageReadOptions): Promise<TeamPageResult> {
	if (!userId) {
		return readVisitorTeamPageRead(teamId, topicPostsPage)
	}

	// a member, an invitee, and a reader of a private team read the page built for them, and so does a read that asks
	// for no shared copy
	const teamPageAccess = await loadTeamPageAccess(userId, teamId)
	if (!teamPageAccess) {
		return { status: "missing" }
	}

	// the page built for the reader, with a leader's unchecked avatar
	if (!isUserStateAsked || !isSharedCopyReader(teamPageAccess)) {
		const teamPageResult = await buildTeamPageRead({ userId, teamId, teamPageAccess, topicPostsPage })
		return teamPageResult.status === "visible"
			? { status: "visible", team: await overlayUncheckedTeamAvatar(teamPageResult.team, userId) }
			: teamPageResult
	}

	// anyone else reads the visitors' copy with their own part
	const visitorPageRead = await readVisitorTeamPageRead(teamId, topicPostsPage)
	if (visitorPageRead.status !== "visible") {
		return visitorPageRead
	}
	const userState = await loadTeamUserState({ userId, team: visitorPageRead.team, teamPageAccess })
	return { status: "visible", team: { ...visitorPageRead.team, userState } }
}

/**
 * Reads only the requested page of Topic Post cards, after checking the reader can open the team.
 */
export async function readTeamTopicPostCards(
	userId: string | null,
	teamId: string,
	page: number,
): Promise<TopicPostCardsPage | null> {
	const teamPageAccess = await loadOpenTeamPageAccess(userId, teamId)
	if (!teamPageAccess) {
		return null
	}
	const { topicPostCards, topicPostCardsPage } = await loadTeamTopicPostCards(
		teamId,
		Boolean(teamPageAccess.role),
		page,
	)
	return { topicPosts: topicPostCards, totalCount: topicPostCardsPage?.totalCount ?? topicPostCards.length }
}

// the reader, null for a visitor, the team, the zero-based page, and the one topic kind the page keeps, if any
type ReadTeamTopicCardsOptions = { userId: string | null; teamId: string; page: number; topicKind?: TopicFeedKind }

/**
 * Reads only the requested page of topic cards, of one topic kind if the read names one, after checking the reader can
 * open the team. A member reads every topic's card, and anyone else the public topics' cards alone.
 */
export async function readTeamTopicCards({
	userId,
	teamId,
	page,
	topicKind,
}: ReadTeamTopicCardsOptions): Promise<TeamTopicCardsPage | null> {
	const teamPageAccess = await loadOpenTeamPageAccess(userId, teamId)
	if (!teamPageAccess) {
		return null
	}

	// the page of the cards that the reader sees, of one topic kind if the read names one
	const topicFilter = and(
		toShownTeamTopicFilter({ teamId, isAllTopicsShown: Boolean(teamPageAccess.role) }),
		toTopicFeedKindFilter(topicKind),
	)
	const { rows: topicRows, position: topicCardsPagePosition } = await loadTeamTopicCardRowPage(topicFilter, page)
	return { topicCards: await toTopicCards(topicRows, userId), totalCount: topicCardsPagePosition.totalCount }
}

/**
 * Reads only the requested page of the topic table, after checking the reader can open the team. A member or someone
 * with a pending invite reads every topic, and anyone else the public ones alone.
 */
export async function readTeamTopics(
	userId: string | null,
	teamId: string,
	page: number,
): Promise<TeamTopicsPage | null> {
	const teamPageAccess = await loadOpenTeamPageAccess(userId, teamId)
	if (!teamPageAccess) {
		return null
	}

	// the page of the topics the reader sees
	const isAllTopicsShown = isAllTeamTopicsShown(teamPageAccess)
	const { topics, totalCount } = await loadTeamTopicsPage({ userId, teamId, isAllTopicsShown, page })
	return { topics, totalCount }
}

// what the reader is to a team whose page opens for them, or null for a team that is missing or does not open
async function loadOpenTeamPageAccess(userId: string | null, teamId: string): Promise<TeamPageAccess | null> {
	const teamPageAccess = await loadTeamPageAccess(userId, teamId)
	return teamPageAccess?.canOpen ? teamPageAccess : null
}

// whether the user reads a public team's page as a visitor does: no member and no invitee
function isSharedCopyReader(teamPageAccess: TeamPageAccess): boolean {
	return teamPageAccess.team.isPublic && !teamPageAccess.role && !teamPageAccess.isInvited
}

// a visitor's read of a team's page, from the team's copy, which only a page a visitor may open fills. the copy holds
// the first page of the Topic Posts, and a later page reads just its own Topic Posts
async function readVisitorTeamPageRead(teamId: string, topicPostsPage = 0): Promise<TeamPageResult> {
	const cached = await readVisitorPage({
		key: toVisitorTeamPageKey(teamId),
		pageKind: "team",
		load: async () =>
			readTeamWithUpdates(
				{ userId: null, teamId },
				await buildTeamPageRead({ userId: null, teamId, topicPostsPage: 0 }),
			),
		isShared: (teamPageResult) => teamPageResult.status === "visible" && teamPageResult.team.teamTopicUpdates !== null,
	})
	if (
		cached.status !== "visible" ||
		!cached.team.topicPostCardsPage ||
		cached.team.topicPostCardsPage.page === topicPostsPage
	) {
		return cached
	}

	// a first page that holds every Topic Post is also the last page of a later read
	if (cached.team.topicPostCardsPage.totalCount === cached.team.topicPostCards.length) {
		return cached
	}

	// the cached members, media, and weekly updates stay when only the page of Topic Posts differs
	const cards = await loadTeamTopicPostCards(teamId, false, topicPostsPage)
	return { ...cached, team: { ...cached.team, ...cards } }
}

// the user, the visitors' copy of the team page, and what the user is to the team
type LoadTeamUserStateOptions = { userId: string; team: TeamPageResponse; teamPageAccess: TeamPageAccess }

// the user's own part of a team page they are not a member of: their join request, their unseen chat mentions, and the
// topics' part
async function loadTeamUserState({ userId, team, teamPageAccess }: LoadTeamUserStateOptions): Promise<TeamUserState> {
	const [{ userBlockUserIds }, chatMentionsByTeam] = await Promise.all([
		loadUserBlocksBetween(userId),
		loadTeamChatMentions(userId, [team.teamId]),
	])
	const topicsUserState = await loadTopicsUserState({
		userId,
		isInUserBlock: userBlockUserIds.size > 0,
		topics: team.topics,
		topicCards: team.topicCards,
	})
	return {
		...topicsUserState,
		hasRequestedToJoin: teamPageAccess.hasRequestedToJoin,
		chatMentions: chatMentionsByTeam.get(team.teamId) ?? [],
	}
}

// the reader, null for a visitor, the team, and what the reader is to it if it is already loaded
type BuildTeamPageReadOptions = {
	userId: string | null
	teamId: string
	teamPageAccess?: TeamPageAccess
	topicPostsPage?: number
}

// build the page, then a public team's head from the team's row and the page
async function buildTeamPageRead({
	userId,
	teamId,
	teamPageAccess,
	topicPostsPage,
}: BuildTeamPageReadOptions): Promise<TeamPageResult> {
	// what the reader is to the team, read here unless the caller already did
	const loadedTeamPageAccess = teamPageAccess ?? (await loadTeamPageAccess(userId, teamId))
	if (!loadedTeamPageAccess) {
		return { status: "missing" }
	}

	// the page, and the head only a public team's visible page includes
	const teamPageResult = await loadTeamPage(userId, teamId, loadedTeamPageAccess, { topicPostsPage })
	const { team } = loadedTeamPageAccess
	if (teamPageResult.status !== "visible" || !team.isPublic) {
		return teamPageResult
	}
	return {
		status: "visible",
		team: { ...teamPageResult.team, head: toTeamPageHeadFromPage(team, teamPageResult.team) },
	}
}
