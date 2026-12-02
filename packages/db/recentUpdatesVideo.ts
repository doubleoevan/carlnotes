import {
	type RecentUpdatesVideoQuery,
	toRecentUpdatesVideoChapters,
	toRecentUpdatesVideoTopicNames,
} from "@carlnotes/contracts/recentUpdatesVideo"
import { toPodcastEpisodePath } from "@carlnotes/contracts/seo"
import { NEWS_WINDOW_MILLISECONDS } from "@carlnotes/contracts/topicUpdates"
import { loadRecentUpdatesVideoChapters } from "./recentUpdatesVideoChapters"
import { readRecentUpdatesVideoAnchor } from "./recentUpdatesVideoWindow"
import { loadTopicUpdatesScope } from "./topicUpdatesScope"

// resolve current access before ranking the whole window or the narrations of one Finding
async function loadAuthorizedChapters(payer: string | null, query: RecentUpdatesVideoQuery, chapterId?: string) {
	const reader = query.place === "profile" && query.audience === "visitor" ? null : payer
	if (query.place === "home" && (!payer || payer !== query.targetId)) {
		return null
	}
	const target =
		query.place === "team"
			? { teamId: query.targetId }
			: { profileUserId: query.targetId, ...(query.place === "home" ? { place: "home" as const } : {}) }
	const until = readRecentUpdatesVideoAnchor(query.anchor, { target, userId: reader, window: query.window })
	if (!until) {
		return null
	}
	const scope = await loadTopicUpdatesScope(target, reader)
	if (!scope) {
		return null
	}
	const rows = await loadRecentUpdatesVideoChapters(
		{
			userId: reader,
			topicIds: Object.values(scope.topicIds).flat(),
			since: new Date(until - NEWS_WINDOW_MILLISECONDS[query.window]),
			until: new Date(until),
		},
		chapterId,
	)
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
	return { reader, chapters }
}

/** Checks current chapter access and selects the newest eligible narration of its Finding. */
export async function loadRecentUpdatesVideoChapter(
	payer: string | null,
	query: RecentUpdatesVideoQuery,
	chapterId: string,
) {
	const window = await loadAuthorizedChapters(payer, query, chapterId)
	return window?.chapters.find((chapter) => chapter.chapterId === chapterId) ?? null
}

/** Selects the whole playlist for a Play press or a bookend that names its Topics. */
export async function loadRecentUpdatesVideo(payer: string | null, query: RecentUpdatesVideoQuery) {
	const window = await loadAuthorizedChapters(payer, query)
	if (!window) {
		return null
	}
	// the key excludes transient URLs, votes, dates of requests and other readers' private recordings
	const { reader, chapters } = window
	const names = toRecentUpdatesVideoTopicNames(chapters)
	const identity = [
		1,
		payer,
		query.place,
		query.targetId,
		query.window,
		reader === null ? "visitor" : "user",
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
	return { chapters, key, names, reader }
}
