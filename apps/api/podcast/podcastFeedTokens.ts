// a Topic's public podcast feed and film feed, and each listener's own feeds at paths after a feed token.
// a feed token is created on first use, checked against the listener's access, and deleted with that access

import { gunzipSync, gzipSync } from "node:zlib"
import {
	type PodcastEpisodeFormat,
	type PodcastFeedUrlResponse,
	podcastEpisodeFormats,
} from "@carlnotes/contracts/podcast"
import { toPodcastFeedPath, toPodcastVideoFeedPath } from "@carlnotes/contracts/seo"
import { DAY_MS } from "@carlnotes/contracts/time"
import { type DbHandle, db } from "@carlnotes/db"
import { toPodcastFeedCacheKey } from "@carlnotes/db/podcastFeedCache"
import { deleteRedisKeys, readRedisJson, saveRedisJson } from "@carlnotes/db/redis"
import { podcastFeedTokens } from "@carlnotes/db/schema/podcast"
import { topics } from "@carlnotes/db/schema/topics"
import { appUrl } from "@carlnotes/server/appUrl"
import { and, eq, inArray } from "drizzle-orm"
import type { Context } from "hono"
import { isAllowed } from "../authorization"
import { type PodcastFeedEpisode, toPodcastFeedXml } from "../share/podcastFeed"
import { loadPublishedPodcastEpisodeRows } from "./podcastEpisodeRows"
import { loadTopicVideos } from "./podcastEpisodeShapes"
import { hasReadyTopicVideo } from "./topicVideos"

// how long a rendered feed stays in Redis
const PODCAST_FEED_CACHE_TTL_MS = 15 * 60 * 1000

// how long a feed's etag and its modified time stay in Redis, so a rebuilt feed with the same etag keeps its time
const PODCAST_FEED_VERSION_TTL_MS = 30 * DAY_MS

// the most bytes that a feed's gzipped xml may take in base64 and still be cached in Redis, enough for thousands of
// podcast episodes. a larger feed is built for each request. each listener's feed is cached under its own key, so this
// limit times the listeners bounds the feeds' memory
const MAX_CACHED_PODCAST_FEED_BYTES = 256 * 1024

// how long a token's passing check stays in Redis. a feed works this long at most after its listener loses access
const PODCAST_FEED_TOKEN_CHECK_TTL_MS = 60 * 1000

// a public Topic's feeds need no token
const PUBLIC_PODCAST_FEED = "public"

// a topic row, and the listener and the Topic that a podcast feed token opens
type TopicRow = typeof topics.$inferSelect

/** Feed clients have no session to verify private inspection access on each request. */
export function isRestrictedInspection(topic: Pick<TopicRow, "inspectionKind" | "visibility">): boolean {
	return !!topic.inspectionKind && topic.visibility !== "public"
}
type PodcastFeedTokenListener = { topicId: string; userId: string }

// a rendered feed with the etag and the modified time that a conditional request compares
export type RenderedPodcastFeed = { xml: string; etag: string; lastModifiedMs: number }

// a rendered feed as Redis stores it, with its xml compressed
type StoredPodcastFeed = Omit<RenderedPodcastFeed, "xml"> & { gzippedXml: string }

// the Topic, the listener whose own feed to build, or null for the public feed, and the feed's format, audio by default
type LoadRenderedPodcastFeedOptions = {
	topic: TopicRow
	listener: { userId: string; token: string } | null
	format?: PodcastEpisodeFormat
}

/**
 * Loads the user's podcast feed url, and the film feed's url if the Topic has a film, creating a feed token if needed,
 * or null if the user may not see the Topic.
 */
export async function loadOrCreatePodcastFeedUrls(
	userId: string | null,
	topic: TopicRow,
): Promise<PodcastFeedUrlResponse | null> {
	// the podcast feed's url, and whether the Topic has a film for a film feed
	if (isRestrictedInspection(topic)) {
		return null
	}
	const [podcastFeedToken, hasFilm] = await Promise.all([
		loadOrCreatePodcastFeedToken(userId, topic),
		hasReadyTopicVideo(topic.id),
	])
	if (podcastFeedToken === null) {
		return null
	}

	// a public Topic has one pair of feeds for everyone, and a listener has their own pair after one token
	const toFeedUrl = (format: PodcastEpisodeFormat): string =>
		podcastFeedToken === PUBLIC_PODCAST_FEED
			? `${appUrl()}${format === "video" ? toPodcastVideoFeedPath(topic.id) : toPodcastFeedPath(topic.id)}`
			: toListenerPodcastFeedUrl(podcastFeedToken, format)
	return { podcastFeedUrl: toFeedUrl("audio"), podcastVideoFeedUrl: hasFilm ? toFeedUrl("video") : null }
}

// load the user's feed token, creating it if needed, "public" for a public Topic, or null if the user may not see the
// Topic
async function loadOrCreatePodcastFeedToken(userId: string | null, topic: TopicRow): Promise<string | null> {
	// a public Topic has one feed for everyone, and a user who may not see the Topic has none
	if (topic.visibility === "public") {
		return PUBLIC_PODCAST_FEED
	}
	if (!userId || !(await isAllowed(userId, "topic:view", topic))) {
		return null
	}

	// create the user's feed token on the user's first request, from 24 random bytes
	const newPodcastFeedToken = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url")
	await db
		.insert(podcastFeedTokens)
		.values({ topicId: topic.id, userId, token: newPodcastFeedToken })
		.onConflictDoNothing({ target: [podcastFeedTokens.topicId, podcastFeedTokens.userId] })

	// read the token back, no matter which request created it
	const [podcastFeedTokenRow] = await db
		.select({ token: podcastFeedTokens.token })
		.from(podcastFeedTokens)
		.where(and(eq(podcastFeedTokens.topicId, topic.id), eq(podcastFeedTokens.userId, userId)))
	return podcastFeedTokenRow?.token ?? null
}

/**
 * Deletes a listener's token for a Topic, with the token's cached check and the listener's cached podcast feed and
 * film feed.
 */
export async function deletePodcastFeedToken(
	{ topicId, userId }: PodcastFeedTokenListener,
	handle: DbHandle = db,
): Promise<void> {
	return deletePodcastFeedTokens([topicId], userId, handle)
}

// Delete only the affected listener's tokens. Invalidate both formats even when a token is already absent.
export async function deletePodcastFeedTokens(topicIds: string[], userId: string, handle: DbHandle): Promise<void> {
	await deleteListenerTokens(topicIds, [userId], handle)
}

// A detach removes only listeners whose subscription ended.
export async function deleteTopicListenerTokens(topicId: string, userIds: string[]): Promise<void> {
	await deleteListenerTokens([topicId], userIds, db)
}

// One side always has exactly one id. Bound SQL parameters and Redis command sizes on the other.
async function deleteListenerTokens(topicIds: string[], userIds: string[], handle: DbHandle): Promise<void> {
	if (!topicIds.length || !userIds.length) {
		return
	}
	const batchSize = 500
	for (let offset = 0; offset < Math.max(topicIds.length, userIds.length); offset += batchSize) {
		// Remove both feed formats even for listeners who never requested a token.
		const batchTopics = topicIds.length === 1 ? topicIds : topicIds.slice(offset, offset + batchSize)
		const listeners = userIds.length === 1 ? userIds : userIds.slice(offset, offset + batchSize)
		const deleted = await handle
			.delete(podcastFeedTokens)
			.where(and(inArray(podcastFeedTokens.topicId, batchTopics), inArray(podcastFeedTokens.userId, listeners)))
			.returning({ token: podcastFeedTokens.token })

		// collect the deleted tokens' cached checks and each listener's cached feeds in both formats
		const keys = deleted.map((row) => toPodcastFeedTokenCheckKey(row.token))
		for (const topicId of batchTopics) {
			for (const listenerUserId of listeners) {
				keys.push(...podcastEpisodeFormats.map((format) => toPodcastFeedCacheKey({ topicId, listenerUserId, format })))
			}
		}

		// delete those keys from Redis
		await deleteRedisKeys(...keys)
	}
}

/**
 * Loads the listener and the Topic id that a feed token opens, or null if the token or the listener's access is gone.
 */
export async function loadPodcastFeedTokenListener(podcastFeedToken: string): Promise<PodcastFeedTokenListener | null> {
	// return the listener of a check that passed within the last minute
	const cachedPodcastFeedTokenListener = await readRedisJson<PodcastFeedTokenListener>(
		toPodcastFeedTokenCheckKey(podcastFeedToken),
	)
	if (cachedPodcastFeedTokenListener) {
		return cachedPodcastFeedTokenListener
	}

	// load the feed token's row with its Topic, and return null if the listener may no longer see the Topic
	const [podcastFeedTokenRow] = await db
		.select({ userId: podcastFeedTokens.userId, topic: topics })
		.from(podcastFeedTokens)
		.innerJoin(topics, eq(podcastFeedTokens.topicId, topics.id))
		.where(eq(podcastFeedTokens.token, podcastFeedToken))
	if (!podcastFeedTokenRow || !(await isAllowed(podcastFeedTokenRow.userId, "topic:view", podcastFeedTokenRow.topic))) {
		return null
	}

	// cache the passing check for a minute
	const podcastFeedTokenListener = { topicId: podcastFeedTokenRow.topic.id, userId: podcastFeedTokenRow.userId }
	await saveRedisJson({
		key: toPodcastFeedTokenCheckKey(podcastFeedToken),
		value: podcastFeedTokenListener,
		ttlMs: PODCAST_FEED_TOKEN_CHECK_TTL_MS,
	})
	return podcastFeedTokenListener
}

/**
 * Loads a Topic's rendered podcast feed or film feed from Redis, or builds the feed and caches it if its gzipped xml is
 * within the byte limit as base64 text. The film feed lists only the podcast episodes with a ready film.
 */
export async function loadRenderedPodcastFeed({
	topic,
	listener,
	format = "audio",
}: LoadRenderedPodcastFeedOptions): Promise<RenderedPodcastFeed> {
	// restricted inspections have no feed. Tech Stack must reflect the current published evidence on every read
	if (isRestrictedInspection(topic)) {
		throw new Error("Inspection feed unavailable")
	}
	const shouldBypassFeedCache = topic.inspectionKind === "upgrades"

	const podcastFeedCacheKey = toPodcastFeedCacheKey({
		topicId: topic.id,
		listenerUserId: listener?.userId ?? null,
		format,
	})
	const storedPodcastFeed = shouldBypassFeedCache ? null : await readRedisJson<StoredPodcastFeed>(podcastFeedCacheKey)
	if (storedPodcastFeed) {
		const { gzippedXml, etag, lastModifiedMs } = storedPodcastFeed
		return { xml: gunzipSync(Buffer.from(gzippedXml, "base64")).toString(), etag, lastModifiedMs }
	}

	// the podcast episodes that the listener may listen to, newest first.
	// a podcast episode missing a field that a feed item needs is left out
	const publishedPodcastEpisodeRows = await loadPublishedPodcastEpisodeRows(topic, listener?.userId ?? null)
	const podcastFeedEpisodes = publishedPodcastEpisodeRows.flatMap((podcastEpisodeRow): PodcastFeedEpisode[] => {
		const { id, title, description, season, episodeNumber, durationSeconds, audioByteSize, publishedAt, imageHash } =
			podcastEpisodeRow
		if (!title || season === null || episodeNumber === null || !publishedAt) {
			return []
		}
		// a description or a duration that was never saved is empty or zero
		const descriptionAndDuration = { description: description ?? "", durationSeconds: durationSeconds ?? 0 }
		return [
			{
				...{ id, title, season, episodeNumber, publishedAt, imageHash },
				audioByteSize: audioByteSize ?? 0,
				...descriptionAndDuration,
			},
		]
	})

	// the film feed keeps the podcast episodes with a ready film
	const formatPodcastFeedEpisodes =
		format === "video" ? await toFilmPodcastFeedEpisodes(podcastFeedEpisodes) : podcastFeedEpisodes

	// build the feed, and return it as built if it bypasses the cache
	const builtPodcastFeed = toRenderedPodcastFeed({ topic, listener, format }, formatPodcastFeedEpisodes)
	if (shouldBypassFeedCache) {
		return builtPodcastFeed
	}

	// keep the modified time stored under the feed's version key if its etag is unchanged
	const podcastFeedVersionKey = `${podcastFeedCacheKey}:version`
	const previousPodcastFeedVersion = await readRedisJson<Omit<RenderedPodcastFeed, "xml">>(podcastFeedVersionKey)
	const lastModifiedMs =
		previousPodcastFeedVersion?.etag === builtPodcastFeed.etag
			? previousPodcastFeedVersion.lastModifiedMs
			: builtPodcastFeed.lastModifiedMs
	const renderedPodcastFeed = { ...builtPodcastFeed, lastModifiedMs }

	// save the etag with its modified time
	const podcastFeedVersion = { etag: renderedPodcastFeed.etag, lastModifiedMs }
	await saveRedisJson({ key: podcastFeedVersionKey, value: podcastFeedVersion, ttlMs: PODCAST_FEED_VERSION_TTL_MS })

	// cache a feed whose gzipped xml fits the limit in base64
	const gzippedXml = gzipSync(renderedPodcastFeed.xml).toString("base64")
	if (gzippedXml.length <= MAX_CACHED_PODCAST_FEED_BYTES) {
		const cachedPodcastFeed: StoredPodcastFeed = { ...podcastFeedVersion, gzippedXml }
		await saveRedisJson({ key: podcastFeedCacheKey, value: cachedPodcastFeed, ttlMs: PODCAST_FEED_CACHE_TTL_MS })
	}
	return renderedPodcastFeed
}

// a feed request's context, the rendered feed, and the headers that the route adds to the response
type ToPodcastFeedResponseOptions = {
	context: Context
	renderedPodcastFeed: RenderedPodcastFeed
	routeHeaders: Record<string, string>
}

/**
 * Returns the podcast feed, or a 304 if the request's validators show that the request's copy is current.
 */
export function toPodcastFeedResponse({
	context,
	renderedPodcastFeed,
	routeHeaders,
}: ToPodcastFeedResponseOptions): Response {
	// an etag decides alone if the request sent an etag, and the modified time decides otherwise
	const requestEtag = context.req.header("If-None-Match")
	const modifiedSinceMs = Date.parse(context.req.header("If-Modified-Since") ?? "")
	const isRequestCopyCurrent = requestEtag
		? requestEtag === renderedPodcastFeed.etag
		: !Number.isNaN(modifiedSinceMs) && renderedPodcastFeed.lastModifiedMs <= modifiedSinceMs

	// respond 304 if the request's copy is current, or 200 with the feed. both include the validators
	const validatorHeaders = {
		ETag: renderedPodcastFeed.etag,
		"Last-Modified": new Date(renderedPodcastFeed.lastModifiedMs).toUTCString(),
	}
	if (isRequestCopyCurrent) {
		return context.body(null, 304, { ...validatorHeaders, ...routeHeaders })
	}
	const contentTypeHeader = { "Content-Type": "application/rss+xml; charset=utf-8" }
	return context.body(renderedPodcastFeed.xml, 200, { ...contentTypeHeader, ...validatorHeaders, ...routeHeaders })
}

// keep the podcast episodes with a ready film, each with its film's size
async function toFilmPodcastFeedEpisodes(podcastFeedEpisodes: PodcastFeedEpisode[]): Promise<PodcastFeedEpisode[]> {
	// the ready films' sizes, then each podcast episode that has one
	const { readyTopicVideos } = await loadTopicVideos(
		podcastFeedEpisodes.map((podcastFeedEpisode) => podcastFeedEpisode.id),
	)
	return podcastFeedEpisodes.flatMap((podcastFeedEpisode) => {
		const readyTopicVideo = readyTopicVideos.get(podcastFeedEpisode.id)
		return readyTopicVideo ? [{ ...podcastFeedEpisode, videoByteSize: readyTopicVideo.byteSize }] : []
	})
}

// a feed's xml with the etag and the modified time that a conditional request compares
function toRenderedPodcastFeed(
	{ topic, listener, format }: LoadRenderedPodcastFeedOptions,
	podcastFeedEpisodes: PodcastFeedEpisode[],
): RenderedPodcastFeed {
	// a listener's own feed links its files at paths after the token and is blocked from podcast directories
	const publicFeedPath = format === "video" ? toPodcastVideoFeedPath(topic.id) : toPodcastFeedPath(topic.id)
	const podcastFeedXml = toPodcastFeedXml({
		appUrl: appUrl(),
		topic,
		feedUrl: listener ? toListenerPodcastFeedUrl(listener.token, format) : `${appUrl()}${publicFeedPath}`,
		podcastEpisodeFilesBaseUrl: `${appUrl()}/api${listener ? `/podcast-feeds/${listener.token}` : ""}/episodes`,
		isBlockedFromPodcastDirectories: listener !== null,
		podcastEpisodes: podcastFeedEpisodes,
		format,
	})

	// the feed's etag, and this build's time rounded down to the second like an http date
	return {
		xml: podcastFeedXml,
		etag: `"${Bun.hash(podcastFeedXml).toString(36)}"`,
		lastModifiedMs: Math.floor(Date.now() / 1000) * 1000,
	}
}

// the url of a listener's own podcast feed or film feed, which share the one feed token
function toListenerPodcastFeedUrl(podcastFeedToken: string, format: PodcastEpisodeFormat = "audio"): string {
	const feedFolder = format === "video" ? "podcast-video-feeds" : "podcast-feeds"
	return `${appUrl()}/${feedFolder}/${podcastFeedToken}.xml`
}

// the key that a token's check is cached under
function toPodcastFeedTokenCheckKey(podcastFeedToken: string): string {
	return `podcast-feed-token:${podcastFeedToken}`
}
