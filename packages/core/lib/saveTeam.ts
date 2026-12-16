// the team save flow: the create, the save that creates or updates, and what each rejection tells the person saving
import {
	type CreateTeamRejection,
	sendCreateTeam,
	sendTeamTopicChanges,
	sendUpdateTeam,
} from "@carlnotes/client/teamClient"
import { toChunks } from "@carlnotes/contracts/arrays"
import type { CreateTeamPayload } from "@carlnotes/contracts/payloads"
import { TEAM_TOPIC_CHANGE_BATCH_SIZE } from "@carlnotes/contracts/teams"
import { IMAGE_UPLOAD_FAILED_TEXT, toAvatarRejectionText } from "./imageUpload"
import type { PendingInvite } from "./teamFields"

// what each rejection tells the person saving a team, in the team modal and the topic modal's teams field
export const TEAM_REJECTION_REASONS: Record<CreateTeamRejection, string> = {
	quota: "You have reached your limit of teams for one day. Try again tomorrow.",
	"name-taken": "A team already has that name. Try another.",
	failed: "That team didn't save. Try again.",
}

// a created team's id, or the rejection reason to show
export type CreateTeamResult = { teamId: string } | { rejection: string }

// the writes one team save makes
export interface SaveTeamOptions<Avatar> {
	// the team being edited. absent creates one
	team?: { teamId: string }
	fields: CreateTeamPayload
	// the topics the team held when the modal was opened, which the selected list is compared against
	currentTopicIds: string[]
	// the invitations entered while creating, sent after the team has been created
	pendingInvites: PendingInvite[]
	avatarFile: Avatar | null
	uploadAvatar: (teamId: string, avatar: Avatar) => Promise<string | null>
	sendInvites: (teamId: string, invites: PendingInvite[]) => Promise<void>
	onTeamSaved: (team: { teamId: string }) => void
	onTeamCreated?: (teamId: string) => void
	onTopicsSaved?: (topicIds: string[]) => void
}

/**
 * Saves the team and its avatar, returning a rejection to show in place, or null once every write succeeded.
 */
export async function saveTeam<Avatar>({
	team,
	fields,
	currentTopicIds,
	pendingInvites,
	avatarFile,
	uploadAvatar,
	sendInvites,
	onTeamSaved,
	onTeamCreated,
	onTopicsSaved,
}: SaveTeamOptions<Avatar>): Promise<string | null> {
	// an edit updates its fields, and a create saves the team its avatar attaches to
	let teamId = team?.teamId ?? ""
	if (team) {
		// a taken name and a failed save each show their own reason
		const updateRejection = await sendUpdateTeam(team.teamId, {
			name: fields.name,
			description: fields.description,
			isPublic: fields.isPublic,
		})
		if (updateRejection) {
			return TEAM_REJECTION_REASONS[updateRejection]
		}

		// new selected topics are added and dropped ones are deleted
		const topicRejection = await saveTeamTopics({
			teamId,
			currentTopicIds,
			selectedTopicIds: fields.topicIds,
			onTopicsSaved,
		})
		if (topicRejection) {
			return topicRejection
		}
	} else {
		// a create shows its rejection reason in place
		const createTeamResult = await createTeam(fields)
		if ("rejection" in createTeamResult) {
			return createTeamResult.rejection
		}
		teamId = createTeamResult.teamId
		onTeamCreated?.(teamId)
		onTopicsSaved?.(fields.topicIds)
	}

	// let each platform report the results of the staged invitations
	await sendInvites(teamId, pendingInvites)

	// the selected avatar image uploads before a created team's page opens
	if (avatarFile) {
		const avatarRejection = await uploadAvatar(teamId, avatarFile)
		if (avatarRejection) {
			return toAvatarRejectionText(avatarRejection, IMAGE_UPLOAD_FAILED_TEXT)
		}
	}

	// a created team opens its page with the image in place
	if (!team) {
		onTeamSaved({ teamId })
	}
	return null
}

// retain each successful write for a retry, and stop before removals if an addition failed
async function saveTeamTopics({
	teamId,
	currentTopicIds,
	selectedTopicIds,
	onTopicsSaved,
}: {
	teamId: string
	currentTopicIds: string[]
	selectedTopicIds: string[]
	onTopicsSaved?: (topicIds: string[]) => void
}): Promise<string | null> {
	// Keep additions ahead of removals. A rejected change leaves the rest for the next save.
	const savedTopicIds = new Set(currentTopicIds)
	const selectedTopicIdSet = new Set(selectedTopicIds)
	const changes = [
		...[...selectedTopicIdSet]
			.filter((id) => !savedTopicIds.has(id))
			.map((topicId) => ({ topicId, action: "add" as const })),
		...[...savedTopicIds]
			.filter((id) => !selectedTopicIdSet.has(id))
			.map((topicId) => ({ topicId, action: "remove" as const })),
	]
	// send topic changes in batches
	for (const batch of toChunks(changes, TEAM_TOPIC_CHANGE_BATCH_SIZE)) {
		const { applied, rejection } = await sendTeamTopicChanges(teamId, batch)
		for (const { action, topicId } of batch.slice(0, applied)) {
			// track each accepted addition or removal
			if (action === "add") {
				savedTopicIds.add(topicId)
			} else {
				savedTopicIds.delete(topicId)
			}
			// publish partial progress before returning a rejection
			onTopicsSaved?.([...savedTopicIds])
		}
		if (rejection) {
			return rejection
		}
	}
	return null
}

/**
 * Creates the invite-link button's team with no topics, so the final Save attaches the selection once.
 */
export async function createTeamForInviteLink(fields: CreateTeamPayload): Promise<CreateTeamResult> {
	return createTeam({ ...fields, topicIds: [] })
}

/**
 * Creates a team, returning its id or the rejection reason to show.
 */
export async function createTeam(fields: CreateTeamPayload): Promise<CreateTeamResult> {
	const sendCreateTeamResult = await sendCreateTeam(fields)
	if ("rejection" in sendCreateTeamResult) {
		return { rejection: TEAM_REJECTION_REASONS[sendCreateTeamResult.rejection] }
	}
	return sendCreateTeamResult
}
