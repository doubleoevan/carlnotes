// count source hosts for ordinary episodes and linked issues for inspection episodes
import { expect, test } from "bun:test"
import type { PodcastEpisodeChapter } from "@carlnotes/contracts/podcast"
import { toPodcastEpisodeChapterTableSummary } from "./podcastEpisodeChaptersTableColumns"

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
	expect(toPodcastEpisodeChapterTableSummary(chapters)).toEqual({
		chapterCountLabel: "3 chapters",
		durationLabel: "3:00",
		sourceCountLabel: "2 sources",
		sourceColumnLabel: "Topic Finding",
		shouldShowInspectionFindingStatus: false,
	})
})

test("the inspection table counts only chapters linked to an issue", () => {
	// only the two chapters between the overview and closing link to Inspection Findings
	const chapters = [
		toChapter(0, { sourceUrl: "", inspectionFindingId: null }),
		toChapter(1, { sourceUrl: "https://github.com/acme/shop/blob/abc/a.ts#L1-L15", inspectionFindingId: "finding-1" }),
		toChapter(2, { sourceUrl: "https://github.com/acme/shop/blob/abc/b.ts#L4-L18", inspectionFindingId: "finding-2" }),
		toChapter(3, { sourceUrl: "", inspectionFindingId: null }),
	]
	expect(toPodcastEpisodeChapterTableSummary(chapters)).toEqual({
		chapterCountLabel: "4 chapters",
		durationLabel: "4:00",
		sourceCountLabel: "2 issues",
		sourceColumnLabel: "Issue",
		shouldShowInspectionFindingStatus: true,
	})
})

test("an overview without issues keeps the Issue heading and omits the Status column", () => {
	// inspection episodes can cover the architecture without reporting any issues
	const summary = toPodcastEpisodeChapterTableSummary([toChapter(0, { inspectionFindingId: null, sourceUrl: "" })])
	expect(summary.sourceColumnLabel).toBe("Issue")
	expect(summary.sourceCountLabel).toBe("0 issues")
	expect(summary.shouldShowInspectionFindingStatus).toBe(false)
})
