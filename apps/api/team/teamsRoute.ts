// the team routes: the pages, create, update, delete, the topic attach and detach, the members, and the join requests

import { cardsPageQuery } from "@carlnotes/contracts/cardPages"
import {
	addTopicPayload,
	createTeamPayload,
	memberRolePayload,
	memberVisibilityPayload,
	updateTeamPayload,
} from "@carlnotes/contracts/payloads"
import { topicCardsPageQuery } from "@carlnotes/contracts/routeShapes"
import {
	sentTeamInvitesQuery,
	teamMembersPageQuery,
	teamPageQuery,
	teamsQuery,
	teamTopicChanges,
} from "@carlnotes/contracts/teams"
import { db } from "@carlnotes/db"
import { invites } from "@carlnotes/db/schema/invites"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { trackEvent } from "@carlnotes/server/analytics"
import { zValidator } from "@hono/zod-validator"
import { and, eq, sql } from "drizzle-orm"
import { Hono } from "hono"
import { isLeaderRole } from "../authorization"
import { type AppEnv, currentUser, toAnalyticsProperties } from "../currentUser"
import { parseJsonCursor, timedRowCursor } from "../cursors"
import { clearTeamMemberPages, renderedPageReadCacheHeaders } from "../edgeCache"
import { toObjectionableCategory, toObjectionableContentResponse } from "../moderation"
import { toolCallerRateLimiter } from "../rateLimit"
import { toTermsOutdatedResponse } from "../termsAcceptance"
import { deleteTeam } from "./deleteTeam"
import {
	approveJoinTeamRequest,
	deleteJoinTeamRequest,
	removeTeamMember,
	requestToJoinTeam,
	setTeamMemberRole,
	toTeamRole,
} from "./members"
import { readTeamMembers } from "./teamPage"
import { readTeamPageRead, readTeamTopicCards, readTeamTopicPostCards, readTeamTopics } from "./teamPageRead"
import {
	addTopicToTeam,
	applyTeamTopicChanges,
	createTeam,
	removeTopicFromTeam,
	updateTeam,
	withTeamDashboardChanges,
} from "./teams"
import { loadSentTeamInvites, loadTeamsPage } from "./teamsPage"

// the text other people read on a team: its name and its description, if any
function toTeamText(teamPayload: { name?: string; description?: string | null }): string {
	return [teamPayload.name, teamPayload.description].filter(Boolean).join("\n")
}

// the team routes. reads return a 404 for anything the user may not know exists
export const teamsRoute = new Hono<AppEnv>()
	.get("/teams/name-check", async (context) => {
		// whether a name is taken, compared in lowercase like the index that enforces it
		if (!currentUser(context)) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// an empty query is never taken
		const name = (context.req.query("name") ?? "").trim()
		const [taken] = name
			? await db.select({ id: teams.id }).from(teams).where(sql`lower(${teams.name}) = lower(${name})`).limit(1)
			: []
		return context.json({ isTaken: taken !== undefined })
	})
	.get("/teams/sent-invites", zValidator("query", sentTeamInvitesQuery), async (context) => {
		// a page of the invites a signed-in user sent
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		return context.json(await loadSentTeamInvites(userId, context.req.valid("query").page, context.req.valid("query")))
	})
	.get("/teams", zValidator("query", teamsQuery), async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// Continue memberships without repeating invitation reads.
		const { cursor, receivedInvitesCursor, deferSentInvites } = context.req.valid("query")
		const boundary = cursor ? parseJsonCursor(timedRowCursor, cursor) : null
		const beforeInvite = receivedInvitesCursor ? parseJsonCursor(timedRowCursor, receivedInvitesCursor) : null
		if ((cursor && !boundary) || (receivedInvitesCursor && (!beforeInvite || cursor))) {
			return context.json({ error: "invalid cursor" }, 400)
		}
		return context.json(
			await loadTeamsPage(userId, Boolean(deferSentInvites), cursor === undefined ? undefined : boundary, beforeInvite),
		)
	})
	.post("/teams", toolCallerRateLimiter, zValidator("json", createTeamPayload), async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// a user who has not accepted the current Terms is asked to first
		const termsOutdatedResponse = toTermsOutdatedResponse(context)
		if (termsOutdatedResponse) {
			return termsOutdatedResponse
		}

		// a name or description that reads as a violation is rejected in Carl's words before anything is written
		const teamPayload = context.req.valid("json")
		const objectionableCategory = await toObjectionableCategory({
			text: toTeamText(teamPayload),
			textKind: "a team's name and description",
			subjectKind: "team",
			subjectId: userId,
		})
		if (objectionableCategory) {
			return toObjectionableContentResponse(context, objectionableCategory)
		}

		// create the team, answering which way a rejection went so the modal can say so
		const created = await createTeam(userId, teamPayload)
		if (created.status === "created") {
			trackEvent("team_created", userId, { ...toAnalyticsProperties(context), teamId: created.teamId })
			return context.json(created)
		}
		// a taken name is reported by name, and the daily creation limit is the other rejection creation has
		if (created.status === "name-taken") {
			return context.json({ error: "name-taken" }, 409)
		}
		return context.json({ error: "team limit reached" }, 429)
	})
	.get("/teams/:id/page", renderedPageReadCacheHeaders, zValidator("query", teamPageQuery), async (context) => {
		// the team page with its head, or the gate a private team shows a non-member with the team's name and the user's
		// join request. a read that asks for it takes the visitors' copy with the user's own part beside it. every read
		// takes the first page of the topic cards and the topic table, and one page of the team's Topic Posts
		const { userState, topicPostsPage = 0 } = context.req.valid("query")
		const teamPageResult = await readTeamPageRead({
			userId: currentUser(context),
			teamId: context.req.param("id"),
			isUserStateAsked: userState === "1",
			topicPostsPage,
		})
		if (teamPageResult.status === "visible") {
			return context.json(teamPageResult.team)
		}
		if (teamPageResult.status === "gated") {
			const { teamName, hasRequestedToJoin } = teamPageResult
			return context.json({ error: "forbidden", teamName, hasRequestedToJoin }, 403)
		}
		// no team has the id
		return context.json({ error: "not found" }, 404)
	})
	.get("/teams/:id/topic-posts", zValidator("query", cardsPageQuery), async (context) => {
		// one later page of the team's Topic Posts, as the reader may see them, and a 404 for a team they may not open
		const topicPostCards = await readTeamTopicPostCards(
			currentUser(context),
			context.req.param("id"),
			context.req.valid("query").page,
		)
		return topicPostCards ? context.json(topicPostCards) : context.json({ error: "not found" }, 404)
	})
	.get("/teams/:id/topic-cards", zValidator("query", topicCardsPageQuery), async (context) => {
		// one later page of the team's topic cards, of the kinds of Topic that the read names, if any, as the reader may
		// see them, and a 404 for a team they may not open
		const { page, topicKind: topicFeedKindsQuery } = context.req.valid("query")
		const topicCards = await readTeamTopicCards({
			userId: currentUser(context),
			teamId: context.req.param("id"),
			page,
			topicFeedKindsQuery,
		})
		return topicCards ? context.json(topicCards) : context.json({ error: "not found" }, 404)
	})
	.get("/teams/:id/members", zValidator("query", teamMembersPageQuery), async (context) => {
		// Recheck access and visibility before returning another page.
		const page = await readTeamMembers({
			userId: currentUser(context),
			teamId: context.req.param("id"),
			...context.req.valid("query"),
		})
		if (page === "invalidCursor") {
			return context.json({ error: "invalid cursor" }, 400)
		}
		return page ? context.json(page) : context.json({ error: "not found" }, 404)
	})
	.get("/teams/:id/topics", zValidator("query", cardsPageQuery), async (context) => {
		// one later page of the team's topic table, as the reader may see it, and a 404 for a team they may not open
		const teamTopics = await readTeamTopics(
			currentUser(context),
			context.req.param("id"),
			context.req.valid("query").page,
		)
		return teamTopics ? context.json(teamTopics) : context.json({ error: "not found" }, 404)
	})
	.post("/teams/:id/join-requests", async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// ask to join. a missing team and a member both answer not found, telling a non-member nothing
		const isRequested = await requestToJoinTeam({
			userId,
			teamId: context.req.param("id"),
			analyticsProperties: toAnalyticsProperties(context),
		})
		return isRequested ? context.json({ ok: true }) : context.json({ error: "not found" }, 404)
	})
	.delete("/teams/:id/join-requests/me", async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// take back the user's own request
		await deleteJoinTeamRequest(userId, context.req.param("id"))
		return context.json({ ok: true })
	})
	.post("/teams/:id/join-requests/:userId/approve", async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// admit the requester. a team hides from non-leaders, so its forbidden returns not found
		const outcome = await approveJoinTeamRequest(userId, context.req.param("id"), context.req.param("userId"))
		if (outcome === "forbidden") {
			return context.json({ error: "not found" }, 404)
		}
		if (outcome === "limited") {
			return context.json({ error: "team is full" }, 409)
		}
		// report the approval with the member it admitted
		trackEvent("team_join_approved", userId, {
			...toAnalyticsProperties(context),
			teamId: context.req.param("id"),
			memberUserId: context.req.param("userId"),
		})
		return context.json({ ok: true })
	})
	.patch("/teams/:id", toolCallerRateLimiter, zValidator("json", updateTeamPayload), async (context) => {
		// reject a signed-out visitor, and anyone but a leader, before anything is classified
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		if (!isLeaderRole(await toTeamRole(userId, context.req.param("id")))) {
			return context.json({ error: "not found" }, 404)
		}

		// a user who has not accepted the current Terms is asked to first
		const termsOutdatedResponse = toTermsOutdatedResponse(context)
		if (termsOutdatedResponse) {
			return termsOutdatedResponse
		}

		// a name or description that reads as a violation is rejected in Carl's words before anything is written
		const teamPayload = context.req.valid("json")
		const objectionableCategory = await toObjectionableCategory({
			text: toTeamText(teamPayload),
			textKind: "a team's name and description",
			subjectKind: "team",
			subjectId: context.req.param("id"),
		})
		if (objectionableCategory) {
			return toObjectionableContentResponse(context, objectionableCategory)
		}

		// a taken name is reported by name, and everything else by whether the save held
		const saved = await updateTeam(userId, context.req.param("id"), teamPayload)
		if (saved === "name-taken") {
			return context.json({ error: "name-taken" }, 409)
		}
		return saved === "saved" ? context.json({ ok: true }) : context.json({ error: "not found" }, 404)
	})
	.delete("/teams/:id", async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// the answer names whether the team is gone or surviving under a new leader
		const deleteTeamResult = await deleteTeam(userId, context.req.param("id"))
		if (deleteTeamResult.status === "forbidden") {
			return context.json({ error: "not found" }, 404)
		}
		// report the deletion only if the team is gone, not if it survives under a new leader
		if (deleteTeamResult.status === "deleted") {
			trackEvent("team_deleted", userId, { ...toAnalyticsProperties(context), teamId: context.req.param("id") })
		}
		return context.json(deleteTeamResult)
	})
	.patch("/teams/:id/topics", zValidator("json", teamTopicChanges), async (context) => {
		// Require a signed-in editor before checking individual Topic permissions.
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// apply the changes in order, stopping at the first rejection
		const teamId = context.req.param("id")
		const edits = context.req.valid("json").changes
		return withTeamDashboardChanges(async (changes) => {
			const saved = await applyTeamTopicChanges(userId, teamId, edits, changes)
			// Report each accepted action in submission order.
			for (const { action, topicId } of edits.slice(0, saved.applied)) {
				trackEvent(action === "add" ? "team_topic_added" : "team_topic_removed", userId, {
					...toAnalyticsProperties(context),
					teamId,
					topicId,
				})
			}
			return context.json(saved)
		})
	})
	.post("/teams/:id/topics", zValidator("json", addTopicPayload), async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// attach, rejecting a topic this team already holds with a message naming the conflict
		const { topicId } = context.req.valid("json")
		const addTopicResult = await addTopicToTeam(userId, context.req.param("id"), topicId)
		if (addTopicResult === "added") {
			trackEvent("team_topic_added", userId, {
				...toAnalyticsProperties(context),
				teamId: context.req.param("id"),
				topicId,
			})
			return context.json({ ok: true })
		}

		// many teams may have one topic, so the conflict is this team having it already, never another team
		return addTopicResult === "alreadyAdded"
			? context.json({ error: "This team already has that topic." }, 409)
			: context.json({ error: "That topic isn't yours to add." }, 404)
	})
	.delete("/teams/:id/topics/:topicId", async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// detach the topic, then report it with the team
		const isTopicRemoved = await removeTopicFromTeam(userId, context.req.param("id"), context.req.param("topicId"))
		if (!isTopicRemoved) {
			return context.json({ error: "not found" }, 404)
		}
		trackEvent("team_topic_removed", userId, {
			...toAnalyticsProperties(context),
			teamId: context.req.param("id"),
			topicId: context.req.param("topicId"),
		})
		return context.json({ ok: true })
	})
	.post("/teams/:id/members/:userId/role", zValidator("json", memberRolePayload), async (context) => {
		// reject a signed-out visitor
		const actingUserId = currentUser(context)
		if (!actingUserId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// promote or demote, keeping the last leader in place
		const saved = await setTeamMemberRole(
			actingUserId,
			context.req.param("id"),
			context.req.param("userId"),
			context.req.valid("json").role,
		)
		if (saved === "saved") {
			return context.json({ ok: true })
		}

		// the last leader stays until another exists
		return saved === "lastLeader"
			? context.json({ error: "promote another leader first" }, 409)
			: context.json({ error: "not found" }, 404)
	})
	.post(
		"/teams/:id/members/:userId/member-visibility",
		zValidator("json", memberVisibilityPayload),
		async (context) => {
			// reject a signed-out visitor
			const actingUserId = currentUser(context)
			if (!actingUserId) {
				return context.json({ error: "unauthorized" }, 401)
			}
			// the opt-out changes only the member's own row, and only for a team they are in
			const targetUserId = context.req.param("userId")
			if (actingUserId !== targetUserId || (await toTeamRole(actingUserId, context.req.param("id"))) === null) {
				return context.json({ error: "not found" }, 404)
			}

			// the opt-out, which the team's page and the member's profile show
			await db
				.update(teamMembers)
				.set({ isMemberVisible: context.req.valid("json").isMemberVisible })
				.where(and(eq(teamMembers.teamId, context.req.param("id")), eq(teamMembers.userId, targetUserId)))
			await clearTeamMemberPages({ teamId: context.req.param("id"), userId: targetUserId })

			// the write is the whole response
			return context.json({ ok: true })
		},
	)
	.delete("/teams/:id/invites/:inviteId", async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// a leader may delete any team invitation, and a member only one they created themselves
		const role = await toTeamRole(userId, context.req.param("id"))
		if (!role) {
			return context.json({ error: "not found" }, 404)
		}

		// the creator condition only binds a member, scoped to this team
		const deleted = await db
			.delete(invites)
			.where(
				and(
					eq(invites.id, context.req.param("inviteId")),
					eq(invites.teamId, context.req.param("id")),
					...(isLeaderRole(role) ? [] : [eq(invites.invitedByUserId, userId)]),
				),
			)
			.returning({ id: invites.id })
		if (deleted.length === 0) {
			return context.json({ error: "not found" }, 404)
		}
		// a deleted invitation simply leaves both pages
		return context.json({ ok: true })
	})
	.delete("/teams/:id/members/:userId", async (context) => {
		// reject a signed-out visitor
		const actingUserId = currentUser(context)
		if (!actingUserId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// remove or leave, holding the last leader in place
		const removed = await removeTeamMember(actingUserId, context.req.param("id"), context.req.param("userId"))
		if (removed === "removed") {
			trackEvent("team_member_removed", actingUserId, {
				...toAnalyticsProperties(context),
				teamId: context.req.param("id"),
				isSelf: actingUserId === context.req.param("userId"),
			})
			return context.json({ ok: true })
		}
		return removed === "lastLeader"
			? context.json({ error: "promote another leader first" }, 409)
			: context.json({ error: "not found" }, 404)
	})
