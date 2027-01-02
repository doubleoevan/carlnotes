import {
	type RecentUpdatesVideoQuery,
	toRecentUpdatesVideoChapters,
	toRecentUpdatesVideoTopicNames,
} from "@carlnotes/contracts/recentUpdatesVideo"
import { toPodcastEpisodePath } from "@carlnotes/contracts/seo"
import { TOPIC_UPDATES_WINDOW_MILLISECONDS } from "@carlnotes/contracts/topicUpdates"
import {
	loadRecentUpdatesVideoChapters,
	loadRecentVideoTopicNames,
	RECENT_VIDEO_CHAPTER_LIMIT,
} from "./recentUpdatesVideoChapters"
import { readRecentUpdatesVideoAnchor } from "./recentUpdatesVideoWindow"
import { loadTopicUpdatesScope } from "./topicUpdatesScope"

// resolve current access before ranking the whole window or the narrations of one Finding
async function loadAuthorizedChapters(payerUserId: string | null, query: RecentUpdatesVideoQuery, chapterId?: string) {
	const readerUserId = query.place === "profile" && query.audience === "visitor" ? null : payerUserId
	if (query.place === "home" && (!payerUserId || payerUserId !== query.targetId)) {
		return null
	}
	// select the team, profile or home news feed
	const target =
		query.place === "team"
			? { teamId: query.targetId }
			: { profileUserId: query.targetId, ...(query.place === "home" ? { place: "home" as const } : {}) }
	// validate the time boundary
	const until = readRecentUpdatesVideoAnchor(query.anchor, { target, userId: readerUserId, window: query.window })
	if (!until) {
		return null
	}
	// resolve the reader’s scope
	const scope = await loadTopicUpdatesScope(target, readerUserId)
	if (!scope) {
		return null
	}
	// load chapters in that scope
	const publicationWindow = {
		userId: readerUserId,
		topicIds: scope.topicIds,
		since: new Date(until - TOPIC_UPDATES_WINDOW_MILLISECONDS[query.window]),
		until: new Date(until),
	}
	const rows = await loadRecentUpdatesVideoChapters(publicationWindow, chapterId)
	const chapters = toRecentUpdatesVideoChapters(
		rows.flatMap(({ publishedAt, filmRevision, season, ...row }) =>
			publishedAt
				? [
						{
							...row,
							pagePath:
								season != null && row.episodeNumber != null
									? toPodcastEpisodePath(
											{ id: row.topicId, name: row.topicName },
											{ season, episodeNumber: row.episodeNumber },
										)
									: null,
							publishedAt: publishedAt.toISOString(),
							filmRevision: filmRevision.toISOString(),
						},
					]
				: [],
		),
	)
	return { readerUserId, chapters, publicationWindow }
}

/** Checks current chapter access and selects the newest eligible narration of its Finding. */
export async function loadRecentUpdatesVideoChapter(
	payerUserId: string | null,
	query: RecentUpdatesVideoQuery,
	chapterId: string,
) {
	const window = await loadAuthorizedChapters(payerUserId, query, chapterId)
	return window?.chapters.find((chapter) => chapter.chapterId === chapterId) ?? null
}

/** Selects the bounded playlist for a Play press or a bookend that names its Topics. */
export async function loadRecentUpdatesVideo(payerUserId: string | null, query: RecentUpdatesVideoQuery) {
	const window = await loadAuthorizedChapters(payerUserId, query)
	if (!window) {
		return null
	}
	// the key excludes transient URLs, votes, dates of requests and other readers' private recordings
	const { readerUserId, chapters } = window
	const names =
		chapters.length === RECENT_VIDEO_CHAPTER_LIMIT
			? await loadRecentVideoTopicNames(window.publicationWindow)
			: toRecentUpdatesVideoTopicNames(chapters)
	const identity = [
		1,
		payerUserId,
		query.place,
		query.targetId,
		query.window,
		readerUserId === null ? "visitor" : "user",
		names,
		chapters.map((c) => [
			c.topicId,
			c.podcastEpisodeId,
			c.chapterId,
			c.findingId,
			c.startSeconds,
			c.endSeconds,
			c.filmRevision,
		]),
	]
	const key = new Bun.CryptoHasher("sha256").update(JSON.stringify(identity)).digest("hex")
	return { chapters, key, names, readerUserId }
}
