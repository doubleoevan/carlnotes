import { fetchTopicInviteBadges, sendAcceptInvite, sendDeclineInvite } from "@carlnotes/client/activityClient"
import type { TopicInviteBadge } from "@carlnotes/contracts/invites"
import { INVITE_REJECTIONS, toInviteDestination } from "../lib/inviteRejections"
import { toStoreListeners } from "./storeListeners"

// what the poll last read
let inviteBadgeRevision = 0
let topicInviteCount = 0
let topicInviteBadges: TopicInviteBadge[] = []
const { publish, useStoreVersion } = toStoreListeners()

/**
 * Replaces the waiting invitations with what the poll last read, and publishes only a changed read.
 */
export function setTopicInviteBadges(
	updatedTopicInviteBadges: TopicInviteBadge[],
	totalCount = updatedTopicInviteBadges.length,
): void {
	inviteBadgeRevision++
	// include changes to the Topic name and the sender in the comparison
	const isInviteListUnchanged =
		totalCount === topicInviteCount && JSON.stringify(updatedTopicInviteBadges) === JSON.stringify(topicInviteBadges)
	topicInviteCount = totalCount
	topicInviteBadges = updatedTopicInviteBadges
	if (!isInviteListUnchanged) {
		publish()
	}
}

/** A poll that started before an invitation was accepted cannot put that badge back. */
export function beginTopicInviteBadgeRead(): (pendingTopicInvites: TopicInviteBadge[], totalCount?: number) => void {
	const readRevision = ++inviteBadgeRevision
	return (pendingTopicInvites, totalCount) => {
		if (readRevision === inviteBadgeRevision) {
			setTopicInviteBadges(pendingTopicInvites, totalCount)
		}
	}
}

/**
 * Returns the total including invitations outside the preview.
 */
export function useTopicInviteCount(): number {
	useStoreVersion()
	return topicInviteCount
}

/** Reads the topic invitations waiting for the user's answer. */
export function useTopicInviteBadges(): TopicInviteBadge[] {
	useStoreVersion()
	return topicInviteBadges
}

/**
 * Returns the reason a Topic invitation could not be accepted, or null on success.
 */
export async function acceptTopicInvite(inviteId: string): Promise<string | null> {
	// refresh even when an invitation expired while the Activity table was open
	const inviteResponse = await sendAcceptInvite(inviteId)
	refreshTopicInviteBadges(inviteId)
	const inviteDestination = toInviteDestination(inviteResponse)
	if (inviteDestination.kind === "rejection") {
		return INVITE_REJECTIONS[inviteDestination.rejection]
	}
	return inviteDestination.kind === "team" ? INVITE_REJECTIONS.unknown : null
}

/**
 * Clears a Topic invitation after the server records the decline.
 */
export async function declineTopicInvite(inviteId: string): Promise<void> {
	await sendDeclineInvite(inviteId)
	refreshTopicInviteBadges(inviteId)
}

// clear only the answered invitation before checking for any others on the same Topic
function refreshTopicInviteBadges(inviteId: string): void {
	// Preserve the confirmed count if a poll already removed the invitation.
	const pendingBadges = topicInviteBadges.filter((invite) => invite.inviteId !== inviteId)
	const removedCount = topicInviteBadges.length - pendingBadges.length
	setTopicInviteBadges(pendingBadges, Math.max(pendingBadges.length, topicInviteCount - removedCount))
	const applyTopicInviteBadges = beginTopicInviteBadgeRead()
	void fetchTopicInviteBadges()
		.then(({ invites, totalCount }) => applyTopicInviteBadges(invites, totalCount))
		.catch(() => {})
}
