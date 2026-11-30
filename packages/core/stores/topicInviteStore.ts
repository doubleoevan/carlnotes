import { fetchTopicInviteBadges } from "@carlnotes/client/activityClient"
// the topic invitations waiting for the user's answer, as the badge poll last read them
import type { TopicInviteBadge } from "@carlnotes/contracts/invites"
import { toStoreListeners } from "./storeListeners"

// what the poll last read
let revision = 0
let topicInviteBadges: TopicInviteBadge[] = []
const { publish, useStoreVersion } = toStoreListeners()

/**
 * Replaces the waiting invitations with what the poll last read, and publishes only a changed read.
 */
export function setTopicInviteBadges(updatedTopicInviteBadges: TopicInviteBadge[]): void {
	revision++
	// A changed topic or sender label must update an existing invitation.
	const isUnchanged = JSON.stringify(updatedTopicInviteBadges) === JSON.stringify(topicInviteBadges)
	topicInviteBadges = updatedTopicInviteBadges
	if (!isUnchanged) {
		publish()
	}
}

/** A poll that started before an invitation was accepted cannot put that badge back. */
export function beginTopicInviteBadgeRead(): (badges: TopicInviteBadge[]) => void {
	const version = ++revision
	return (badges) => {
		if (version === revision) {
			setTopicInviteBadges(badges)
		}
	}
}

/** Reads the topic invitations waiting for the user's answer. */
export function useTopicInviteBadges(): TopicInviteBadge[] {
	useStoreVersion()
	return topicInviteBadges
}

/** Refreshes an accepted or declined invitation without overwriting a newer account or write. */
export function refreshTopicInviteBadges(): void {
	const apply = beginTopicInviteBadgeRead()
	void fetchTopicInviteBadges()
		.then(apply)
		.catch(() => {})
}
