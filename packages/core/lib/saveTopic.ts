import { sendTopicPodcast } from "@carlnotes/client/podcastEpisodeClient"
import {
	sendAttachmentContext,
	sendCreateTopic,
	sendDeleteAttachment,
	sendUpdateTopic,
} from "@carlnotes/client/topicClient"
import { packageSkill } from "@carlnotes/contracts/packageSkills"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { type TopicFields, toUpdateTopicPayload } from "../hooks/useTopicFields"
import type { TopicTeamField } from "../hooks/useTopicTeamChoice"
import { visitAction } from "./visitActions"

// the topic being edited, the id a failed Save already created, the editable fields, and the topic's team
export type SaveTopicOptions<Attachment> = {
	topic: TopicResponse | undefined
	// the id a failed Save already created, which the retry updates
	createdTopicId: { current: string | null }
	fields: TopicFields<Attachment>
	topicTeam: Pick<TopicTeamField, "assignTopicTeam">
	uploadAttachment: (topicId: string, file: Attachment) => Promise<void>
	sendUsernameInvites: (topicId: string, usernames: string[]) => Promise<void>
	onWarning: (message: string) => void
}

/**
 * Saves the Topic and its dependent writes, retaining completed work for retry and reporting optional failures through onWarning.
 */
export async function saveTopic<Attachment>({
	topic,
	createdTopicId,
	fields,
	topicTeam,
	uploadAttachment,
	sendUsernameInvites,
	onWarning,
}: SaveTopicOptions<Attachment>): Promise<string> {
	const topicId = await saveEditorFields({ fields, topic, createdTopicId })
	// save the podcast switches if they changed and report a warning if they did not save
	const isCommentsSwitchChanged = fields.isPodcastCommentsEnabled !== topic?.podcast?.isCommentsEnabled
	if (topic?.podcast && (fields.isPodcastEnabled !== topic.podcast.isEnabled || isCommentsSwitchChanged)) {
		const isTopicPodcastSaved = await sendTopicPodcast({
			topicId: topic.id,
			isPodcastEnabled: fields.isPodcastEnabled,
			isPodcastCommentsEnabled: isCommentsSwitchChanged ? fields.isPodcastCommentsEnabled : undefined,
		})
		if (!isTopicPodcastSaved) {
			onWarning("The podcast switch didn't save. Carl suggests trying again.")
		}
	}

	// upload the new attachment files one at a time, dropping each from the pending list as it uploads
	for (const file of [...fields.pendingFiles]) {
		await uploadAttachment(topicId, file)
		fields.setPendingFiles((current) => current.filter((pending) => pending !== file))
	}

	// update every attachment whose context the owner edited, for the next topic scan
	const editedAttachments = fields.keptAttachments.filter((attachment) => {
		const loadedAttachment = topic?.attachments.find((loaded) => loaded.id === attachment.id)
		return loadedAttachment !== undefined && attachment.context !== loadedAttachment.context
	})
	for (const attachment of editedAttachments) {
		await sendAttachmentContext(attachment.id, attachment.context ?? "")
	}

	// best-effort attachment removals. the reloaded page shows whatever truly remains
	const keptAttachmentIds = new Set(fields.keptAttachments.map((attachment) => attachment.id))
	const removedAttachments = (topic?.attachments ?? []).filter((attachment) => !keptAttachmentIds.has(attachment.id))
	await Promise.all(
		removedAttachments.map((attachment) =>
			sendDeleteAttachment(attachment.id).catch((error) => console.error("attachment delete failed", error)),
		),
	)

	// send invitations and assign teams only for a non-private topic
	if (fields.visibility !== "private") {
		await sendUsernameInvites(topicId, fields.usernameInvites).catch((error) => {
			console.error("username invites failed", error)
			onWarning("The topic saved, but its invites didn't go out.")
		})
		// the team change, after the invites
		await topicTeam.assignTopicTeam(topicId)
	}
	return topicId
}

// the feedback for each missing required field, and for each field that Make a Skill could not fill in
export const MISSING_FIELD_NOTES = {
	name: "Please give the topic a title.",
	prompt: "Please write Carl's prompt first.",
	package: "Carl couldn't confirm this package. Please check its language and name.",
	team: "Please pick a team for this Skill.",
} as const

// the way past the daily topic limit after that error's message, with a bigger plan only where one may be bought
export const DAILY_TOPIC_LIMIT_HINTS = {
	purchase: "Move a topic to weekly, or get a bigger pot.",
	gated: "Move a topic to weekly.",
} as const

async function saveEditorFields<Attachment>({
	fields,
	topic,
	createdTopicId,
}: Pick<SaveTopicOptions<Attachment>, "fields" | "topic" | "createdTopicId">): Promise<string> {
	// the payload, and the id of an existing or already created topic
	const payload = toUpdateTopicPayload(fields)
	if (payload.packageSkill && !packageSkill.safeParse(payload.packageSkill).success) {
		throw new Error("Enter the package name for this registry without a version.")
	}
	const existingTopicId = topic?.id ?? createdTopicId.current
	// an existing or already created topic updates in place. a new one is created and yields its id
	let topicId: string
	if (existingTopicId) {
		await sendUpdateTopic(existingTopicId, payload)
		topicId = existingTopicId
	} else {
		topicId = await sendCreateTopic(payload)
		createdTopicId.current = topicId
	}

	// Advance the assignment baseline before any upload can fail.
	if (payload.packageSkill !== undefined) {
		visitAction("visit_skill_action", { action: payload.packageSkill ? "assign" : "clear" })
		fields.packageField?.markPackageSaved()
	}

	return topicId
}
