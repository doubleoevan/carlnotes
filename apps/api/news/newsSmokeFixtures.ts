// the news smoke's fixtures: the run's ids, the people, Teams, and Topics it seeds, what happened on them, and
// the cleanup

import { MINIMUM_SHOWN_FINDINGS } from "@carlnotes/contracts/enums"
import { db } from "@carlnotes/db"
import { podcastEpisodeChapters, podcastEpisodes, topicVideos } from "@carlnotes/db/schema/podcast"
import { findings, resources, scans } from "@carlnotes/db/schema/scans"
import { comments, reactions } from "@carlnotes/db/schema/social"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { teamTopics } from "@carlnotes/db/schema/teamTopics"
import { topicPosts } from "@carlnotes/db/schema/topicPosts"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { userBlocks } from "@carlnotes/db/schema/userBlocks"
import { users } from "@carlnotes/db/schema/users"
import { and, eq, inArray, like } from "drizzle-orm"

// the ids of this run's rows, which a parallel run never shares
const runId = `news-smoke-${Date.now()}-${Math.random().toString(36).slice(2)}`
export const toRunId = (name: string): string => `${runId}-${name}`

// the person whose news it is, the people around them, a signed-in stranger, and an admin
export const userIds = {
	person: toRunId("person"),
	teammate: toRunId("teammate"),
	subscribedTopicOwner: toRunId("followed-owner"),
	// the two people who react, the two sides of the user blocks, and the two readers from outside
	firstReactor: toRunId("reactor-1"),
	secondReactor: toRunId("reactor-2"),
	blocked: toRunId("blocked"),
	blocker: toRunId("blocker"),
	stranger: toRunId("stranger"),
	admin: toRunId("admin"),
}

// the person's own Topics, their Teams' Topics, and the Topics they follow
export const topicIds = {
	ownPublic: toRunId("own-public"),
	ownPrivate: toRunId("own-private"),
	team: toRunId("team"),
	hiddenTeam: toRunId("hidden-team"),
	subscribed: toRunId("followed"),
	invite: toRunId("invite"),
	// two Topics of someone else that the person neither holds nor follows
	otherPublic: toRunId("other-public"),
	otherPrivate: toRunId("other-private"),
}
const teamIds = { shown: toRunId("team-shown"), hidden: toRunId("team-hidden") }

// how many extra Findings fill the own Topic, so the week holds more than two pages
const EXTRA_FINDING_COUNT = 30

// a time some minutes before the run
const startedAt = Date.now()
export const toMinutesAgo = (minutes: number): Date => new Date(startedAt - minutes * 60_000)

// the users, the Topics, the two Teams, the subscriptions, and the user blocks
export async function seedPeopleAndTopics(): Promise<void> {
	// every person, the admin with the admin role
	await db.insert(users).values(
		Object.values(userIds).map((userId) => ({
			id: userId,
			name: userId,
			email: `${userId}@carlnotes.test`,
			username: userId,
			usernameNormalized: userId.replaceAll("-", "").toLowerCase(),
			role: userId === userIds.admin ? "admin" : "user",
		})),
	)

	// one public Team that shows the person's membership, and one that hides it, named for the run because team names
	// are unique. the person leads both, so the profile's tiles read them
	await db.insert(teams).values([
		{ id: teamIds.shown, name: toRunId("shown team"), isPublic: true },
		{ id: teamIds.hidden, name: toRunId("hidden team"), isPublic: true },
	])
	await db.insert(teamMembers).values([
		{ teamId: teamIds.shown, userId: userIds.person, role: "leader" },
		{ teamId: teamIds.shown, userId: userIds.teammate, role: "leader" },
		{ teamId: teamIds.shown, userId: userIds.firstReactor, role: "member", isActive: false },
		{ teamId: teamIds.hidden, userId: userIds.person, role: "leader", isMemberVisible: false },
		{ teamId: teamIds.hidden, userId: userIds.teammate, role: "leader" },
	])

	// the Topics. the person's public Topic is also shared with their shown Team
	await db.insert(topics).values([
		{ id: topicIds.ownPublic, ownerId: userIds.person, name: "own public", visibility: "public" },
		{ id: topicIds.ownPrivate, ownerId: userIds.person, name: "own private", visibility: "private" },
		{ id: topicIds.team, ownerId: userIds.teammate, teamId: teamIds.shown, name: "team", visibility: "public" },
		{
			id: topicIds.hiddenTeam,
			ownerId: userIds.teammate,
			teamId: teamIds.hidden,
			name: "hidden",
			visibility: "public",
		},
		{ id: topicIds.subscribed, ownerId: userIds.subscribedTopicOwner, name: "followed", visibility: "public" },
		{ id: topicIds.invite, ownerId: userIds.subscribedTopicOwner, name: "invite", visibility: "invite" },
		{ id: topicIds.otherPublic, ownerId: userIds.subscribedTopicOwner, name: "other public", visibility: "public" },
		{ id: topicIds.otherPrivate, ownerId: userIds.subscribedTopicOwner, name: "other private", visibility: "private" },
	])
	await db.insert(teamTopics).values({ teamId: teamIds.shown, topicId: topicIds.ownPublic })

	// the person follows two Topics, the invite one since two hours ago, and is in a user block each way
	await db.insert(subscriptions).values([
		{ topicId: topicIds.subscribed, subscriberUserId: userIds.person },
		{ topicId: topicIds.invite, subscriberUserId: userIds.person, createdAt: toMinutesAgo(120) },
	])
	await db.insert(userBlocks).values([
		{ blockerUserId: userIds.person, blockedUserId: userIds.blocked },
		{ blockerUserId: userIds.blocker, blockedUserId: userIds.person },
	])
}

// a Finding on a Topic, kept some minutes ago by a Scan that started then or earlier
async function seedFinding(
	name: string,
	topicId: string,
	minutesAgo: number,
	options: { scanMinutesAgo?: number; rating?: "down" } = {},
): Promise<string> {
	// the resource and the Scan the Finding hangs on
	const findingId = toRunId(name)
	await db.insert(resources).values({ id: findingId, url: `https://carlnotes.test/${findingId}`, kind: "read" })
	const [scan] = await db
		.insert(scans)
		.values({
			topicId,
			ownerId: userIds.subscribedTopicOwner,
			status: "succeeded",
			startedAt: toMinutesAgo(options.scanMinutesAgo ?? minutesAgo),
		})
		.returning()
	await db.insert(findings).values({
		id: findingId,
		topicId,
		resourceId: findingId,
		scanId: scan?.id ?? "",
		foundScanId: scan?.id ?? "",
		relevanceScore: 0.9,
		rating: options.rating,
		createdAt: toMinutesAgo(minutesAgo),
	})
	return findingId
}

// a Comment by one user on a Topic, on one of its Findings, or on one of its Topic Posts, some minutes ago
async function seedComment(
	name: string,
	authorUserId: string,
	topicId: string,
	minutesAgo: number,
	options: { findingId?: string; topicPostId?: string; parentCommentId?: string; body?: string } = {},
): Promise<string> {
	const commentId = toRunId(name)
	await db.insert(comments).values({
		id: commentId,
		authorUserId,
		// a Comment hangs on its Finding, its Topic Post, or the Topic itself
		findingId: options.findingId,
		postId: options.topicPostId,
		topicId: options.findingId || options.topicPostId ? undefined : topicId,
		targetTopicId: topicId,
		parentCommentId: options.parentCommentId,
		body: options.body ?? `${name} body`,
		createdAt: toMinutesAgo(minutesAgo),
	})
	return commentId
}

// a reaction by one user on a Comment, a Finding, or a Topic Post of a Topic, some minutes ago
async function seedReaction(
	userId: string,
	topicId: string,
	minutesAgo: number,
	target: { commentId: string } | { findingId: string } | { postId: string },
): Promise<void> {
	await db
		.insert(reactions)
		.values({ userId, targetTopicId: topicId, reactionType: "like", createdAt: toMinutesAgo(minutesAgo), ...target })
}

// what happened on the person's own Topics and Comments
export async function seedOwnEvents(): Promise<void> {
	// a Podcast Episode three days ago, and one at the same time as a Finding
	await db.insert(podcastEpisodes).values([
		{
			id: toRunId("old-episode"),
			topicId: topicIds.ownPublic,
			billedUserId: userIds.person,
			status: "published",
			season: 2026,
			episodeNumber: 1,
			publishedAt: toMinutesAgo(3 * 24 * 60),
		},
		{
			id: toRunId("tied-episode"),
			topicId: topicIds.ownPublic,
			billedUserId: userIds.person,
			status: "published",
			season: 2026,
			episodeNumber: 2,
			publishedAt: toMinutesAgo(40),
		},
	])
	await seedFinding("tied-finding", topicIds.ownPublic, 40)

	// a Comment on the public Topic, a Finding on the private one, and the Findings that fill the pages
	await seedComment("own-comment", userIds.firstReactor, topicIds.ownPublic, 120, {
		body: "https://example.com first line\nsecond line",
	})
	await seedFinding("private-finding", topicIds.ownPrivate, 50)
	for (let i = 0; i < EXTRA_FINDING_COUNT; i++) {
		await seedFinding(`extra-finding-${i}`, topicIds.ownPublic, 200 + i)
	}

	// the person's Comment on a Topic they follow, five days old, with a reply and three reactions inside the hour
	const personCommentId = await seedComment("person-comment", userIds.person, topicIds.subscribed, 5 * 24 * 60)
	await seedComment("reply", userIds.teammate, topicIds.subscribed, 20, { parentCommentId: personCommentId })
	await seedReaction(userIds.firstReactor, topicIds.subscribed, 30, { commentId: personCommentId })
	await seedReaction(userIds.secondReactor, topicIds.subscribed, 10, { commentId: personCommentId })
	await seedReaction(userIds.blocked, topicIds.subscribed, 5, { commentId: personCommentId })
}

// the person's published Topic Posts: one with its own image on a public Topic they neither hold nor follow, one on
// a Topic they follow, and one on a private Topic they may no longer open. then what hangs on the person's post and
// Comments on someone else's Topic, and a reply to their Comment on their own Topic
export async function seedPersonTopicPosts(): Promise<void> {
	const personPost = { authorUserId: userIds.person, title: "a post" }
	await db.insert(topicPosts).values([
		{
			...personPost,
			id: toRunId("other-post"),
			topicId: topicIds.otherPublic,
			imageHash: "posthash",
			publishedAt: toMinutesAgo(35),
		},
		{ ...personPost, id: toRunId("followed-post"), topicId: topicIds.subscribed, publishedAt: toMinutesAgo(34) },
		{ ...personPost, id: toRunId("closed-post"), topicId: topicIds.otherPrivate, publishedAt: toMinutesAgo(33) },
	])

	// a Comment and a reaction on the post on someone else's Topic
	const otherPostId = toRunId("other-post")
	await seedComment("post-comment", userIds.firstReactor, topicIds.otherPublic, 32, { topicPostId: otherPostId })
	await seedReaction(userIds.secondReactor, topicIds.otherPublic, 31, { postId: otherPostId })

	// the person's Comment on someone else's Topic with a reaction, and on their own Topic with a reply, which fits the
	// own group both by its Topic and by the Comment it answers
	const otherCommentId = await seedComment("person-other-comment", userIds.person, topicIds.otherPublic, 2 * 24 * 60)
	await seedReaction(userIds.firstReactor, topicIds.otherPublic, 29, { commentId: otherCommentId })
	const ownCommentId = await seedComment("person-own-comment", userIds.person, topicIds.ownPublic, 3 * 24 * 60)
	await seedComment("own-topic-reply", userIds.teammate, topicIds.ownPublic, 28, { parentCommentId: ownCommentId })
}

// what happened on the Topics of the person's Teams and on the Topics they follow
export async function seedTeamAndSubscribedEvents(): Promise<void> {
	// Both Team Topics qualify for public lists. Keep their older Findings outside every news window.
	const eightDaysAgo = 8 * 24 * 60
	for (let i = 0; i < MINIMUM_SHOWN_FINDINGS; i++) {
		await seedFinding(`team-profile-${i}`, topicIds.team, eightDaysAgo)
		await seedFinding(`hidden-team-profile-${i}`, topicIds.hiddenTeam, eightDaysAgo)
	}

	// Recent events on the shown and hidden Teams
	await seedComment("team-comment", userIds.teammate, topicIds.team, 15)
	await seedFinding("hidden-team-finding", topicIds.hiddenTeam, 25)

	// a Finding with two reactions, and Comments by the two people in a user block with the person
	const subscribedFindingId = await seedFinding("followed-finding", topicIds.subscribed, 3)
	await seedReaction(userIds.firstReactor, topicIds.subscribed, 2, { findingId: subscribedFindingId })
	await seedReaction(userIds.secondReactor, topicIds.subscribed, 1, { findingId: subscribedFindingId })
	await seedComment("blocked-comment", userIds.blocked, topicIds.subscribed, 8)
	await seedComment("blocker-comment", userIds.blocker, topicIds.subscribed, 9)

	// a Finding rated thumbs down, with a Comment and a reaction on it
	const ratedDownFindingId = await seedFinding("rated-down-finding", topicIds.subscribed, 12, { rating: "down" })
	await seedComment("rated-down-comment", userIds.firstReactor, topicIds.subscribed, 11, {
		findingId: ratedDownFindingId,
	})
	await seedReaction(userIds.secondReactor, topicIds.subscribed, 11, { findingId: ratedDownFindingId })

	// the invite Topic's Findings from a Scan before the person's activation and from one after it
	await seedFinding("early-invite-finding", topicIds.invite, 60, { scanMinutesAgo: 300 })
	await seedFinding("late-invite-finding", topicIds.invite, 55, { scanMinutesAgo: 60 })
}

// the tied podcast episode's chapters and its ready film, which make the window playable
export async function seedRecentUpdatesVideo(): Promise<void> {
	const podcastEpisodeId = toRunId("tied-episode")
	// The opening theme swallows the short first chapter. The final word survives deletion of its Finding.
	await db.insert(podcastEpisodeChapters).values(
		[
			{ id: toRunId("chapter-short"), findingId: toRunId("extra-finding-0"), startSeconds: 40, endSeconds: 55 },
			{ id: toRunId("chapter-narrated"), findingId: toRunId("tied-finding"), startSeconds: 55, endSeconds: 145 },
			{ id: toRunId("chapter-filtered"), findingId: null, startSeconds: 145, endSeconds: 150 },
		].map((row, position) => ({
			...row,
			podcastEpisodeId,
			position,
			resourceId: row.findingId ?? toRunId("tied-finding"),
			title: "Burr grinding",
			sourceUrl: "https://carlnotes.test/coffee",
		})),
	)
	await db
		.insert(topicVideos)
		.values({ podcastEpisodeId, status: "ready", filmKey: toRunId("film"), durationSeconds: 190 })
}

// These rows are added after the personal assertions so the shared fixture can also exercise a standalone Team.
export async function seedTeamUpdates(): Promise<void> {
	await db.insert(topicPosts).values({
		authorUserId: userIds.person,
		id: toRunId("team-post"),
		title: "A Team post",
		topicId: topicIds.ownPublic,
		publishedAt: toMinutesAgo(10),
	})
	const commentId = await seedComment("held-topic-comment", userIds.teammate, topicIds.ownPublic, 12)
	await seedReaction(userIds.firstReactor, topicIds.ownPublic, 8, { commentId })
	await seedReaction(userIds.secondReactor, topicIds.ownPublic, 7, { commentId })
	await seedReaction(userIds.blocked, topicIds.ownPublic, 6, { commentId })
	await seedReaction(userIds.firstReactor, topicIds.ownPublic, 5, { findingId: toRunId("tied-finding") })
	await seedReaction(userIds.secondReactor, topicIds.ownPublic, 4, { findingId: toRunId("tied-finding") })
}

export async function revokeTeamTopicShare(): Promise<void> {
	await db
		.delete(teamTopics)
		.where(and(eq(teamTopics.teamId, teamIds.shown), eq(teamTopics.topicId, topicIds.ownPublic)))
}

export async function makeTeamPrivate(): Promise<void> {
	await db.update(teams).set({ isPublic: false }).where(eq(teams.id, teamIds.shown))
}

// delete the run's Topics, Teams, resources, and users, which takes every other row with them
export async function cleanUp(): Promise<void> {
	await db.delete(topics).where(inArray(topics.id, Object.values(topicIds)))
	await db.delete(teams).where(inArray(teams.id, Object.values(teamIds)))
	await db.delete(resources).where(like(resources.id, `${runId}-%`))
	await db.delete(users).where(like(users.id, `${runId}-%`))
}

// Seed positive and excluded ranges after the paginated news assertions. Every row belongs to this run.
export async function seedRecentUpdatesVideoBoundaries(until: Date, since: Date): Promise<void> {
	const cases = [
		{ name: "upper", publishedAt: until },
		{ name: "lower", publishedAt: since },
		{ name: "after", publishedAt: new Date(until.getTime() + 1) },
		{ name: "removed", publishedAt: until },
		{ name: "filtered", publishedAt: until },
		{ name: "invite-before-joining", publishedAt: toMinutesAgo(121) },
		{ name: "invite-after-joining", publishedAt: toMinutesAgo(30) },
	]
	for (const [index, item] of cases.entries()) {
		const topicId = item.name.startsWith("invite") ? topicIds.invite : topicIds.team
		const findingId = await seedFinding(
			"finding-" + item.name,
			topicId,
			item.name.startsWith("invite") ? 35 : 8 * 24 * 60,
			item.name === "filtered" ? { rating: "down" } : {},
		)
		const id = toRunId("bounds-" + item.name)
		await db.insert(podcastEpisodes).values({
			id,
			topicId,
			billedUserId: userIds.teammate,
			status: item.name === "removed" ? "removed" : "published",
			season: 2026,
			episodeNumber: 100 + index,
			publishedAt: item.publishedAt,
			musicBounds: { openingMusicEndSeconds: null, closingMusicStartSeconds: null },
		})
		await db.insert(topicVideos).values({ podcastEpisodeId: id, status: "ready", filmKey: id, durationSeconds: 100 })
		await db.insert(podcastEpisodeChapters).values({
			id,
			position: 0,
			podcastEpisodeId: id,
			resourceId: findingId,
			findingId,
			title: "Burr grinding",
			sourceUrl: "https://carlnotes.test/coffee",
			startSeconds: 4,
			endSeconds: 7,
		})
	}
}
