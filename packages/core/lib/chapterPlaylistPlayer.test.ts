import { expect, test } from "bun:test"
import {
	type RecentUpdatesVideoChapter,
	toRecentUpdatesVideoChapterCount,
	toRecentUpdatesVideoChapters,
	toRecentUpdatesVideoTopicNames,
} from "@carlnotes/contracts/recentUpdatesVideo"
import { toChapterPlaylist, toChapterSourceTime } from "./chapterPlaylistPlayer"

const chapter: RecentUpdatesVideoChapter = {
	chapterId: "one",
	findingId: "finding",
	topicId: "coffee",
	topicName: "Coffee",
	podcastEpisodeId: "episode",
	title: "Grinding",
	position: 0,
	publishedAt: "2026-11-30T12:00:00Z",
	filmRevision: "1",
	startSeconds: 60,
	endSeconds: 150,
}
const query = { place: "team", window: "hour", audience: "visitor", anchor: "anchor", targetId: "team" } as const
const bookend = { url: "/recording", text: "Hello", durationSeconds: 5 }

test("the newest playable narration wins and Topic IDs and chapter positions settle ties", () => {
	// prepare overlapping chapter candidates
	const duplicate = { ...chapter, chapterId: "older", publishedAt: "2026-11-29T12:00:00Z" }
	const trimmed = { ...chapter, chapterId: "newer", publishedAt: "2026-12-01T12:00:00Z", endSeconds: 30 }
	const second = { ...chapter, chapterId: "second", position: 1, findingId: "two" }
	const other = { ...chapter, chapterId: "tea", topicId: "chai", topicName: "Tea", findingId: "three" }
	// check playlist order and topic names
	const ordered = toRecentUpdatesVideoChapters([second, trimmed, duplicate, other, chapter])
	expect(ordered.map((item) => item.chapterId)).toEqual(["tea", "one", "second"])
	expect(toRecentUpdatesVideoTopicNames(ordered)).toEqual(["Coffee", "Tea"])
})
test("a ten-minute cut includes both hosts and keeps a whole oversized first chapter", () => {
	// build a playlist at the duration limit
	const full = { ...chapter, endSeconds: 650 }
	const last = { ...chapter, chapterId: "last", endSeconds: 61 }
	// test the cutoff with bookends
	expect(toRecentUpdatesVideoChapterCount([full, last], 10)).toBe(1)
	expect(toRecentUpdatesVideoChapterCount([full, last], 0)).toBe(2)
	expect(toRecentUpdatesVideoChapterCount([{ ...chapter, endSeconds: 760 }, last], 10)).toBe(1)
	const items = toChapterPlaylist(query, {
		status: "ready",
		chapters: [full, last],
		intro: bookend,
		outro: bookend,
	})
	expect(items.map((i) => i.id)).toEqual(["intro", "one", "outro"])
	expect(items[1]?.captionsUrl).toContain("/one/captions?")
	expect(toChapterSourceTime(items[1]!, 2)).toBe(62)
	expect(toChapterSourceTime(items[1]!, 900)).toBe(650)
	expect(toChapterSourceTime(items[1]!, -2)).toBe(60)
})
