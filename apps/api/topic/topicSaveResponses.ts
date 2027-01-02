// the responses to a request that creates or edits a Topic: that the Topic is saved, or the reason of the refusal
import { trackEvent } from "@carlnotes/server/analytics"
import type { Context } from "hono"
import type { AppEnv } from "../currentUser"
import { toObjectionableContentResponse } from "../moderation"
import { toTermsOutdatedRejection } from "../termsAcceptance"
import type { CreateTopicResult, TopicSaveRejection } from "./createTopic"
import { INSPECTION_VISIBILITY_REFUSALS, isInspectionVisibilityRejection } from "./inspectionTopicEdits"
import type { skillSaveFailure } from "./packageSkill"
import { toYoutubeSourceRejectionMessage } from "./saveHelpers"
import type { UpdateTopicResult } from "./updateTopic"

// a package that the Topic can't follow
type SkillSaveRejection = ReturnType<typeof skillSaveFailure>

type ToCreateTopicResponseOptions = {
	context: Context<AppEnv>
	userId: string
	createTopicResult: CreateTopicResult | SkillSaveRejection
}

/**
 * Returns the response to a create: the new Topic's id, or the reason of the refusal.
 */
export function toCreateTopicResponse({ context, userId, createTopicResult }: ToCreateTopicResponseOptions): Response {
	switch (createTopicResult.status) {
		case "created":
			return context.json({ id: createTopicResult.id })
		// a spent topic limit, and a confirmed draft that another request already used
		case "quota":
		case "confirmationUsed":
			return context.json({ error: "quota exhausted" }, 429)
		default:
			return toTopicSaveRejectionResponse({ context, userId, topicSaveRejection: createTopicResult })
	}
}

type ToUpdateTopicResponseOptions = {
	context: Context<AppEnv>
	userId: string
	updateTopicResult: UpdateTopicResult | SkillSaveRejection
}

/**
 * Returns the response to an edit: that the edit is saved, or the reason of the refusal.
 */
export function toUpdateTopicResponse({ context, userId, updateTopicResult }: ToUpdateTopicResponseOptions): Response {
	switch (updateTopicResult.status) {
		case "saved":
			return context.json({ ok: true })
		// a topic that the user cannot see reads as a missing topic
		case "missing":
			return context.json({ error: "not found" }, 404)
		case "forbidden":
			return context.json({ error: "forbidden" }, 403)
		// a schedule saved over another writer's is a conflict
		case "scheduleConflict":
			return context.json({ error: "conflict" }, 409)
		// a change to a fixed setting is a conflict
		case "fixedSetting":
			return context.json({ error: updateTopicResult.refusalText }, 409)
		default:
			// a visibility that an inspection Topic can't have is a conflict
			return isInspectionVisibilityRejection(updateTopicResult)
				? context.json({ error: INSPECTION_VISIBILITY_REFUSALS[updateTopicResult.status] }, 409)
				: toTopicSaveRejectionResponse({ context, userId, topicSaveRejection: updateTopicResult })
	}
}

type ToTopicSaveRejectionResponseOptions = {
	context: Context<AppEnv>
	userId: string
	topicSaveRejection: TopicSaveRejection | SkillSaveRejection
}

// the response to a rejection that a new Topic and an edit can both get
function toTopicSaveRejectionResponse({
	context,
	userId,
	topicSaveRejection,
}: ToTopicSaveRejectionResponseOptions): Response {
	switch (topicSaveRejection.status) {
		// a package that the Topic can't follow is rejected with its reason
		case "skillRejected":
			trackEvent("skill_save_rejected", userId, { status: topicSaveRejection.code })
			return context.json({ error: topicSaveRejection.message }, topicSaveRejection.code)
		// a violating name or prompt is rejected in Carl's words
		case "objectionable":
			return toObjectionableContentResponse(context, topicSaveRejection.category)
		// a user who has not accepted the current Terms can't publish
		case "termsOutdated":
			return toTermsOutdatedRejection(context)
		// a daily frequency past the plan's limit is a quota rejection that names its number
		case "dailyFrequency":
			return context.json({ error: "daily topic limit reached", dailyTopicLimit: topicSaveRejection.limit }, 429)
		// a rejected invitee is returned with its email, and a spent invite limit is returned with its error
		case "inviteeRejected":
			return context.json({ error: "invitee-not-accepting", email: topicSaveRejection.email }, 409)
		case "inviteLimit":
			return context.json({ error: "daily invite limit reached" }, 429)
		// a YouTube value is rejected if it names no YouTube channel or playlist, or if YouTube did not respond
		case "youtubeSourceUnresolved":
			return context.json(
				{ error: toYoutubeSourceRejectionMessage(topicSaveRejection) },
				topicSaveRejection.isYoutubeUnavailable ? 503 : 422,
			)
	}
}
