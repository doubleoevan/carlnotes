// the link-preview cards that a social platform fetches for topic, profile, team, and invite links

import { Hono } from "hono"
import type { AppEnv } from "../currentUser"
import { toInviteTarget } from "../invite/invites"
import { toCardResponse } from "./cardResponse"
import {
	loadInvitePreview,
	toInvitePreviewCard,
	toProfilePreview,
	toProfilePreviewCard,
	toTeamPreview,
	toTeamPreviewCard,
	toTopicPreview,
	toTopicPreviewCard,
} from "./preview"

// each card is 404 if its subject is missing or not shown
export const previewCardsRoute = new Hono<AppEnv>()
	// the card for topic links
	.get("/topics/:id/preview.png", async (context) => {
		const topicId = context.req.param("id")
		const topicCardResponse = await toCardResponse({
			context,
			cardKey: `topic:${topicId}`,
			loadPreview: () => toTopicPreview(topicId),
			toPreviewCard: toTopicPreviewCard,
		})
		if (!topicCardResponse) {
			return context.json({ error: "not found" }, 404)
		}
		// name the topic this card shows, for the bot analytics
		context.set("analyticsTopic", {
			topicId: topicCardResponse.preview.topicId,
			isPublic: topicCardResponse.preview.visibility === "public",
		})
		return topicCardResponse.response
	})
	// the card for profile links
	.get("/profiles/:userId/preview.png", async (context) => {
		const profileUserId = context.req.param("userId")
		const profileCardResponse = await toCardResponse({
			context,
			cardKey: `profile:${profileUserId}`,
			loadPreview: () => toProfilePreview(profileUserId),
			toPreviewCard: toProfilePreviewCard,
		})
		return profileCardResponse?.response ?? context.json({ error: "not found" }, 404)
	})
	// the card for team links
	.get("/teams/:teamId/preview.png", async (context) => {
		const teamId = context.req.param("teamId")
		const teamCardResponse = await toCardResponse({
			context,
			cardKey: `team:${teamId}`,
			loadPreview: () => toTeamPreview(teamId),
			toPreviewCard: toTeamPreviewCard,
		})
		return teamCardResponse?.response ?? context.json({ error: "not found" }, 404)
	})
	// the card an invitation shows, addressed by its token so a private team still gets one.
	// the token already opens the team, so its card discloses less than the link it came on
	.get("/invites/:token/preview.png", async (context) => {
		// the token's target, a team, a Topic Post, or a topic, decides which card is rendered, at any visibility
		const inviteToken = context.req.param("token")
		const inviteCardResponse = await toCardResponse({
			context,
			cardKey: `invite:${inviteToken}`,
			loadPreview: async () => {
				const inviteTarget = await toInviteTarget(inviteToken)
				return inviteTarget ? loadInvitePreview(inviteTarget) : null
			},
			toPreviewCard: toInvitePreviewCard,
		})
		return inviteCardResponse?.response ?? context.json({ error: "not found" }, 404)
	})
