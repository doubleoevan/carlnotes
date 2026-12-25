// the edge purge by cache tag, which the api and the worker both send after a public write

import { toChunks } from "@carlnotes/contracts/arrays"
import type { DashboardSubject } from "@carlnotes/contracts/dashboards"
import { reportError } from "./monitoring"

// the tags to purge, with the zone id and api token the purge request uses, and whether a rate-limited purge returns at
// once with its wait for the caller to retry in the background, instead of waiting and retrying before it returns
export type PurgeEdgeCacheTagsOptions = {
	tags: string[]
	zoneId: string | undefined
	apiToken: string | undefined
	isRetryDeferred?: boolean
}

// what one purge did. a rate-limited purge whose retry is deferred fails with the wait before its retry beside it
export type EdgePurgeResult =
	| { status: "purged" }
	| { status: "skipped" }
	| { status: "failed"; reason: string; deferredRetryWaitMs?: number }

// how many tags Cloudflare takes in one purge request
const PURGE_TAG_LIMIT = 30

// how long one purge request may take before it counts as failed
const PURGE_TIMEOUT_MS = 10_000

// the message every failed purge is reported under, with its tags and its reason beside it
export const EDGE_PURGE_FAILED_MESSAGE = "the edge purge failed"

/**
 * Returns the tag a topic's image files are cached under at the edge.
 */
export function toTopicImageCacheTag(topicId: string): string {
	return `topic-image:${topicId}`
}

/**
 * Returns the tag a Topic Post's page is cached under at the edge.
 */
export function toTopicPostCacheTag(topicPostId: string): string {
	return `topic-post:${topicPostId}`
}

/**
 * Returns the tag a topic's page, its podcast episode pages, its Topic Post pages, and their page reads are cached
 * under at the edge.
 */
export function toTopicPageCacheTag(topicId: string): string {
	return `topic:${topicId}`
}

/**
 * Returns the tag a team's page and its page read are cached under at the edge.
 */
export function toTeamPageCacheTag(teamId: string): string {
	return `team:${teamId}`
}

/**
 * Returns the tag a person's profile page and its payloads are cached under at the edge.
 */
export function toProfilePageCacheTag(profileUserId: string): string {
	return `profile:${profileUserId}`
}

/**
 * Returns the tag a user's avatar responses are cached under at the edge.
 */
export function toUserAvatarCacheTag(userId: string): string {
	return `user-avatar:${userId}`
}

/**
 * Returns the tag a team's avatar responses are cached under at the edge.
 */
export function toTeamAvatarCacheTag(teamId: string): string {
	return `team-avatar:${teamId}`
}

// the tag the home page and its payload are cached under at the edge
export const HOME_PAGE_CACHE_TAG = "home"

/**
 * Returns the tag a Dashboard's public snapshots are cached under at the edge.
 */
export function toPlatformDashboardCacheTag(
	window: import("@carlnotes/contracts/platformDashboard").PlatformDashboardWindow,
): string {
	return `dashboard:platformDashboard:${window}`
}

export function toDashboardCacheTag({ dashboardKind, subjectId }: DashboardSubject): string {
	return `dashboard:${dashboardKind}:${subjectId}`
}

// the longest a purge waits on Cloudflare's Retry-After before its one retry, and the wait if the 429 names none
const MAX_PURGE_RETRY_WAIT_MS = 60_000
const DEFAULT_PURGE_RETRY_WAIT_MS = 1000

/**
 * Purges every response cached under the tags from the edge and returns whether it was purged, skipped, or failed. A
 * purge that Cloudflare rate limits waits as long as its Retry-After names, at most a minute, and is sent once more.
 * With isRetryDeferred, it returns the 429 at once instead, with that wait as deferredRetryWaitMs.
 */
export async function purgeEdgeCacheTags(
	{ tags, zoneId, apiToken, isRetryDeferred = false }: PurgeEdgeCacheTagsOptions,
	sendPurgeRequest: (url: string, requestInit: RequestInit) => Promise<Response> = fetch,
): Promise<EdgePurgeResult> {
	// skip the purge without both settings
	if (!zoneId || !apiToken) {
		return { status: "skipped" }
	}

	// send one purge by tag, and return a failure instead of throwing an error
	try {
		// the purge request, sent again once after a 429's wait
		const sendPurge = (): Promise<Response> =>
			sendPurgeRequest(`https://api.cloudflare.com/client/v4/zones/${zoneId}/purge_cache`, {
				method: "POST",
				headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
				body: JSON.stringify({ tags }),
				signal: AbortSignal.timeout(PURGE_TIMEOUT_MS),
			})

		// a purge that is not rate limited returns what Cloudflare did with it
		const response = await sendPurge()
		if (response.status !== 429) {
			return await toEdgePurgeResult(response)
		}

		// a deferred retry returns the 429 now with its reason and its wait, the status alone if its body cannot be read
		const retryWaitMs = toPurgeRetryWaitMs(response.headers.get("Retry-After"))
		if (isRetryDeferred) {
			const rateLimitedPurgeReason = await toRejectedPurgeReason(response).catch(() => String(response.status))
			return { status: "failed", reason: rateLimitedPurgeReason, deferredRetryWaitMs: retryWaitMs }
		}

		// any other retry waits here and sends the purge once more
		await Bun.sleep(retryWaitMs)
		return await toEdgePurgeResult(await sendPurge())
	} catch (error) {
		return { status: "failed", reason: error instanceof Error ? error.message : String(error) }
	}
}

// a purged result for an accepted purge, and a failure for a rejected one
async function toEdgePurgeResult(response: Response): Promise<EdgePurgeResult> {
	if (!response.ok) {
		return { status: "failed", reason: await toRejectedPurgeReason(response) }
	}
	return { status: "purged" }
}

// a rejected purge's reason is Cloudflare's status and message
async function toRejectedPurgeReason(response: Response): Promise<string> {
	return `${response.status} ${(await response.text()).slice(0, 500)}`
}

// how long to wait before the retry: the seconds or the date a Retry-After names, at most a minute
function toPurgeRetryWaitMs(retryAfter: string | null): number {
	// the seconds a Retry-After names, else the time until the date it names
	const retryAfterSeconds = Number(retryAfter ?? Number.NaN)
	const retryAfterMs = Number.isFinite(retryAfterSeconds)
		? retryAfterSeconds * 1000
		: Date.parse(retryAfter ?? "") - Date.now()

	// a 429 with no wait it names waits a second, and no wait is longer than a minute
	if (Number.isNaN(retryAfterMs)) {
		return DEFAULT_PURGE_RETRY_WAIT_MS
	}
	return Math.min(Math.max(retryAfterMs, 0), MAX_PURGE_RETRY_WAIT_MS)
}

/**
 * Purges the tags from the edge after a write or a deletion, a request per 30 tags, reporting a failed purge and
 * logging a skipped one. A rate-limited purge waits out its Retry-After before this returns.
 */
export function purgeEdgeCacheTagsAndWait(...cacheTags: string[]): Promise<void> {
	return purgeAndReport({ cacheTags, isRetryDeferred: false })
}

/**
 * Purges the tags from the edge like purgeEdgeCacheTagsAndWait, without waiting on a rate limit: a rate-limited
 * purge returns at once and sends its retry after the Retry-After in the background. A tag whose retry is still waiting
 * joins that retry instead of scheduling another.
 */
export function purgeEdgeCacheTagsWithDeferredRetry(...cacheTags: string[]): Promise<void> {
	return purgeAndReport({ cacheTags, isRetryDeferred: true })
}

/**
 * Returns once every background retry of a rate-limited purge has been sent and reported.
 */
export async function waitForPendingPurgeRetries(): Promise<void> {
	await Promise.all(pendingPurgeRetries)
}

// the background retries of rate-limited purges that have not settled
const pendingPurgeRetries = new Set<Promise<void>>()

// the tags whose background retry is still waiting out its Retry-After, each with the time that retry is sent. a later
// rate-limited purge of one joins it, unless it must wait longer
const waitingRetryDeadlines = new Map<string, number>()

// Retry-After names whole seconds, so a waiting retry sent within a second of a later one's time covers it
const RETRY_DEADLINE_SLACK_MS = 1_000

// the tags of one purge, and whether a rate-limited purge's retry runs in the background
type PurgeAndReportOptions = { cacheTags: string[]; isRetryDeferred: boolean }

// purge the tags, as many at a time as one request takes. no tags have nothing to purge
async function purgeAndReport({ cacheTags, isRetryDeferred }: PurgeAndReportOptions): Promise<void> {
	for (const cacheTagChunk of toChunks(cacheTags, PURGE_TAG_LIMIT)) {
		await purgeTagChunkAndReport({ cacheTags: cacheTagChunk, isRetryDeferred })
	}
}

// purge one request's tags with the settings read from the environment, then report a failure and log a skip
async function purgeTagChunkAndReport({ cacheTags, isRetryDeferred }: PurgeAndReportOptions): Promise<void> {
	const edgePurgeSettings = { zoneId: Bun.env.CLOUDFLARE_ZONE_ID, apiToken: Bun.env.CLOUDFLARE_API_TOKEN }
	const edgePurgeResult = await purgeEdgeCacheTags({ ...edgePurgeSettings, tags: cacheTags, isRetryDeferred })

	// a deferred retry is reported once it settles, and the 429 before it is not reported
	if (edgePurgeResult.status === "failed" && edgePurgeResult.deferredRetryWaitMs !== undefined) {
		deferPurgeRetry({ cacheTags, edgePurgeSettings, retryWaitMs: edgePurgeResult.deferredRetryWaitMs })
		return
	}

	// any other result is reported now
	reportEdgePurgeResult(cacheTags, edgePurgeResult)
}

// the tags of a rate-limited purge, the settings it was sent with, and the wait its Retry-After names
type DeferPurgeRetryOptions = {
	cacheTags: string[]
	edgePurgeSettings: Pick<PurgeEdgeCacheTagsOptions, "zoneId" | "apiToken">
	retryWaitMs: number
}

// schedule one background retry for the tags that no waiting retry will purge, and keep it in pendingPurgeRetries
// until it settles
function deferPurgeRetry({ cacheTags, edgePurgeSettings, retryWaitMs }: DeferPurgeRetryOptions): void {
	// a tag whose waiting retry is sent about when this one's wait ends, or later, joins that retry
	const retryDeadline = Date.now() + retryWaitMs
	const retryCacheTags = cacheTags.filter(
		(cacheTag) =>
			(waitingRetryDeadlines.get(cacheTag) ?? Number.NEGATIVE_INFINITY) + RETRY_DEADLINE_SLACK_MS < retryDeadline,
	)
	if (retryCacheTags.length === 0) {
		return
	}

	// the rest wait for this retry
	for (const retryCacheTag of retryCacheTags) {
		waitingRetryDeadlines.set(retryCacheTag, retryDeadline)
	}

	// after the wait, a later purge of these tags schedules its own retry, and a tag a later retry took over keeps that
	// retry's time. the retry is sent once, so a second 429 fails
	const sendPurgeRetry = async (): Promise<EdgePurgeResult> => {
		await Bun.sleep(retryWaitMs)

		// let go of the tags this retry still holds, then send it
		for (const retryCacheTag of retryCacheTags) {
			if (waitingRetryDeadlines.get(retryCacheTag) === retryDeadline) {
				waitingRetryDeadlines.delete(retryCacheTag)
			}
		}
		return purgeEdgeCacheTags({ ...edgePurgeSettings, tags: retryCacheTags, isRetryDeferred: true })
	}

	// report the retry's result once it settles
	const pendingPurgeRetry: Promise<void> = sendPurgeRetry()
		.then((retryResult) => reportEdgePurgeResult(retryCacheTags, retryResult))
		.finally(() => pendingPurgeRetries.delete(pendingPurgeRetry))
	pendingPurgeRetries.add(pendingPurgeRetry)
}

// report a failure under one fixed message with the tags and the reason beside it, so repeated failures count as one
// report under the report limit, and log a skip
function reportEdgePurgeResult(cacheTags: string[], edgePurgeResult: EdgePurgeResult): void {
	const cacheTagList = cacheTags.join(", ")
	if (edgePurgeResult.status === "failed") {
		reportError(new Error(EDGE_PURGE_FAILED_MESSAGE), "api-route", {
			tags: cacheTagList,
			reason: edgePurgeResult.reason,
		})
	} else if (edgePurgeResult.status === "skipped") {
		console.warn(
			`skipped the edge purge of ${cacheTagList}: CLOUDFLARE_ZONE_ID and CLOUDFLARE_API_TOKEN are not both set`,
		)
	}
}
