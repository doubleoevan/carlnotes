// the chapters table's totals row: a Scan's podcast episode counts its sources' hosts, and an inspection podcast
// episode counts its finding chapters as findings
import { expect, test } from "bun:test"
import type { PodcastEpisodeChapter } from "@carlnotes/contracts/podcast"
import { toPodcastEpisodeChapterTotals } from "./podcastEpisodeChaptersTableColumns"

// a chapter of a minute at a source url, with its fields replaced
function toChapter(position: number, chapterFields: Partial<PodcastEpisodeChapter>): PodcastEpisodeChapter {
	return {
		position,
		title: `Chapter ${position + 1}`,
		findingId: null,
		sourceUrl: "https://example.com/a",
		rating: null,
		faviconPath: null,
		startSeconds: position * 60,
		endSeconds: (position + 1) * 60,
		...chapterFields,
	}
}

test("a Scan's podcast episode counts the distinct hosts of its sources", () => {
	const chapters = [
		toChapter(0, { sourceUrl: "https://www.example.com/a" }),
		toChapter(1, { sourceUrl: "https://example.com/b" }),
		toChapter(2, { sourceUrl: "https://news.test/c" }),
	]
	expect(toPodcastEpisodeChapterTotals(chapters)).toEqual({
		chapterCountLabel: "3 chapters",
		durationLabel: "3:00",
		sourceCountLabel: "2 sources",
	})
})

test("an inspection podcast episode counts its finding chapters as findings", () => {
	// the architecture chapter and the patterns chapter with no link, and two finding chapters on github.com
	const chapters = [
		toChapter(0, { sourceUrl: "", inspectionFindingId: null }),
		toChapter(1, { sourceUrl: "https://github.com/acme/shop/blob/abc/a.ts#L1-L15", inspectionFindingId: "finding-1" }),
		toChapter(2, { sourceUrl: "https://github.com/acme/shop/blob/abc/b.ts#L4-L18", inspectionFindingId: "finding-2" }),
		toChapter(3, { sourceUrl: "", inspectionFindingId: null }),
	]
	expect(toPodcastEpisodeChapterTotals(chapters)).toEqual({
		chapterCountLabel: "4 chapters",
		durationLabel: "4:00",
		sourceCountLabel: "2 findings",
	})
})
