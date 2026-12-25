// a user's private Scan Calendar Feed token: created on the first read of its url, replaced by a reset, and looked up
// by the feed's document route, where the token alone authorizes the request

import { db } from "@carlnotes/db"
import { scanCalendarFeedTokens } from "@carlnotes/db/schema/scanCalendar"
import { appUrl } from "@carlnotes/server/appUrl"
import { eq } from "drizzle-orm"

/**
 * Returns the user's feed url, creating the user's token on the first read.
 */
export async function loadOrCreateScanCalendarFeedUrl(userId: string): Promise<string> {
	// a user who has a token reads it with no write
	const savedToken = await loadFeedToken(userId)
	if (savedToken) {
		return toScanCalendarFeedUrl(savedToken)
	}

	// create the token, then read back whichever request created it
	await db
		.insert(scanCalendarFeedTokens)
		.values({ userId, token: toNewFeedToken() })
		.onConflictDoNothing({ target: scanCalendarFeedTokens.userId })
	const feedToken = await loadFeedToken(userId)

	// the insert above leaves the user a row, so a missing one is a database fault
	if (!feedToken) {
		throw new Error("The scan calendar feed token was not saved")
	}
	return toScanCalendarFeedUrl(feedToken)
}

// the user's feed token, or null if the user has none yet
async function loadFeedToken(userId: string): Promise<string | null> {
	const [feedTokenRow] = await db
		.select({ token: scanCalendarFeedTokens.token })
		.from(scanCalendarFeedTokens)
		.where(eq(scanCalendarFeedTokens.userId, userId))
	return feedTokenRow?.token ?? null
}

/**
 * Replaces the user's token, so the earlier url stops working, and returns the new url.
 */
export async function resetScanCalendarFeedUrl(userId: string): Promise<string> {
	const token = toNewFeedToken()
	await db
		.insert(scanCalendarFeedTokens)
		.values({ userId, token })
		.onConflictDoUpdate({ target: scanCalendarFeedTokens.userId, set: { token, createdAt: new Date() } })
	return toScanCalendarFeedUrl(token)
}

/**
 * Returns the id of the user a feed token belongs to, or null for a token no user holds.
 */
export async function loadScanCalendarFeedUserId(token: string): Promise<string | null> {
	const [feedTokenRow] = await db
		.select({ userId: scanCalendarFeedTokens.userId })
		.from(scanCalendarFeedTokens)
		.where(eq(scanCalendarFeedTokens.token, token))
	return feedTokenRow?.userId ?? null
}

// a new token from 24 random bytes
function toNewFeedToken(): string {
	return Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url")
}

// the feed url a token names
function toScanCalendarFeedUrl(token: string): string {
	return `${appUrl()}/api/calendar-feeds/${token}.ics`
}
