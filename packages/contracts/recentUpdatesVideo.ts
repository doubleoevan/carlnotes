// the playlist of a recent updates video, in playback order
import { z } from "zod"

import { podcastEpisodeAudio, topicVideoFile } from "./podcast"
import { profileIdentity } from "./profiles"
import { teamIdentity } from "./teamIdentity"

// one playable narration of a visible Finding on the source film's clock
const recentUpdatesVideoChapter = z.object({
	topicId: z.string(),
	topicName: z.string(),
	episodeTitle: z.string().nullable().optional(),
	owner: profileIdentity.nullable().optional(),
	teamLink: teamIdentity.nullable().optional(),
	findingId: z.string(),
	podcastEpisodeId: z.string(),
	chapterId: z.string(),
	sourceUrl: z.string().optional(),
	episodeNumber: z.number().nullable().optional(),
	pagePath: z.string().nullable().optional(),
	title: z.string(),
	position: z.number().int(),
	publishedAt: z.string(),
	filmRevision: z.string(),
	startSeconds: z.number(),
	endSeconds: z.number(),
})
export type RecentUpdatesVideoChapter = z.infer<typeof recentUpdatesVideoChapter>

/** Selects the newest eligible narration of each Finding and orders Topic groups by their newest selected Podcast Episode. */
export function toRecentUpdatesVideoChapters(chapters: RecentUpdatesVideoChapter[]): RecentUpdatesVideoChapter[] {
	// ISO publication times sort on the UTC clock and stable IDs settle simultaneous publication
	const newestFirst = chapters
		.filter((chapter) => chapter.endSeconds > chapter.startSeconds)
		.sort(
			(a, b) =>
				b.publishedAt.localeCompare(a.publishedAt) ||
				a.podcastEpisodeId.localeCompare(b.podcastEpisodeId) ||
				a.position - b.position ||
				a.findingId.localeCompare(b.findingId),
		)
	const seen = new Set<string>()
	const byTopic = new Map<string, RecentUpdatesVideoChapter[]>()
	for (const chapter of newestFirst) {
		if (seen.has(chapter.findingId)) {
			continue
		}
		// add each distinct Finding to its Topic in narration order
		seen.add(chapter.findingId)
		const group = byTopic.get(chapter.topicId) ?? []
		group.push(chapter)
		byTopic.set(chapter.topicId, group)
	}
	// sort topic groups by publication time
	return Array.from(byTopic.values())
		.sort(
			(a, b) =>
				(b[0]?.publishedAt ?? "").localeCompare(a[0]?.publishedAt ?? "") ||
				(a[0]?.topicId ?? "").localeCompare(b[0]?.topicId ?? ""),
		)
		.flat()
}

/** Names up to three Topics by distinct playable Findings, retaining recent updates video order for ties. */
export function toRecentUpdatesVideoTopicNames(chapters: RecentUpdatesVideoChapter[]): string[] {
	// count chapters for each topic
	const counts = new Map<string, { name: string; count: number }>()
	for (const chapter of chapters) {
		const previous = counts.get(chapter.topicId)?.count ?? 0
		counts.set(chapter.topicId, { name: chapter.topicName, count: previous + 1 })
	}
	// name up to three topics with the most chapters
	return Array.from(counts.values())
		.sort((a, b) => b.count - a.count)
		.slice(0, 3)
		.map(({ name }) => name)
}

/** Counts chapters that fit with both bookends in ten minutes, always including the first available chapter. */
export function toRecentUpdatesVideoChapterCount(
	chapters: RecentUpdatesVideoChapter[],
	bookendSeconds: number,
): number {
	// include the bookends in the running duration
	let seconds = bookendSeconds
	for (const [index, chapter] of chapters.entries()) {
		seconds += chapter.endSeconds - chapter.startSeconds
		// keep the first chapter even when it exceeds ten minutes
		if (index > 0 && seconds > 600) {
			return index
		}
	}
	return chapters.length
}

// the selected updates read and its server-issued window anchor
export const recentUpdatesVideoQuery = z.object({
	place: z.enum(["home", "profile", "team"]),
	targetId: z.string().min(1).max(128),
	window: z.enum(["week", "day", "hour"]),
	audience: z.enum(["user", "visitor"]),
	anchor: z.string().max(128),
})
export type RecentUpdatesVideoQuery = z.infer<typeof recentUpdatesVideoQuery>

// the signed HTTPS source the player receives for a film chapter or a spoken bookend
export const recentUpdatesVideoMediaResponse = topicVideoFile
	.pick({ videoUrl: true })
	.or(podcastEpisodeAudio.pick({ audioUrl: true }))

// the private media read checks the recording key against the current list before serving it
const recentUpdatesVideoBookend = z.object({ url: z.string(), durationSeconds: z.number(), text: z.string() })
export type RecentUpdatesVideoBookend = z.infer<typeof recentUpdatesVideoBookend>

export const recentUpdatesVideoResponse = z.object({
	status: z.enum(["pending", "ready", "clipsOnly", "empty"]),
	chapters: z.array(recentUpdatesVideoChapter),
	intro: recentUpdatesVideoBookend.nullable(),
	outro: recentUpdatesVideoBookend.nullable(),
})
export type RecentUpdatesVideoResponse = z.infer<typeof recentUpdatesVideoResponse>
