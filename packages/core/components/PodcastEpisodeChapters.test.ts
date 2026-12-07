// which chapters take their own rating in both apps: a Scan's chapter whose finding was filtered out, and never an
// inspection podcast episode's chapter. a finding chapter links its code still's lines at the pinned commit, and an
// inspection chapter that names no lines links nothing
import { expect, test } from "bun:test"
import type { PodcastEpisodeChapter } from "@carlnotes/contracts/podcast"
import {
	isPodcastEpisodeChapterRatable,
	toPodcastEpisodeChapterPermalink,
	toPodcastEpisodeChapterSourceLabel,
	toPodcastEpisodeChapterSourceLink,
} from "./PodcastEpisodeChapters"

// a chapter with no finding, with its fields replaced
function toChapter(chapterFields: Partial<PodcastEpisodeChapter>): PodcastEpisodeChapter {
	return {
		position: 0,
		title: "Chapter 1",
		findingId: null,
		sourceUrl: "https://example.com/a",
		rating: null,
		faviconPath: null,
		startSeconds: 0,
		endSeconds: 60,
		...chapterFields,
	}
}

test("a Scan's chapter takes its own rating once its finding was filtered out", () => {
	expect(isPodcastEpisodeChapterRatable(toChapter({}))).toBe(true)
	expect(isPodcastEpisodeChapterRatable(toChapter({ findingId: "finding-1" }))).toBe(false)
})

test("an inspection podcast episode's chapter never takes a rating", () => {
	expect(isPodcastEpisodeChapterRatable(toChapter({ inspectionFindingId: "finding-1" }))).toBe(false)
	expect(isPodcastEpisodeChapterRatable(toChapter({ inspectionFindingId: null }))).toBe(false)
})

test("a finding chapter links the code still's shown lines at the pinned commit, labelled with the file and lines", () => {
	// a finding chapter's permalink, with a space encoded in its path
	const sourceUrl = "https://github.com/acme/shop/blob/abc1234/src/order%20api/orders.ts#L143-L157"
	expect(toPodcastEpisodeChapterPermalink(toChapter({ inspectionFindingId: "finding-1", sourceUrl }))).toEqual({
		url: sourceUrl,
		label: "src/order api/orders.ts, lines 143 to 157",
	})

	// one line, labelled as a line
	const oneLineUrl = "https://github.com/acme/shop/blob/abc1234/src/orders.ts#L12-L12"
	expect(
		toPodcastEpisodeChapterPermalink(toChapter({ inspectionFindingId: "finding-1", sourceUrl: oneLineUrl })),
	).toEqual({ url: oneLineUrl, label: "src/orders.ts, line 12" })
})

test("the architecture and patterns chapters and a Scan's chapter link no lines", () => {
	// the architecture and patterns chapters, whose source url is empty
	expect(toPodcastEpisodeChapterPermalink(toChapter({ inspectionFindingId: null, sourceUrl: "" }))).toBeNull()

	// a Scan's chapter, even one whose Resource is a GitHub file
	const githubFileUrl = "https://github.com/acme/shop/blob/main/README.md#L1-L5"
	expect(toPodcastEpisodeChapterPermalink(toChapter({ sourceUrl: githubFileUrl }))).toBeNull()
})

test("the chapters table links a finding chapter's lines, a Scan chapter's host, and nothing for a chapter with no lines", () => {
	// a finding chapter's file and lines
	const sourceUrl = "https://github.com/acme/shop/blob/abc1234/src/orders.ts#L12-L20"
	expect(toPodcastEpisodeChapterSourceLink(toChapter({ inspectionFindingId: "finding-1", sourceUrl }))).toEqual({
		url: sourceUrl,
		label: "src/orders.ts, lines 12 to 20",
	})

	// a Scan chapter's source by its host, and no link for an architecture or patterns chapter
	expect(toPodcastEpisodeChapterSourceLink(toChapter({}))).toEqual({
		url: "https://example.com/a",
		label: "example.com",
	})
	expect(toPodcastEpisodeChapterSourceLink(toChapter({ inspectionFindingId: null, sourceUrl: "" }))).toBeNull()
})

test("a chapter with no source shows its times alone, a Scan chapter its host, and a finding chapter its file", () => {
	expect(toPodcastEpisodeChapterSourceLabel(toChapter({ inspectionFindingId: null, sourceUrl: "" }))).toBe(
		"0:00 to 1:00",
	)
	expect(toPodcastEpisodeChapterSourceLabel(toChapter({}))).toBe("example.com · 0:00 to 1:00")

	// a finding chapter's file name, decoded and without its folders
	const sourceUrl = "https://github.com/acme/shop/blob/abc1234/src/order%20api/order%20lines.ts#L12-L20"
	expect(toPodcastEpisodeChapterSourceLabel(toChapter({ inspectionFindingId: "finding-1", sourceUrl }))).toBe(
		"order lines.ts · 0:00 to 1:00",
	)
})
