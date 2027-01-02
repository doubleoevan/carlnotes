// the routes that read the news: the signed-in user's own, and a profile's as anyone may read it

import { HOME_VIEWER_HEADER, toHomeViewerKey } from "@carlnotes/contracts/pageReadRequests"
import { toUtcDay } from "@carlnotes/contracts/time"
import { toTopicKind } from "@carlnotes/contracts/topicKinds"
import {
	profileTopicUpdatesQuery,
	type TopicUpdatesResponse,
	toNewsEventTopicKindFields,
	topicUpdatesQuery,
	topicUpdatesRecapQuery,
} from "@carlnotes/contracts/topicUpdates"
import { db } from "@carlnotes/db"
import { users } from "@carlnotes/db/schema/users"
import { loadClosedInspectionTopicIds } from "@carlnotes/db/topicViewAccess"
import { zValidator } from "@hono/zod-validator"
import { eq } from "drizzle-orm"
import { Hono } from "hono"
import { type AppEnv, currentProfileAudienceUser, currentUser } from "../currentUser"
import { PRIVATE_NO_STORE_CACHE_CONTROL } from "../edgeCache"
import { socialReadRateLimiter, toolCallerRateLimiter } from "../rateLimit"
import { loadCachedRecap } from "../topic/recapCache"
import { writeRecapWithinBudget } from "../topic/updatesRecap"
import { type ReadTopicUpdatesOptions, readTopicUpdates } from "./readTopicUpdates"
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

		// resolve visibility and blocks before consulting any stored note.
		const firstPage = { ...target, userId: readerUserId, window, page: 1 }
		const recapPage = await readRecapPage(firstPage)
		if (!recapPage) {
			return context.notFound()
		}
		// return early for an empty window
		if (!recapPage.newsEvents.length) {
			return context.json({ recap: null })
		}
		// collect topic names and news event titles
		const topicNames = recapPage.newsEvents.map((event) => event.topicName)
		const newsEventTitles = recapPage.newsEvents.flatMap((event) => event.title ?? [])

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
		// keep history separate for each period on the signed-in reader's own Café.
		const isOwnProfile =
			place === "profile" && audience === "user" && readerUserId === targetId && payerUserId === targetId
		const recap = await loadCachedRecap({
			key: `topic-updates-recap:${toUtcDay(new Date())}:${signature}`,
			currentSources: recapPage.newsEvents,
			historyKey: isOwnProfile ? `previous-profile-recap:${targetId}:${window}` : undefined,
			load: async () => ({
				text: await writeRecapWithinBudget(payerUserId, { topicNames, subjectTitles: newsEventTitles }),
				sources: recapPage.newsEvents,
				cursor: recapPage.cursor,
			}),
			// reopen the original time range under current permissions.
			readSources: async ({ cursor }) =>
				cursor ? (await readRecapPage({ ...firstPage, cursor }))?.newsEvents : undefined,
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

// exclude closed Inspections even when an earlier episode still appears in the owner's news.
async function readRecapPage(options: ReadTopicUpdatesOptions): Promise<TopicUpdatesResponse | null> {
	const recapPage = await readTopicUpdates(options)
	if (!recapPage) {
		return null
	}
	// check all Inspection grants together before using any current or earlier recap.
	const closedTopicIds = await loadClosedInspectionTopicIds(
		recapPage.newsEvents.map((newsEvent) => ({
			id: newsEvent.topicId,
			topicKind: toTopicKind(toNewsEventTopicKindFields(newsEvent)),
		})),
	)
	return closedTopicIds.size
		? { ...recapPage, newsEvents: recapPage.newsEvents.filter((event) => !closedTopicIds.has(event.topicId)) }
		: recapPage
}
