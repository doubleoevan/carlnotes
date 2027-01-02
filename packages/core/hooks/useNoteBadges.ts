import { fetchNoteBadges, sendNoteRead } from "@carlnotes/client/noteClient"
import type { NoteBadgesResponse } from "@carlnotes/contracts/notes"
import { useEffect } from "react"
import {
	isNoteBadgeAccount,
	markNoteOpened,
	setNoteBadges,
	settleNoteOpened,
	toNoteBadgeGeneration,
} from "../stores/noteBadgeStore"

let refreshVersion = 0

/** Captures the account and read order before fetching note badges. */
export function beginNoteBadgeRead(userId: string): (badges: NoteBadgesResponse) => void {
	// capture the account and refresh version
	const generation = toNoteBadgeGeneration()
	const version = ++refreshVersion
	return (badges) => {
		// publish only the latest matching badges
		if (isNoteBadgeAccount(userId, generation) && version === refreshVersion) {
			setNoteBadges(badges.badges, badges.totals, badges.nextCursor, badges.version)
		}
	}
}

/**
 * Records only a successfully loaded note as read, rolling back any unacknowledged suppression.
 */
export function useNoteRead(noteId: string | null, userId: string | null | undefined): void {
	useEffect(() => {
		if (noteId && userId) {
			void recordNoteRead(noteId, userId)
		}
	}, [noteId, userId])
}

/**
 * Clears a note tentatively, then releases that suppression after the server responds and counts refresh.
 */
export async function recordNoteRead(noteId: string, userId: string): Promise<boolean> {
	const generation = toNoteBadgeGeneration()
	if (!isNoteBadgeAccount(userId, generation)) {
		return false
	}
	// hide the note's badges, send the read, and refresh the counts if the server acknowledges it
	const token = markNoteOpened(noteId)
	try {
		const isAcknowledged = await sendNoteRead(noteId)
		if (isAcknowledged) {
			await refreshNoteBadges(userId, generation)
		}
		return isAcknowledged
	} finally {
		// release the hidden badges if this account and generation are still current
		if (isNoteBadgeAccount(userId, generation)) {
			settleNoteOpened(noteId, token)
		}
	}
}

// failed refreshes retain the last confirmed counts instead of displaying an invented zero
async function refreshNoteBadges(userId: string, generation: number): Promise<void> {
	if (!isNoteBadgeAccount(userId, generation)) {
		return
	}
	try {
		// apply the counts only if the account is current and no newer refresh started
		const apply = beginNoteBadgeRead(userId)
		apply(await fetchNoteBadges())
	} catch {
		// the next foreground, reconnect or interval retries without clearing confirmed counts
	}
}
