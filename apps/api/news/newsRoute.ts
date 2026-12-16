// the routes that read the news: the signed-in user's own, and a profile's as anyone may read it

import { HOME_VIEWER_HEADER, toHomeViewerKey } from "@carlnotes/contracts/pageReadRequests"
import { DAY_MS, toUtcDay } from "@carlnotes/contracts/time"
import { profileTopicUpdatesQuery, topicUpdatesQuery, topicUpdatesRecapQuery } from "@carlnotes/contracts/topicUpdates"
import { db } from "@carlnotes/db"
import { cacheJson } from "@carlnotes/db/redis"
import { users } from "@carlnotes/db/schema/users"
import { zValidator } from "@hono/zod-validator"
import { eq } from "drizzle-orm"
import { Hono } from "hono"
import { type AppEnv, currentProfileAudienceUser, currentUser } from "../currentUser"
import { PRIVATE_NO_STORE_CACHE_CONTROL } from "../edgeCache"
import { socialReadRateLimiter, toolCallerRateLimiter } from "../rateLimit"
import { writeRecapWithinBudget } from "../topic/updatesRecap"
import { readTopicUpdates } from "./readTopicUpdates"
import { readCachedTopicUpdates } from "./topicUpdatesCaches"

// what a read with a cursor of another window, or with text that is no cursor, returns
const INVALID_CURSOR_ERROR = { error: "That cursor is not one this window's news returned." }

/**
 * The news routes, both under the social read limit. A profile's news needs no session, and a session that is neither
 * the person's nor an admin's reads what a visitor reads, and so does any read in the visitor audience. A visitor's first
 * page of a window is cached for a minute, and so is a person's own, which their own writes clear. Any other signed-in
 * read is never cached.
 */
const homeTopicUpdates = new Hono<AppEnv>().get(
	"/",
	socialReadRateLimiter,
	zValidator("query", topicUpdatesQuery),
	async (context) => {
		// a user's own news needs an account
		const userId = currentUser(context)
		context.header(HOME_VIEWER_HEADER, toHomeViewerKey(userId))
		if (!userId) {
			return context.json({ error: "Sign in to read your news." }, 401)
		}
		const news = await readCachedTopicUpdates({
			profileUserId: userId,
			userId,
			...(context.req.path.endsWith("/home/topic-updates") ? { place: "home" as const } : {}),
			...context.req.valid("query"),
		})
		return news ? context.json(news) : context.json(INVALID_CURSOR_ERROR, 400)
	},
)
const profileTopicUpdates = new Hono<AppEnv>().get(
	"/",
	socialReadRateLimiter,
	zValidator("query", profileTopicUpdatesQuery),
	async (context) => {
		// a profile nobody has reads as missing
		const [profileUser] = await db
			.select({ id: users.id })
			.from(users)
			.where(eq(users.id, (context.req.param() as { userId: string }).userId))
		if (!profileUser) {
			return context.json({ error: "not found" }, 404)
		}

		// the person and an admin read the news whole, and anyone else, or the visitor audience, its public rows
		const { audience, ...topicUpdatesRead } = context.req.valid("query")
		const userId = currentProfileAudienceUser(context, audience)
		const news = await readCachedTopicUpdates({ profileUserId: profileUser.id, userId, ...topicUpdatesRead })
		return news ? context.json(news) : context.json(INVALID_CURSOR_ERROR, 400)
	},
)

// both generations of installed clients reach the same read through their published paths
export const newsRoute = new Hono<AppEnv>()
	.get("/topic-updates/recap", toolCallerRateLimiter, zValidator("query", topicUpdatesRecapQuery), async (context) => {
		const { place, targetId, audience, window } = context.req.valid("query")
		const readerUserId = currentProfileAudienceUser(context, audience)
		const target = place === "profile" ? { profileUserId: targetId } : { teamId: targetId }
		context.header("Cache-Control", PRIVATE_NO_STORE_CACHE_CONTROL)

		// Resolve visibility and blocks before consulting any stored note.
		const page = await readTopicUpdates({ ...target, userId: readerUserId, window, page: 1 })
		if (!page) {
			return context.notFound()
		}
		// return early for an empty window
		if (!page.newsEvents.length) {
			return context.json({ recap: null })
		}
		// collect topic names and news event titles
		const topicNames = page.newsEvents.map((event) => event.topicName)
		const newsEventTitles = page.newsEvents.flatMap((event) => event.title ?? [])

		// Keep the original field in the cache signature so a rename cannot charge twice for the same visible subjects.
		const payerUserId = currentUser(context)
		const signature = new Bun.CryptoHasher("sha256")
			.update(
				JSON.stringify([
					place,
					targetId,
					window,
					readerUserId,
					payerUserId,
					{ topicNames, findingTitles: newsEventTitles },
				]),
			)
			.digest("hex")
		const recap = await cacheJson({
			key: `topic-updates-recap:${toUtcDay(new Date())}:${signature}`,
			ttlMs: (value: string | null) => (value ? DAY_MS : 60_000),
			load: () => writeRecapWithinBudget(payerUserId, { topicNames, subjectTitles: newsEventTitles }),
		})
		return context.json({ recap })
	})
	.route("/news", homeTopicUpdates)
	.route("/home/topic-updates", homeTopicUpdates)
	.route("/profiles/:userId/news", profileTopicUpdates)
	.route("/profiles/:userId/topic-updates", profileTopicUpdates)
	.get(
		"/teams/:teamId/topic-updates",
		socialReadRateLimiter,
		zValidator("query", topicUpdatesQuery),
		async (context) => {
			const result = await readTopicUpdates({
				teamId: context.req.param("teamId"),
				userId: currentUser(context),
				...context.req.valid("query"),
			})
			return result ? context.json(result) : context.json({ error: "Team updates unavailable." }, 404)
		},
	)
