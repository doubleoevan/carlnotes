// the app's own writes to the sessions that Better Auth caches in Redis.
// a session is stored under its token as { session, user }, and active-sessions-<userId> lists a user's tokens

import { HOUR_MS } from "@carlnotes/contracts/time"
import { and, asc, eq, gt, inArray, lt, type SQL } from "drizzle-orm"
import { db } from "./index"
import { deleteRedisKeys, readRedisJson, readRedisJsonBatch, replaceRedisJson, saveRedisJson } from "./redis"
import { sessions, users } from "./schema/users"

// one entry of a user's active-sessions list, in the shape that Better Auth writes
type ActiveSession = { token: string; expiresAt: number }

// a session's Redis entry holds the session row and the users row from when the entry was written
type StoredSession = { session: { expiresAt: string | Date }; user: unknown }

// the session row that Better Auth's session update hook passes
type RefreshedSession = { token: string; userId: string; expiresAt: Date }

// how long a user's sessions stay marked as revoked, during which none of them is cached. an account's close
// takes far less
const SESSIONS_REVOKED_MS = HOUR_MS

// how many expired sessions one sweep deletes
const EXPIRED_SESSION_BATCH_SIZE = 1000

// how a users row is read. a test passes a fake
type LoadUserRow = (userId: string) => Promise<unknown>

/**
 * Rewrites each of the user's Redis sessions with a fresh read of the users row.
 * The next request reads a changed plan, role, username, avatar, or invite access without a new sign-in.
 */
export async function refreshSessionUser(userId: string, loadUser: LoadUserRow = loadUserRow): Promise<void> {
	// read the fresh users row. a closed account has none
	const userRow = await loadUser(userId)
	if (!userRow) {
		return
	}

	// the stored sessions of every token that the user holds and that has not expired
	const sessionTokens = await loadSessionTokens(userId, gt(sessions.expiresAt, new Date()))
	const storedSessionByToken = await readRedisJsonBatch<StoredSession>(sessionTokens)

	// rewrite the stored sessions together with the fresh row and keep each session's expiry.
	// a session deleted since the read stays deleted
	await Promise.all(
		[...storedSessionByToken].map(async ([sessionToken, storedSession]) => {
			const ttlMs = new Date(storedSession.session.expiresAt).getTime() - Date.now()
			if (ttlMs > 0) {
				await replaceRedisJson({ key: sessionToken, value: { ...storedSession, user: userRow }, ttlMs })
			}
		}),
	)
}

/**
 * Deletes one batch of expired sessions, oldest first.
 */
export async function deleteExpiredSessions(now: Date): Promise<void> {
	const expiredSessions = db
		.select({ id: sessions.id })
		.from(sessions)
		.where(lt(sessions.expiresAt, now))
		.orderBy(asc(sessions.expiresAt))
		.limit(EXPIRED_SESSION_BATCH_SIZE)

	// delete that batch in the same statement
	await db.delete(sessions).where(inArray(sessions.id, expiredSessions))
}

/**
 * Deletes the user's Redis sessions and active-sessions list. Returns false if Redis is unreachable.
 * The session tokens come from Postgres, which keeps every live session. A token that the list missed is deleted too.
 * The user's sessions are marked as revoked first, so cacheSession stores none of them while the mark lasts.
 */
export async function revokeUserSessions(userId: string): Promise<boolean> {
	// every session token that the user holds, and the active-sessions list
	const sessionTokens = await loadSessionTokens(userId)
	const redisKeys = [...sessionTokens, toActiveSessionsKey(userId)]

	// the mark goes first. a session cached before the mark is deleted below, and one cached after it deletes itself
	await saveRedisJson({ key: toSessionsRevokedKey(userId), value: true, ttlMs: SESSIONS_REVOKED_MS })

	// delete the tokens and the list in one command. null means Redis is unreachable
	const deletedKeyCount = await deleteRedisKeys(...redisKeys)
	return deletedKeyCount !== null
}

/**
 * Stores a refreshed session in Redis until the session expires, if Redis holds no copy.
 * The session's token is added to the user's active-sessions list. A session of a user whose sessions are marked
 * as revoked is not left stored.
 */
export async function cacheSession(session: RefreshedSession, loadUser: LoadUserRow = loadUserRow): Promise<void> {
	// skip a session that is expired or already stored
	const ttlMs = session.expiresAt.getTime() - Date.now()
	if (ttlMs <= 0 || (await readRedisJson(session.token)) !== null) {
		return
	}

	// store the session with the fresh users row. a closed account has none
	const userRow = await loadUser(session.userId)
	if (!userRow) {
		return
	}
	await saveRedisJson({ key: session.token, value: { session, user: userRow }, ttlMs })

	// read the active-sessions list, add the token, and drop expired entries.
	// the list expires with the session that expires last
	const now = Date.now()
	const storedActiveSessions = (await readRedisJson<ActiveSession[]>(toActiveSessionsKey(session.userId))) ?? []
	const otherActiveSessions = storedActiveSessions.filter(
		(activeSession) => activeSession.expiresAt > now && activeSession.token !== session.token,
	)
	const activeSessions = [...otherActiveSessions, { token: session.token, expiresAt: session.expiresAt.getTime() }]
	const activeSessionsTtlMs = Math.max(...activeSessions.map((activeSession) => activeSession.expiresAt)) - now
	await saveRedisJson({ key: toActiveSessionsKey(session.userId), value: activeSessions, ttlMs: activeSessionsTtlMs })

	// the mark is read after both writes, so a revocation that deleted the user's sessions before them is seen here,
	// and one that marks later deletes them itself
	if (await readRedisJson(toSessionsRevokedKey(session.userId))) {
		await deleteRedisKeys(session.token, toActiveSessionsKey(session.userId))
	}
}

// the users row that a session entry stores, or undefined for a closed account
async function loadUserRow(userId: string): Promise<unknown> {
	const [userRow] = await db.select().from(users).where(eq(users.id, userId))
	return userRow
}

// every session token that the user holds and the filter keeps, read from Postgres, which keeps every session until the
// sweep deletes it as expired
async function loadSessionTokens(userId: string, sessionFilter?: SQL): Promise<string[]> {
	const sessionRows = await db
		.select({ token: sessions.token })
		.from(sessions)
		.where(and(eq(sessions.userId, userId), sessionFilter))
	return sessionRows.map((sessionRow) => sessionRow.token)
}

// the key of the mark that a user's sessions are revoked
function toSessionsRevokedKey(userId: string): string {
	return `sessions-revoked-${userId}`
}

// the key of a user's active-sessions list
function toActiveSessionsKey(userId: string): string {
	return `active-sessions-${userId}`
}
