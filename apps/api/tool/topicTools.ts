// the topic prompt and settings tools, each asking the gate itself, and the gate the source and draft tools share

import {
	topicSettingsShape,
	type UpdateTopicFieldsPayload,
	updateTopicFieldsPayload,
} from "@carlnotes/contracts/topicPayloads"
import { db } from "@carlnotes/db"
import { assertPersonalSourcesConverted, lockPersonalSourcesTopic } from "@carlnotes/db/personalSourcesLocks"
import { deletePodcastFeedCache } from "@carlnotes/db/podcastFeedCache"
import { topics } from "@carlnotes/db/schema/topics"
import { type ReleasedTopicFeaturedOrders, releaseTopicFeaturedOrders } from "@carlnotes/db/topicFeaturedOrders"
import { clearVisitorTopicCaches } from "@carlnotes/db/topicFeedCaches"
import { toEditableTopicFilter } from "@carlnotes/db/topicPermissions"
import {
	redrawUnpublishedImageFiles,
	unpublishTopicUncheckedImages,
} from "@carlnotes/pipeline/publishedUncheckedImages"
import { refreshChangedTopic } from "@carlnotes/pipeline/topicIndexing"
import type { UncheckedImageHashSubject } from "@carlnotes/pipeline/uncheckedImages"
import { trackEvent } from "@carlnotes/server/analytics"
import { isPodcastEpisodeRecordingConfigured } from "@carlnotes/server/podcastEpisodeSettings"
import { and, eq } from "drizzle-orm"
import { isAllowed } from "../authorization"
import type { AnalyticsProperties } from "../currentUser"
import { addTopicToDefaultTeamOnVisibilityChange } from "../team/defaultTeam"
import {
	checkInspectionTopicEdit,
	type InspectionTopicRejection,
	isInspectionTopicSettingsEdit,
	isVisibilityLockedByPause,
	type RepositoryUnavailableRejection,
	type SecurityVisibilityRejection,
} from "../topic/inspectionTopicEdits"
import { canSetSkillVisibility } from "../topic/packageSkill"
import { type PromptVersionOrigin, savePromptVersion } from "../topic/promptVersions"
import { authorizeNewDailyTopic, type DailyFrequencyRejection } from "../topic/saveHelpers"
import { saveTopicSchedule } from "../topic/saveTopicSchedule"

// a tool's result when the gate rejects. a topic the user cannot see is missing, one they may not edit is forbidden
// a topic the user cannot see is missing, one they may not edit is forbidden, and a Scan edit of an inspection Topic
// is refused as an inspection Topic
export type TopicToolRejection = { status: "missing" } | { status: "forbidden" } | InspectionTopicRejection

// each tool's results
export type UpdateTopicPromptResult = TopicToolRejection | { status: "saved"; topicName: string }
// the settings tool's results for the gate's rejections, the plan's daily limit, or the save
export type UpdateTopicFieldsResult =
	| TopicToolRejection
	| RepositoryUnavailableRejection
	| SecurityVisibilityRejection
	| DailyFrequencyRejection
	| { status: "empty" }
	| { status: "saved"; topicName: string; defaultTeamName: string | null }

/**
 * Saves a new prompt and its version in one transaction, when the gate grants the user topic:edit.
 */
export async function updateTopicPrompt({
	userId,
	topicId,
	prompt,
	origin,
	analyticsProperties,
}: {
	userId: string | null
	topicId: string
	prompt: string
	origin: PromptVersionOrigin
	analyticsProperties?: AnalyticsProperties
}): Promise<UpdateTopicPromptResult> {
	// ask the gate whether the user may edit the topic, and refuse an inspection Topic, whose prompt code writes
	const editableTopic = await loadEditableTopic(userId, topicId, { isScanEdit: true })
	if (editableTopic.status !== "ok") {
		return editableTopic
	}

	// write the prompt and its version in one transaction
	await db.transaction(async (transaction) => {
		await transaction.update(topics).set({ prompt }).where(eq(topics.id, topicId))
		await savePromptVersion(transaction, {
			topicId,
			prompt,
			userId: editableTopic.userId,
			origin,
			previousPrompt: editableTopic.topic.prompt,
		})
	})

	// drop the topic's cached visitor copies
	await clearVisitorTopicCaches({ topicId, visibility: editableTopic.topic.visibility })
	trackEvent("topic_edited", editableTopic.userId, {
		...toToolAnalyticsProperties(origin, analyticsProperties),
		topicId,
		tool: "updateTopicPrompt",
		origin,
	})
	return { status: "saved", topicName: editableTopic.topic.name }
}

/**
 * Returns a tool call's analytics properties: the request's if a request passed them, else the entry point its
 * origin names.
 */
export function toToolAnalyticsProperties(
	origin: PromptVersionOrigin,
	analyticsProperties: AnalyticsProperties | undefined,
): Partial<AnalyticsProperties> {
	return analyticsProperties ?? { entryPoint: origin === "mcp" ? "mcp" : "web" }
}

/**
 * Changes only the topic fields that are named.
 */
export async function updateTopicFields({
	userId,
	topicId,
	topicFields,
	promptVersionOrigin,
	analyticsProperties,
	isDefaultTeamApplied = true,
	deviceTimeZone,
}: {
	userId: string | null
	topicId: string
	topicFields: UpdateTopicFieldsPayload & { isPodcastCommentsEnabled?: boolean }
	promptVersionOrigin: PromptVersionOrigin
	analyticsProperties?: AnalyticsProperties
	// whether a topic made public or invite goes on its owner's default team if no team holds it
	isDefaultTeamApplied?: boolean
	// the time zone of the saver's device, which a changed schedule that names no time zone reads in
	deviceTimeZone?: string
}): Promise<UpdateTopicFieldsResult> {
	// drop the podcast switches if Podcast Episode recording is not configured
	const { isPodcastEnabled, isPodcastCommentsEnabled, ...topicSettings } = topicFields
	const topicFieldsToSave = isPodcastEpisodeRecordingConfigured() ? topicFields : topicSettings

	// a call that names no field has nothing to save, whatever adapter sent it
	const namedFields = Object.fromEntries(Object.entries(topicFieldsToSave).filter(([, value]) => value !== undefined))
	if (Object.keys(namedFields).length === 0) {
		return { status: "empty" }
	}
	// ask the gate whether the user may edit the topic
	const editableTopic = await loadEditableTopic(userId, topicId)
	if (editableTopic.status !== "ok") {
		return editableTopic
	}
	const rejection = await checkInspectionTopicEdit(
		editableTopic.topic,
		topicFields.visibility,
		isInspectionTopicSettingsEdit(editableTopic.topic, namedFields),
	)
	if (rejection) {
		return rejection
	}

	// only the owner turns the podcast's Comments on or off
	if (isPodcastCommentsEnabled !== undefined && editableTopic.topic.ownerId !== editableTopic.userId) {
		return { status: "forbidden" }
	}
	// a move onto a daily frequency takes a slot from the owner who funds its scans
	if (topicFields.frequency) {
		const dailyFrequency = await authorizeNewDailyTopic(
			editableTopic.topic.ownerId,
			{ frequency: topicFields.frequency },
			editableTopic.topic.frequency,
		)
		if (dailyFrequency) {
			return dailyFrequency
		}
	}
	// write the named fields and release the home order in one transaction
	let releasedFeaturedOrders: ReleasedTopicFeaturedOrders = { isHomeOrderReleased: false, releasedProfileUserIds: [] }
	// the subjects whose unchecked image the visibility change unpublished
	let uncheckedImageSubjects: UncheckedImageHashSubject[] = []
	const isSaved = await db.transaction(async (transaction) => {
		// serialize publication and podcast activation against private confirmation
		await lockPersonalSourcesTopic(transaction, topicId)
		// Keep package assignments public on a chat save.
		if (!(await canSetSkillVisibility(transaction, topicId, topicFields.visibility))) {
			return { status: "forbidden" } as const
		}
		if (await isVisibilityLockedByPause(editableTopic.topic, topicFields.visibility, transaction)) {
			return { status: "repositoryUnavailable" } as const
		}
		// Check personal source conversion before widening the audience.
		if ((topicFields.visibility && topicFields.visibility !== "private") || topicFields.isPodcastEnabled) {
			await assertPersonalSourcesConverted(transaction, topicId)
		}

		// a private topic that turns invite or public shows no image whose check has not run. the image goes back to
		// its uploader alone before the topic's row is written
		if (topicFields.visibility) {
			const { visibility } = topicFields
			uncheckedImageSubjects = await unpublishTopicUncheckedImages(transaction, { topicId, visibility })
		}
		// the schedule through its one writer, and every other named field as it is
		const { frequency, scheduledTime, scheduledDayOfWeek, scheduledWeekOfMonth, scheduledTimeZone, ...otherFields } =
			namedFields as typeof topicFieldsToSave
		await saveTopicSchedule(transaction, {
			topic: editableTopic.topic,
			scheduleFields: { frequency, scheduledTime, scheduledDayOfWeek, scheduledWeekOfMonth, scheduledTimeZone },
			deviceTimeZone,
		})
		if (Object.keys(otherFields).length > 0) {
			await transaction.update(topics).set(otherFields).where(eq(topics.id, topicId))
		}

		// drop the topic from the home topics and from its owner's featured profile items if it stops being public
		if (topicFields.visibility && topicFields.visibility !== "public") {
			releasedFeaturedOrders = await releaseTopicFeaturedOrders(topicId, transaction)
		}
		return true
	})
	if (isSaved !== true) {
		return isSaved
	}

	// draw again what was drawn from an image that went back to its uploader
	await redrawUnpublishedImageFiles(topicId, uncheckedImageSubjects)

	// a private topic made public or invite goes on its owner's default team, unless a team already holds it
	const defaultTeamName = await addTopicToDefaultTeamOnVisibilityChange({
		ownerId: editableTopic.topic.ownerId,
		topicId,
		previousVisibility: editableTopic.topic.visibility,
		visibility: topicFields.visibility,
		isDefaultTeamApplied,
	})

	// the topic as saved, and refresh what the edit left stale: the cached copies, the edge, the mentions, the
	// Dashboards, IndexNow, and the vectors
	const savedTopic = {
		id: topicId,
		name: topicFields.name ?? editableTopic.topic.name,
		visibility: topicFields.visibility ?? editableTopic.topic.visibility,
	}
	await refreshChangedTopic({
		savedTopic,
		previousTopic: editableTopic.topic,
		...releasedFeaturedOrders,
	})

	// delete the topic's cached podcast feeds if the name changed. a feed's show cover url changes with the name
	if (savedTopic.name !== editableTopic.topic.name) {
		await deletePodcastFeedCache(topicId)
	}

	// report the edit, and the podcast switch if it flipped, then return the saved name
	const toolAnalyticsProperties = { ...toToolAnalyticsProperties(promptVersionOrigin, analyticsProperties), topicId }
	trackEvent("topic_edited", editableTopic.userId, {
		...toolAnalyticsProperties,
		tool: "updateTopicFields",
		origin: promptVersionOrigin,
	})
	if (isPodcastEnabled !== undefined && isPodcastEnabled !== editableTopic.topic.isPodcastEnabled) {
		trackEvent("podcast_toggled", editableTopic.userId, { ...toolAnalyticsProperties, isEnabled: isPodcastEnabled })
	}
	return { status: "saved", topicName: savedTopic.name, defaultTeamName }
}

/**
 * Returns the settings tool's input fields, without the podcast switch if episode recording is not configured.
 */
export function toUpdateTopicFieldsShape(): typeof updateTopicFieldsPayload.shape {
	return isPodcastEpisodeRecordingConfigured()
		? updateTopicFieldsPayload.shape
		: (topicSettingsShape as typeof updateTopicFieldsPayload.shape)
}

/**
 * Returns the settings tool's podcast switch sentence, or an empty string if episode recording is not configured.
 */
export function toPodcastFieldDescription(): string {
	return isPodcastEpisodeRecordingConfigured()
		? " Set isPodcastEnabled to turn the topic's Coffee Break podcast on or off."
		: ""
}

// whether the edit changes what a Scan reads, the prompt or the Sources, which an inspection Topic refuses
type LoadEditableTopicOptions = { isScanEdit?: boolean }

/**
 * Returns the topic if the user may edit it, else the gate's rejection. A Scan edit of an inspection Topic is refused.
 */
export async function loadEditableTopic(
	userId: string | null,
	topicId: string,
	{ isScanEdit = false }: LoadEditableTopicOptions = {},
): Promise<{ status: "ok"; topic: typeof topics.$inferSelect; userId: string } | TopicToolRejection> {
	// load the topic, and return missing when the user cannot see it
	const [storedTopic] = await db.select().from(topics).where(eq(topics.id, topicId))
	if (!storedTopic || !(await isAllowed(userId, "topic:view", storedTopic))) {
		return { status: "missing" }
	}
	// reject a visitor or a user without edit rights
	if (!userId || !(await isAllowed(userId, "topic:edit", storedTopic))) {
		return { status: "forbidden" }
	}

	// recheck team membership after the reader's agreement without reusing the request's cached role
	if (storedTopic.ownerId !== userId) {
		const [editableTopic] = await db
			.select({ id: topics.id })
			.from(topics)
			.where(and(eq(topics.id, topicId), toEditableTopicFilter(userId)))
		// reject a grant that ended while the model was working
		if (!editableTopic) {
			return { status: "forbidden" }
		}
	}

	// an inspection Topic's prompt and Sources are set by code
	if (isScanEdit && storedTopic.inspectionKind !== null) {
		return { status: "inspectionTopic" }
	}
	return { status: "ok", topic: storedTopic, userId }
}
