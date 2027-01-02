// a profile's page read: the head, the profile, and the first page of the week's news, served to visitors and to
// every signed-in reader of someone else's profile but an admin from one copy per profile
import {
	type ProfilePageRead,
	profilePageQuery,
	profilePageReadQuery,
	profileTopicCardsQuery,
} from "@carlnotes/contracts/pageReads"
import type { ProfileUserState } from "@carlnotes/contracts/pageUserStates"
import type { ProfileResponse } from "@carlnotes/contracts/profilePage"
import type { TopicPostCardsPage } from "@carlnotes/contracts/topicPosts"
import { loadProfileReadAccess, type ProfileReadAccess } from "@carlnotes/db/profileReadAccess"
import { readVisitorPage, toVisitorProfilePageKey } from "@carlnotes/db/visitorPageCaches"
import { zValidator } from "@hono/zod-validator"
import { and } from "drizzle-orm"
import { Hono } from "hono"
import { loadUserAvatarRow } from "./avatars"
import { type AppEnv, currentProfileAudienceUser, currentUser } from "./currentUser"
import { renderedPageReadCacheHeaders } from "./edgeCache"
import { loadFirstTopicUpdatesPage } from "./loadFirstTopicUpdatesPage"
import {
	loadProfileTopicCardRowPage,
	loadProfileTopicPostCards,
	toProfileCardTopicFilter,
	toProfileTopicCards,
} from "./profileCards"
import { loadProfile, loadProfileTopicsPage } from "./profiles"
import { loadProfilePageHeadFromProfile } from "./share/pageHead"
import { completePublicTeams } from "./team/profileTeams"
import { loadTopicsUserState } from "./topic/topicsUserState"
import { toTopicFeedKindFilter } from "./topicRowPages"
import { hasAnyUserBlock, loadUserBlocksBetween } from "./userBlocks"

/**
 * Serves `GET /api/profiles/:userId/page`, the profile's page read: the head, the profile, and the first page of the
 * week's news. A read with no session is served from the profile's copy, and the visitor audience of a signed-in admin
 * is read fresh. The read holds the first page of the topic cards and of the topic table, and one page of Topic Posts.
 * Serves one later page of the person's Topic Posts, topic cards, and topic table too.
 */
export const profilePageReadRoute = new Hono<AppEnv>()
	.get(
		"/profiles/:userId/page",
		renderedPageReadCacheHeaders,
		zValidator("query", profilePageReadQuery),
		async (context) => {
			const { audience, topicPostsPage = 0, pagedTeams } = context.req.valid("query")
			const profilePageRead = await readProfilePageRead({
				profileUserId: context.req.param("userId"),
				sessionUserId: currentUser(context),
				isTeamPageRequested: Boolean(pagedTeams),
				topicPostsPage,
				audienceUserId: currentProfileAudienceUser(context, audience),
			})
			return profilePageRead ? context.json(profilePageRead) : context.json({ error: "not found" }, 404)
		},
	)
	.get("/profiles/:userId/topic-posts", zValidator("query", profilePageQuery), async (context) => {
		const { audience, page } = context.req.valid("query")
		const profileTopicPostCards = await readProfileTopicPostCards({
			topicPostsPage: page,
			profileUserId: context.req.param("userId"),
			sessionUserId: currentUser(context),
			audienceUserId: currentProfileAudienceUser(context, audience),
		})
		return profileTopicPostCards ? context.json(profileTopicPostCards) : context.json({ error: "not found" }, 404)
	})
	.get("/profiles/:userId/topic-cards", zValidator("query", profileTopicCardsQuery), async (context) => {
		// one page of the person's topic cards as the audience sees them, of the kinds of Topic that the read names, if any
		const { audience, page, topicKind: topicFeedKindsQuery } = context.req.valid("query")
		const audienceReadAccess = await loadAudienceReadAccess({
			profileUserId: context.req.param("userId"),
			audienceUserId: currentProfileAudienceUser(context, audience),
		})
		if (!audienceReadAccess) {
			return context.json({ error: "not found" }, 404)
		}

		// the page of cards, each with whether its topic is public and whether the person owns it
		const { profileUserId, audienceUserId, profileReadAccess } = audienceReadAccess
		const topicFilter = and(
			toProfileCardTopicFilter({ profileUserId, profileReadAccess }),
			toTopicFeedKindFilter(topicFeedKindsQuery),
		)
		const { rows: topicRows, position: topicCardsPagePosition } = await loadProfileTopicCardRowPage({
			topicFilter,
			profileUserId,
			page,
		})
		return context.json({
			profileTopics: await toProfileTopicCards({ topicRows, profileUserId, userId: audienceUserId }),
			totalCount: topicCardsPagePosition.totalCount,
		})
	})
	.get("/profiles/:userId/topics", zValidator("query", profilePageQuery), async (context) => {
		// one page of the person's topic table as the audience sees it, with the owner's columns on their own profile
		const { audience, page } = context.req.valid("query")
		const audienceReadAccess = await loadAudienceReadAccess({
			profileUserId: context.req.param("userId"),
			audienceUserId: currentProfileAudienceUser(context, audience),
		})
		if (!audienceReadAccess) {
			return context.json({ error: "not found" }, 404)
		}

		// the page of the table as the audience sees it
		const { profileUserId, audienceUserId, profileReadAccess } = audienceReadAccess
		const { topics, ownTopics, totalCount } = await loadProfileTopicsPage({
			profileUserId,
			userId: audienceUserId,
			cardTopicFilter: toProfileCardTopicFilter({ profileUserId, profileReadAccess }),
			page,
			isOwnTopicsRead: true,
		})
		return context.json({ topics, ownTopics, totalCount })
	})

// the person whose profile a route reads, and the audience the reader reads it as, null for the visitor audience
type LoadAudienceReadAccessOptions = { profileUserId: string; audienceUserId: string | null }

// the person, the audience, and what that audience may read of the person's profile
type AudienceReadAccess = LoadAudienceReadAccessOptions & { profileReadAccess: ProfileReadAccess }

// what the audience may read of a person's profile, with the person and the audience, or null if no person has that id
async function loadAudienceReadAccess({
	profileUserId,
	audienceUserId,
}: LoadAudienceReadAccessOptions): Promise<AudienceReadAccess | null> {
	const [profileUserAvatarRow, profileReadAccess] = await Promise.all([
		loadUserAvatarRow(profileUserId),
		loadProfileReadAccess(profileUserId, audienceUserId),
	])
	return profileUserAvatarRow ? { profileUserId, audienceUserId, profileReadAccess } : null
}

/**
 * Returns a person's Topic Post cards as the reader reads them, or null if no person has that id. A read with no
 * session takes them from the profile's copy, and a signed-in reader's are read for them: every post for the person,
 * and the posts of public topics for anyone else.
 */
async function readProfileTopicPostCards({
	profileUserId,
	sessionUserId,
	audienceUserId,
	isTeamPageRequested,
	topicPostsPage = 0,
}: ReadProfilePageReadOptions): Promise<TopicPostCardsPage | null> {
	if (!sessionUserId) {
		const profile = (await readVisitorProfilePageRead(profileUserId, topicPostsPage))?.profile
		if (!profile) {
			return null
		}
		return {
			topicPosts: profile.profileTopicPosts,
			totalCount: profile.profileTopicPostsPage?.totalCount ?? profile.profileTopicPosts.length,
		}
	}
	if (!(await loadUserAvatarRow(profileUserId))) {
		return null
	}
	const profileTopicPostCards = await loadProfileTopicPostCards(
		profileUserId,
		audienceUserId === profileUserId,
		topicPostsPage,
	)
	return {
		topicPosts: profileTopicPostCards.profileTopicPosts,
		totalCount: profileTopicPostCards.profileTopicPostsPage.totalCount,
	}
}

// the person whose profile it is, the signed-in reader, and the audience the reader reads it as, null for the visitor
// audience
type ReadProfilePageReadOptions = {
	profileUserId: string
	sessionUserId: string | null
	audienceUserId: string | null
	isTeamPageRequested?: boolean
	topicPostsPage?: number
}

/**
 * Returns a profile's page read, or null if no person has that id. A read with no session is served from the profile's
 * copy, and so is a signed-in read of someone else's profile by anyone but an admin, with the reader's own news and
 * their own part beside it. The person's own read, an admin's, and a read in the visitor audience are built for the
 * reader and never stored.
 */
export async function readProfilePageRead(options: ReadProfilePageReadOptions): Promise<ProfilePageRead | null> {
	// Cached pages from before pagination have no cursor and already hold all Teams.
	const page = await readProfileForAudience(options)
	if (options.isTeamPageRequested || !page?.profile.nextCursor) {
		return page
	}

	// An owner's uncached read has already assembled legacy membership pages.
	return { ...page, profile: await completePublicTeams(options.profileUserId, page.profile) }
}

async function readProfileForAudience({
	profileUserId,
	sessionUserId,
	audienceUserId,
	isTeamPageRequested,
	topicPostsPage = 0,
}: ReadProfilePageReadOptions): Promise<ProfilePageRead | null> {
	if (!sessionUserId) {
		return readVisitorProfilePageRead(profileUserId, topicPostsPage)
	}

	// the visitor audience never fills the copy, and the person and an admin read the profile built for them
	if (!audienceUserId) {
		return buildProfilePageRead({ profileUserId, topicPostsPage, userId: null, isTeamPageRequested })
	}
	if ((await loadProfileReadAccess(profileUserId, audienceUserId)) !== "public") {
		return buildProfilePageRead({ profileUserId, topicPostsPage, userId: audienceUserId, isTeamPageRequested })
	}

	// anyone else reads the visitors' copy with their own news and their own part
	const visitorPageRead = await readVisitorProfilePageRead(profileUserId, topicPostsPage)
	if (!visitorPageRead) {
		return null
	}
	const [news, userState] = await Promise.all([
		loadFirstTopicUpdatesPage({ profileUserId, userId: audienceUserId }),
		loadProfileUserState({ userId: audienceUserId, profile: visitorPageRead.profile }),
	])
	return { ...visitorPageRead, news, profileTopicUpdates: news, userState }
}

// a visitor's page read of a profile, from its copy, which a read whose news failed never fills. the copy holds the
// first page of the Topic Posts, and a later page reads just its own Topic Posts
async function readVisitorProfilePageRead(
	profileUserId: string,
	topicPostsPage: number,
): Promise<ProfilePageRead | null> {
	const cached = await readVisitorPage({
		key: toVisitorProfilePageKey(profileUserId),
		pageKind: "profile",
		load: () => buildProfilePageRead({ profileUserId, topicPostsPage: 0, userId: null, isTeamPageRequested: true }),
		isShared: (profilePageRead) => profilePageRead !== null && profilePageRead.news !== null,
	})
	const cachedTopicPostsPage = cached?.profile.profileTopicPostsPage
	if (!cached || !cachedTopicPostsPage || cachedTopicPostsPage.page === topicPostsPage) {
		return cached
	}

	// a first page that holds every Topic Post is also the last page of a later read
	if (cachedTopicPostsPage.totalCount === cached.profile.profileTopicPosts.length) {
		return cached
	}
	const posts = await loadProfileTopicPostCards(profileUserId, false, topicPostsPage)
	return { ...cached, profile: { ...cached.profile, ...posts } }
}

// the reader, and the visitors' copy of the profile they read
type LoadProfileUserStateOptions = { userId: string; profile: ProfileResponse }

// the reader's own part of someone else's profile: whether they blocked the person, and the topics' part
async function loadProfileUserState({ userId, profile }: LoadProfileUserStateOptions): Promise<ProfileUserState> {
	// Check the profile owner's block and the need to recount reactions independently.
	const [{ blockedUserIds }, isInUserBlock] = await Promise.all([
		loadUserBlocksBetween(userId, [profile.userId]),
		hasAnyUserBlock(userId),
	])
	const topicsUserState = await loadTopicsUserState({
		userId,
		isInUserBlock,
		topics: profile.topics,
		topicCards: profile.profileTopics,
	})
	return { ...topicsUserState, isBlocked: blockedUserIds.has(profile.userId) }
}

// the person whose profile it is, the reader the profile is built for, null for a visitor, and the zero-based page of the
// Topic Posts
type BuildProfilePageReadOptions = {
	isTeamPageRequested?: boolean
	profileUserId: string
	userId: string | null
	topicPostsPage: number
}

// build the profile and the news together, then the head from the profile. the news is null if its own read fails
async function buildProfilePageRead({
	profileUserId,
	userId,
	topicPostsPage,
	isTeamPageRequested,
}: BuildProfilePageReadOptions): Promise<ProfilePageRead | null> {
	const [profile, news] = await Promise.all([
		loadProfile(profileUserId, userId, { includesOwnTopics: true, topicPostsPage, isTeamPageRequested }),
		loadFirstTopicUpdatesPage({ profileUserId, userId }),
	])
	return profile
		? { head: await loadProfilePageHeadFromProfile(profile), profile, news, profileTopicUpdates: news, userState: null }
		: null
}
