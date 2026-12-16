// the signed time of the updates read that offered Play, bound to its target and audience
import { DAY_MS } from "@carlnotes/contracts/time"
import type { TopicUpdatesWindow } from "@carlnotes/contracts/topicUpdates"
import { isSameSignature, toAuthSecretSignature } from "@carlnotes/server/hmac"
import type { TopicUpdatesTarget } from "./topicUpdatesScope"

type WindowAnchor = { target: TopicUpdatesTarget; userId: string | null; window: TopicUpdatesWindow; until: number }

/** Signs a newly read window before its Play action can request speech. */
export function toRecentUpdatesVideoAnchor({ target, userId, window, until }: WindowAnchor): string {
	const value = JSON.stringify([
		"recentUpdatesVideo",
		target.place ?? null,
		target.teamId ?? null,
		target.profileUserId ?? null,
		userId,
		window,
		until,
	])
	return `${until}.${toAuthSecretSignature({ value, purpose: "a Brews News reel", encoding: "base64url" })}`
}

/** Verifies the window came from this reader's updates and is recent enough to prepare or play. */
export function readRecentUpdatesVideoAnchor(anchor: string, scope: Omit<WindowAnchor, "until">): number | null {
	// validate the anchor time
	const until = Number(anchor.split(".")[0])
	const now = Date.now()
	if (!Number.isSafeInteger(until) || until > now || until < now - DAY_MS) {
		return null
	}
	// require a matching signature
	return isSameSignature({ signature: anchor, expectedSignature: toRecentUpdatesVideoAnchor({ ...scope, until }) })
		? until
		: null
}
