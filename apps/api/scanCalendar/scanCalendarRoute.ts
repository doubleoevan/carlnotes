// the Scan Calendar's read and writes: the range's entries, a Schedule Change's save and its Undo, and the schedule
// card's schedule save, each write with the Topic's new estimate for its payer. A refusal is a 409 conflict with the
// version stored now, a 403, a 404, or a 422 with the reason the app words. Beside them, the user's private feed url,
// its reset, and the feed itself, which its token alone authorizes

import {
	calendarStatusRequest,
	scanCalendarHistoryQuery,
	scanCalendarQuery,
	scanCalendarTopicsQuery,
	scheduleChangePayload,
	topicSchedulePayload,
	undoScheduleChangePayload,
} from "@carlnotes/contracts/scanCalendar"
import { trackEvent } from "@carlnotes/server/analytics"
import { zValidator } from "@hono/zod-validator"
import { type Context, Hono } from "hono"
import { type AppEnv, currentUser } from "../currentUser"
import { PRIVATE_NO_STORE_CACHE_CONTROL } from "../edgeCache"
import { socialReadRateLimiter, toolCallerRateLimiter } from "../rateLimit"
import { NOINDEX_HEADER } from "../responseHeaders"
import { parseHistoryCursor } from "./calendarHistory"
import type { UnsavedScheduleWrite } from "./editableScheduledSlots"
import { loadTopicEstimate } from "./scanCalendarEstimates"
import { loadScanCalendarFeedIcs } from "./scanCalendarFeed"
import {
	loadOrCreateScanCalendarFeedUrl,
	loadScanCalendarFeedUserId,
	resetScanCalendarFeedUrl,
} from "./scanCalendarFeedTokens"
import {
	loadCalendarHistory,
	loadCalendarTopicPage,
	loadRunningCalendarEntries,
	loadScanCalendar,
} from "./scanCalendarRead"
import { saveScheduleChange } from "./scheduleChangeSaves"
import { undoScheduleChange } from "./scheduleChangeUndo"
import { updateTopicSchedule } from "./updateTopicSchedule"

export const scanCalendarRoute = new Hono<AppEnv>()
	.get("/scan-calendar", socialReadRateLimiter, zValidator("query", scanCalendarQuery), async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}

		// the range's entries for this user alone, never cached
		const { from, to, followed } = context.req.valid("query")
		context.header("Cache-Control", PRIVATE_NO_STORE_CACHE_CONTROL)
		return context.json(
			await loadScanCalendar({ userId, from: new Date(from), to: new Date(to), isFollowedShown: followed === "true" }),
		)
	})
	.post("/scan-calendar/status", socialReadRateLimiter, zValidator("json", calendarStatusRequest), async (context) => {
		// Use the signed-in calendar's permissions and never cache a running set.
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		context.header("Cache-Control", PRIVATE_NO_STORE_CACHE_CONTROL)
		return context.json({ running: await loadRunningCalendarEntries(userId, context.req.valid("json").entries) })
	})
	.get(
		"/scan-calendar/topics",
		socialReadRateLimiter,
		zValidator("query", scanCalendarTopicsQuery),
		async (context) => {
			// Keep later pages under the same account and range checks as the first.
			const userId = currentUser(context)
			if (!userId) {
				return context.json({ error: "unauthorized" }, 401)
			}
			const { from, to, followed, topicCursor } = context.req.valid("query")
			context.header("Cache-Control", PRIVATE_NO_STORE_CACHE_CONTROL)
			// Leave forecasts and past entries to their own reads.
			return context.json(
				await loadCalendarTopicPage({
					userId,
					from: new Date(from),
					to: new Date(to),
					isFollowedShown: followed === "true",
					topicCursor,
				}),
			)
		},
	)
	.get(
		"/scan-calendar/history",
		socialReadRateLimiter,
		zValidator("query", scanCalendarHistoryQuery),
		async (context) => {
			// Check the session and the cursor before reading history.
			const userId = currentUser(context)
			if (!userId) {
				return context.json({ error: "unauthorized" }, 401)
			}
			const query = context.req.valid("query")
			// Reject cursors that do not identify a past entry.
			const after = parseHistoryCursor(query.cursor)
			if (!after) {
				return context.json({ error: "Invalid calendar cursor" }, 400)
			}

			// Continue only the past entries for this account.
			context.header("Cache-Control", PRIVATE_NO_STORE_CACHE_CONTROL)
			return context.json(await loadCalendarHistory(userId, query, after))
		},
	)
	.get("/scan-calendar/feed", async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}

		// the user's feed url, created on the first read
		context.header("Cache-Control", PRIVATE_NO_STORE_CACHE_CONTROL)
		return context.json({ feedUrl: await loadOrCreateScanCalendarFeedUrl(userId) })
	})
	.post("/scan-calendar/feed/reset", toolCallerRateLimiter, async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}

		// a new url, which stops the earlier one, counted once it is saved
		context.header("Cache-Control", PRIVATE_NO_STORE_CACHE_CONTROL)
		const feedUrl = await resetScanCalendarFeedUrl(userId)
		trackEvent("scan_calendar_feed_reset", userId)
		return context.json({ feedUrl })
	})
	.get("/calendar-feeds/:tokenFile", async (context) => {
		// the user the token names, or not found for an unknown or a reset token
		const tokenFile = context.req.param("tokenFile")
		const userId = tokenFile.endsWith(".ics") ? await loadScanCalendarFeedUserId(tokenFile.slice(0, -4)) : null
		if (!userId) {
			return context.text("not found", 404)
		}

		// the user's feed, never cached at the edge or indexed
		const feedIcs = await loadScanCalendarFeedIcs({ userId, now: new Date() })
		return context.body(feedIcs, 200, {
			"Content-Type": "text/calendar; charset=utf-8",
			"Cache-Control": PRIVATE_NO_STORE_CACHE_CONTROL,
			...NOINDEX_HEADER,
		})
	})
	.post(
		"/topics/:id/schedule-changes",
		toolCallerRateLimiter,
		zValidator("json", scheduleChangePayload),
		async (context) => {
			// reject a signed-out visitor
			const userId = currentUser(context)
			if (!userId) {
				return context.json({ error: "unauthorized" }, 401)
			}

			// save the move or the skip, and return its id for Undo with the Topic's new version and estimate
			const topicId = context.req.param("id")
			const saveResult = await saveScheduleChange({ userId, topicId, payload: context.req.valid("json") })
			if (saveResult.status !== "saved") {
				return toUnsavedScheduleWriteResponse(context, saveResult)
			}
			return context.json({
				scheduleChangeId: saveResult.scheduleChangeId,
				scheduleVersion: saveResult.scheduleVersion,
				topicEstimate: await loadTopicEstimate({ userId, topicId }),
			})
		},
	)
	.delete(
		"/topics/:id/schedule-changes/:scheduleChangeId",
		toolCallerRateLimiter,
		zValidator("json", undoScheduleChangePayload),
		async (context) => {
			// reject a signed-out visitor
			const userId = currentUser(context)
			if (!userId) {
				return context.json({ error: "unauthorized" }, 401)
			}

			// undo the change, for Undo and "Put it back", and return the Topic's new version and estimate
			const topicId = context.req.param("id")
			const undoResult = await undoScheduleChange({
				userId,
				topicId,
				scheduleChangeId: context.req.param("scheduleChangeId"),
				scheduleVersion: context.req.valid("json").scheduleVersion,
			})
			if (undoResult.status !== "undone") {
				return toUnsavedScheduleWriteResponse(context, undoResult)
			}
			return context.json({
				scheduleVersion: undoResult.scheduleVersion,
				topicEstimate: await loadTopicEstimate({ userId, topicId }),
			})
		},
	)
	.patch("/topics/:id/schedule", toolCallerRateLimiter, zValidator("json", topicSchedulePayload), async (context) => {
		// reject a signed-out visitor
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}

		// save the schedule card's fields and return the Topic's new version and estimate
		const topicId = context.req.param("id")
		const updateResult = await updateTopicSchedule({ userId, topicId, payload: context.req.valid("json") })
		if (updateResult.status === "saved") {
			return context.json({
				scheduleVersion: updateResult.scheduleVersion,
				topicEstimate: await loadTopicEstimate({ userId, topicId }),
			})
		}

		// a new frequency on a Topic with a fixed frequency returns a 409 with the refusal's text
		if (updateResult.status === "fixedSetting") {
			return context.json({ error: updateResult.refusalText }, 409)
		}

		// a daily frequency past the plan's limit is the Topic edit's quota rejection
		return updateResult.status === "dailyFrequency"
			? context.json({ error: "daily topic limit reached", dailyTopicLimit: updateResult.limit }, 429)
			: toUnsavedScheduleWriteResponse(context, updateResult)
	})

// the response for a write that did not save
function toUnsavedScheduleWriteResponse(context: Context<AppEnv>, unsavedScheduleWrite: UnsavedScheduleWrite) {
	switch (unsavedScheduleWrite.status) {
		// a write from a stale read is a conflict, and a refused one names its reason
		case "conflict":
			return context.json({ error: "conflict" as const }, 409)
		case "refused":
			return context.json({ error: "refused" as const, reason: unsavedScheduleWrite.reason }, 422)
		// a Topic the user may not edit, and one they may not see, which reads as missing
		case "forbidden":
			return context.json({ error: "forbidden" }, 403)
		default:
			return context.json({ error: "not found" }, 404)
	}
}
