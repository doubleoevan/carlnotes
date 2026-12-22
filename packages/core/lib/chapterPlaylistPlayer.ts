// The film clocks remain absolute while the recent updates video seek control is relative to its current range.
import {
	type RecentUpdatesVideoBookend,
	type RecentUpdatesVideoChapter,
	type RecentUpdatesVideoQuery,
	type RecentUpdatesVideoResponse,
	toRecentUpdatesVideoChapterCount,
} from "@carlnotes/contracts/recentUpdatesVideo"
import type { PlaybackSegment } from "../components/PodcastEpisodeSeekBar"

export type ChapterPlaylistItem = {
	id: string
	url: string
	captionsUrl: string | null
	text: string
	// identify the segment and playback range
	kind: "intro" | "outro" | "chapter"
	startSeconds: number
	endSeconds: number
	chapter: RecentUpdatesVideoChapter | null
}

/** Closes the recent updates video after the selected whole chapters and the sign-off. */
export function toChapterPlaylist(query: RecentUpdatesVideoQuery, recentUpdatesVideo: RecentUpdatesVideoResponse) {
	const items: ChapterPlaylistItem[] = []
	const addBookend = (kind: "intro" | "outro", bookend: RecentUpdatesVideoBookend | null) => {
		if (bookend) {
			items.push({
				id: kind,
				kind,
				url: bookend.url,
				captionsUrl: null,
				startSeconds: 0,
				endSeconds: bookend.durationSeconds,
				text: bookend.text,
				chapter: null,
			})
		}
	}
	const queryString = new URLSearchParams(query).toString()
	const chapters = recentUpdatesVideo.chapters.map((chapter): ChapterPlaylistItem => {
		const path = `/api/recent-updates-video/media/${encodeURIComponent(chapter.chapterId)}`
		return {
			id: chapter.chapterId,
			kind: "chapter",
			chapter,
			url: `${path}/film?${queryString}`,
			captionsUrl: `${path}/captions?${queryString}`,
			text: chapter.title,
			startSeconds: chapter.startSeconds,
			endSeconds: chapter.endSeconds,
		}
	})

	// Include both bookends in the ten-minute chapter budget.
	const chapterCount = toRecentUpdatesVideoChapterCount(
		recentUpdatesVideo.chapters,
		(recentUpdatesVideo.intro?.durationSeconds ?? 0) + (recentUpdatesVideo.outro?.durationSeconds ?? 0),
	)
	addBookend("intro", recentUpdatesVideo.intro)
	items.push(...chapters.slice(0, chapterCount))
	addBookend("outro", recentUpdatesVideo.outro)
	return items
}

/** Maps a range-relative seek to the source clock and clamps it at both ends. */
export function toChapterSourceTime(item: ChapterPlaylistItem, seconds: number) {
	return Math.max(item.startSeconds, Math.min(item.endSeconds, item.startSeconds + seconds))
}

/** Places source chapters on the recent updates video clock, retaining the original position for their previews. */
export function toChapterPlaylistSegments(items: ChapterPlaylistItem[]): PlaybackSegment[] {
	let start = 0
	return items.map(({ chapter, startSeconds, endSeconds }) => {
		const segmentStart = start
		start += endSeconds - startSeconds
		return {
			startSeconds: segmentStart,
			endSeconds: start,
			source: chapter?.sourceUrl
				? {
						podcastEpisodeId: chapter.podcastEpisodeId,
						episodeNumber: chapter.episodeNumber ?? null,
						pagePath: chapter.pagePath ?? null,
						hasVideo: true,
						chapter: { ...chapter, sourceUrl: chapter.sourceUrl, faviconPath: null },
					}
				: null,
		}
	})
}
