// the Play request and subsequent status and media reads all resolve the same authorized window
import { PODCAST_EPISODE_TASK_QUEUE } from "@carlnotes/contracts/podcastEpisodeWork"
import {
	type RecentUpdatesVideoQuery,
	type RecentUpdatesVideoResponse,
	recentUpdatesVideoQuery,
	toRecentUpdatesVideoChapterCount,
} from "@carlnotes/contracts/recentUpdatesVideo"
import { DAY_MS } from "@carlnotes/contracts/time"
import { TOPIC_UPDATES_WINDOW_MILLISECONDS } from "@carlnotes/contracts/topicUpdates"
import { db } from "@carlnotes/db"
import { loadRecentUpdatesVideo, loadRecentUpdatesVideoChapter } from "@carlnotes/db/recentUpdatesVideo"
import { RECENT_UPDATES_VIDEO_RECORDING_KINDS, recentUpdatesVideoRecordings } from "@carlnotes/db/schema/podcast"
import { attachmentStream } from "@carlnotes/db/store"
import {
	isRecentUpdatesVideoSpeechAllowed,
	toRecentUpdatesVideoAudioKey,
	toRecentUpdatesVideoTurns,
} from "@carlnotes/pipeline/podcast/recentUpdatesVideoRecording"
import { isWorkflowRunning, startWorkflowOnce } from "@carlnotes/pipeline/temporalClient"
import { loadPodcastCardPosterPng } from "@carlnotes/pipeline/topicVideo/videoFrames"
import { reportError } from "@carlnotes/server/monitoring"
import { zValidator } from "@hono/zod-validator"
import { and, eq, gt, inArray } from "drizzle-orm"
import { Hono } from "hono"
import { type AppContext, type AppEnv, currentUser } from "../currentUser"
import { PRIVATE_NO_STORE_CACHE_CONTROL } from "../edgeCache"
import { countPodcastEpisodePlayRequest, toPodcastEpisodeFileResponse } from "../podcast/podcastEpisodeFiles"
import { loadAccessiblePodcastEpisode } from "../podcast/podcastEpisodeRows"
import { loadReadyTopicVideoFiles, TOPIC_VIDEO_FILE } from "../podcast/topicVideos"
import { countSpeechRateLimitHit, socialReadRateLimiter } from "../rateLimit"
import { loadTopicOwners } from "../topic/topicOwners"
import { resolveClientAddress } from "../trustedProxies"

export const recentUpdatesVideoRoute = new Hono<AppEnv>()
	.get("/recent-updates-video/hosts.png", async () => {
		return new Response(new Uint8Array(await loadPodcastCardPosterPng()).buffer, {
			headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" },
		})
	})
	.post(
		"/recent-updates-video",
		socialReadRateLimiter,
		zValidator("json", recentUpdatesVideoQuery),
		async (context) => {
			const response = await readRecentUpdatesVideo(context, context.req.valid("json"), true)
			return response ? context.json(response) : context.json({ error: "This updates window has expired." }, 404)
		},
	)
	.get(
		"/recent-updates-video",
		socialReadRateLimiter,
		zValidator("query", recentUpdatesVideoQuery),
		async (context) => {
			const response = await readRecentUpdatesVideo(context, context.req.valid("query"), false)
			return response ? context.json(response) : context.json({ error: "This updates window has expired." }, 404)
		},
	)
	.post(
		"/recent-updates-video/media/:id/played",
		socialReadRateLimiter,
		zValidator("json", recentUpdatesVideoQuery),
		async (context) => {
			// Only a started, still accessible chapter counts toward this episode's listener count.
			const listenerUserId = currentUser(context)
			const chapter = await loadRecentUpdatesVideoChapter(
				listenerUserId,
				context.req.valid("json"),
				context.req.param("id"),
			)
			if (!chapter) {
				return context.notFound()
			}
			const accessiblePodcastEpisode = await loadAccessiblePodcastEpisode({
				userId: listenerUserId,
				podcastEpisodeId: chapter.podcastEpisodeId,
			})
			if (!accessiblePodcastEpisode) {
				return context.notFound()
			}
			countPodcastEpisodePlayRequest(
				context,
				{ listenerUserId, accessiblePodcastEpisode, playTokenCaller: null },
				"video",
			)
			return context.json({ ok: true })
		},
	)
	.get("/recent-updates-video/media/:id/:part", zValidator("query", recentUpdatesVideoQuery), async (context) => {
		context.header("Cache-Control", PRIVATE_NO_STORE_CACHE_CONTROL)
		const query = context.req.valid("query")
		const { id, part } = context.req.param()

		// bookends are bound to the current complete playlist and to the requesting payer
		if (part === "audio") {
			const recentUpdatesVideo = await loadRecentUpdatesVideoWithBookends(context, query)
			if (!recentUpdatesVideo?.bookends.some((bookend) => bookend.id === id)) {
				return context.notFound()
			}
			// verify readiness before serving the audio
			const [ready] = await db
				.select({ id: recentUpdatesVideoRecordings.id })
				.from(recentUpdatesVideoRecordings)
				.where(
					and(
						eq(recentUpdatesVideoRecordings.id, id),
						eq(recentUpdatesVideoRecordings.status, "ready"),
						gt(recentUpdatesVideoRecordings.expiresAt, new Date()),
					),
				)
			return ready
				? toPodcastEpisodeFileResponse(context, {
						objectKey: toRecentUpdatesVideoAudioKey(id),
						byteSize: null,
						contentType: "audio/mpeg",
						urlFieldName: "audioUrl",
					})
				: context.notFound()
		}

		// the signed media never counts speculative preparation as a play
		if (part !== "film" && part !== "captions") {
			return context.notFound()
		}
		// resolve the chapter files
		const chapter = await loadRecentUpdatesVideoChapter(currentUser(context), query, id)
		const files = chapter ? await loadReadyTopicVideoFiles(chapter.podcastEpisodeId) : null
		if (!files) {
			return context.notFound()
		}
		// serve available captions directly
		if (part === "captions" && files.captionsKey) {
			return context.body(attachmentStream(files.captionsKey), 200, { "Content-Type": "text/vtt; charset=utf-8" })
		}
		// select the requested media response
		return part === "film"
			? toPodcastEpisodeFileResponse(context, {
					...TOPIC_VIDEO_FILE,
					objectKey: files.filmKey,
					byteSize: files.byteSize,
				})
			: context.notFound()
	})

// Resolve the bookend keys from the playlist this reader can currently open.
async function loadRecentUpdatesVideoWithBookends(context: AppContext, query: RecentUpdatesVideoQuery) {
	const payerUserId = currentUser(context)
	const recentUpdatesVideo = await loadRecentUpdatesVideo(payerUserId, query)
	if (!recentUpdatesVideo) {
		return null
	}
	const { key, names, chapters, readerUserId } = recentUpdatesVideo
	const bookends = RECENT_UPDATES_VIDEO_RECORDING_KINDS.map((kind) => ({
		kind,
		id: `${key}-${kind}`,
		turns: toRecentUpdatesVideoTurns(query.window, names, kind),
	}))
	return { chapters, key, bookends, payerUserId, readerUserId }
}

async function readRecentUpdatesVideo(
	context: AppContext,
	query: RecentUpdatesVideoQuery,
	prepare: boolean,
): Promise<RecentUpdatesVideoResponse | null> {
	// disable caching and load the recent updates video
	context.header("Cache-Control", PRIVATE_NO_STORE_CACHE_CONTROL)
	const recentUpdatesVideo = await loadRecentUpdatesVideoWithBookends(context, query)
	if (!recentUpdatesVideo) {
		return null
	}
	// prepare the response for a window without chapters
	const { bookends, key, payerUserId, readerUserId, chapters } = recentUpdatesVideo
	const base = { chapters: [], intro: null, outro: null }
	if (!chapters.length) {
		return { ...base, status: "empty" }
	}
	// build the fallback from playable clips
	const clipsOnly = () => playableResponse(chapters, readerUserId, null, null)

	// only ready audio from both hosts' bookends is offered for playback
	const ids = bookends.map((item) => item.id)
	const rows = await db
		.select({
			id: recentUpdatesVideoRecordings.id,
			status: recentUpdatesVideoRecordings.status,
			durationSeconds: recentUpdatesVideoRecordings.durationSeconds,
		})
		.from(recentUpdatesVideoRecordings)
		.where(and(inArray(recentUpdatesVideoRecordings.id, ids), gt(recentUpdatesVideoRecordings.expiresAt, new Date())))
	const [intro, outro] = bookends.map(({ id, turns }) => {
		const row = rows.find((item) => item.id === id)
		return row?.status === "ready" && row.durationSeconds
			? {
					url: `/api/recent-updates-video/media/${id}/audio?${new URLSearchParams(query)}`,
					durationSeconds: row.durationSeconds,
					text: turns.map((t) => t.text).join(" "),
				}
			: null
	})
	if (intro && outro) {
		return playableResponse(chapters, readerUserId, intro, outro)
	}
	const workflowId = `recent-updates-video-${key}`
	try {
		// polling observes the existing job and can never initiate speech
		if (!prepare) {
			return (await isWorkflowRunning(workflowId)) ? { ...base, status: "pending" } : clipsOnly()
		}
		// return pending while the recording workflow runs
		if (rows.length && (await isWorkflowRunning(workflowId))) {
			return { ...base, status: "pending" }
		}
		// use clips alone for failed or unfinished recordings
		if (rows.some((row) => row.status === "failed" || row.status === "recording")) {
			return clipsOnly()
		}
		// A previously paid recording can finish its upload even after a budget cutoff.
		const needsSpeech = ids.some(
			(id) => !rows.some((row) => row.id === id && (row.status === "ready" || row.status === "recorded")),
		)
		if (needsSpeech && !(await canStartSpeech(context, payerUserId))) {
			return clipsOnly()
		}

		// resume only missing or cutoff bookends and coalesce concurrent presses under one workflow ID
		const expiresAt = new Date(Date.now() + TOPIC_UPDATES_WINDOW_MILLISECONDS[query.window] + DAY_MS)
		await db
			.insert(recentUpdatesVideoRecordings)
			.values(bookends.map(({ kind, id }) => ({ id, kind, userId: payerUserId, expiresAt })))
			.onConflictDoNothing()
		// requeue bookends that reached the spending cutoff
		await db
			.update(recentUpdatesVideoRecordings)
			.set({ status: "queued" })
			.where(and(inArray(recentUpdatesVideoRecordings.id, ids), eq(recentUpdatesVideoRecordings.status, "cutoff")))
		// start the recording workflow once
		await startWorkflowOnce({
			workflow: "recordRecentUpdatesVideoWorkflow",
			taskQueue: PODCAST_EPISODE_TASK_QUEUE,
			workflowId,
			args: [bookends.map(({ id }) => ({ id, query }))],
		})
		return { ...base, status: "pending" }
	} catch (error) {
		reportError(error, "api-route", { step: "prepare-recent-updates-video" })
		return clipsOnly()
	}
}

// Only chapters within the ten-minute program need a byline or a place in the player's response.
async function playableResponse(
	chapters: RecentUpdatesVideoResponse["chapters"],
	readerUserId: string | null,
	intro: RecentUpdatesVideoResponse["intro"],
	outro: RecentUpdatesVideoResponse["outro"],
): Promise<RecentUpdatesVideoResponse> {
	const chapterCount = toRecentUpdatesVideoChapterCount(
		chapters,
		(intro?.durationSeconds ?? 0) + (outro?.durationSeconds ?? 0),
	)
	const selected = chapters.slice(0, chapterCount)
	const topicOwners = await loadTopicOwners([...new Set(selected.map((chapter) => chapter.topicId))], readerUserId)
	return {
		status: intro && outro ? "ready" : "clipsOnly",
		intro,
		outro,
		chapters: selected.map((chapter) => {
			const topicOwner = topicOwners.get(chapter.topicId)
			return { ...chapter, owner: topicOwner?.owner ?? null, teamLink: topicOwner?.team ?? null }
		}),
	}
}

async function canStartSpeech(context: AppContext, payerUserId: string | null): Promise<boolean> {
	return (
		(await isRecentUpdatesVideoSpeechAllowed(payerUserId)) &&
		(await countSpeechRateLimitHit({ userId: payerUserId, clientAddress: resolveClientAddress(context.req.raw) }))
	)
}
