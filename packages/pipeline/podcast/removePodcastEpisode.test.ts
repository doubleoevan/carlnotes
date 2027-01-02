// removing a Podcast Episode clears the cached unseen Comment Mentions of the users its deleted comments mentioned, and
// its Topic's visitor pages and Dashboards. a Topic's object keys are read a page of Podcast Episodes at a time
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import type { PodcastEpisodeScript } from "@carlnotes/contracts/podcast"
import { restoreConnectionPool, stubConnectionPool, toSelectionRow } from "@carlnotes/db/connectionPoolStub"
import * as redis from "@carlnotes/db/redis"
import { podcastEpisodes, topicVideos } from "@carlnotes/db/schema/podcast"
import * as store from "@carlnotes/db/store"
import { toTopicVideoKeys } from "@carlnotes/db/topicVideoKeys"
import * as visitorPageCaches from "@carlnotes/db/visitorPageCaches"
import * as dashboardRebuild from "../dashboardRebuild"
import {
	loadTopicPodcastEpisodeObjectKeys,
	removePodcastEpisode,
	toPodcastEpisodeAudioKeys,
} from "./removePodcastEpisode"

// put the connection pool and the spies back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

test("a removed Podcast Episode clears the cached reads of the users its comments mentioned", async () => {
	// the published Podcast Episode with no script and no image, and the two users its comments mention
	const sentQueries = stubConnectionPool(({ text }) => {
		if (text.includes('from "comment_mentions"')) {
			return [
				["comment-1", "user-ava"],
				["comment-1", "user-ben"],
			]
		}
		return text.startsWith("select") && text.includes('"status"')
			? [["podcast-episode-1", "published", null, null, null]]
			: []
	})

	// no key is deleted from Redis, and the object deletes never finish, which the removal does not wait for
	const deleteRedisKeysSpy = spyOn(redis, "deleteRedisKeys").mockResolvedValue(0)
	spyOn(store, "deleteStoredObjects").mockReturnValue(new Promise<void>(() => {}))
	expect(await removePodcastEpisode("podcast-episode-1")).toBe(true)

	// the mentioned users are read before the comments are deleted, and their cached reads are cleared
	const queryTexts = sentQueries.map((sentQuery) => sentQuery.text)
	const mentionReadIndex = queryTexts.findIndex((queryText) => queryText.includes('from "comment_mentions"'))
	const commentDeleteIndex = queryTexts.findIndex((queryText) => queryText.startsWith('delete from "comments"'))
	expect(mentionReadIndex).toBeGreaterThan(-1)
	expect(mentionReadIndex).toBeLessThan(commentDeleteIndex)
	expect(deleteRedisKeysSpy).toHaveBeenCalledWith(
		"unseen-comment-mentions:user-ava",
		"versioned-unseen-comment-mentions:user-ava",
		"unseen-comment-mentions:user-ben",
		"versioned-unseen-comment-mentions:user-ben",
	)
})

test("a removed Podcast Episode clears its Topic's visitor pages and rebuilds its Dashboards", async () => {
	// the published Podcast Episode of topic-1, with no script, no image, and no comment mentions
	stubConnectionPool(({ text }) =>
		text.startsWith("select") && text.includes('"status"')
			? [["podcast-episode-1", "published", null, null, null, "topic-1"]]
			: [],
	)
	spyOn(redis, "deleteRedisKeys").mockResolvedValue(0)
	spyOn(store, "deleteStoredObjects").mockResolvedValue()
	const clearVisitorPagesSpy = spyOn(visitorPageCaches, "clearVisitorPagesOfTopic").mockResolvedValue()
	const rebuildDashboardsSpy = spyOn(dashboardRebuild, "rebuildTopicDashboardsById").mockResolvedValue()

	// the removal clears the Topic's visitor pages once the row is marked
	expect(await removePodcastEpisode("podcast-episode-1")).toBe(true)
	expect(clearVisitorPagesSpy.mock.calls).toEqual([["topic-1"]])
	expect(rebuildDashboardsSpy.mock.calls).toEqual([["topic-1"]])
})

test("a removed inspection podcast episode writes nothing to its Inspection Findings", async () => {
	// the published inspection podcast episode of topic-1, with no script and no image
	const sentQueries = stubConnectionPool(({ text }) =>
		text.startsWith("select") && text.includes('"status"')
			? [["podcast-episode-1", "published", null, null, null, "topic-1"]]
			: [],
	)
	spyOn(redis, "deleteRedisKeys").mockResolvedValue(0)
	spyOn(store, "deleteStoredObjects").mockResolvedValue()
	spyOn(visitorPageCaches, "clearVisitorPagesOfTopic").mockResolvedValue()
	spyOn(dashboardRebuild, "rebuildTopicDashboardsById").mockResolvedValue()

	// the removal touches no Inspection, Inspection Finding, or finding event, so each status stays
	expect(await removePodcastEpisode("podcast-episode-1")).toBe(true)
	const inspectionQueryTexts = sentQueries
		.map((sentQuery) => sentQuery.text)
		.filter((queryText) => /"(inspections|inspection_findings|inspection_finding_events)"/.test(queryText))
	expect(inspectionQueryTexts).toEqual([])
})

// a script of two chapters, the second recorded in two parts
const TWO_CHAPTER_SCRIPT = {
	coldOpen: [],
	segments: [
		{
			transition: [],
			chapters: [
				{ findingId: "finding-1", title: "One", turns: [{ speaker: "host", text: "One." }] },
				{
					findingId: "finding-2",
					title: "Two",
					turns: [
						{ speaker: "host", text: "Two." },
						{ speaker: "guest", text: "Three." },
					],
					parts: [{ turnCount: 1 }, { turnCount: 1 }],
				},
			],
		},
	],
	signOff: [],
} as unknown as PodcastEpisodeScript

test("a Topic's object keys are read a page at a time and match every Podcast Episode's keys", async () => {
	// 120 Podcast Episodes by id: every third one has no script, and every other one has a film with an image
	const podcastEpisodeRows = Array.from({ length: 120 }, (_, i) => {
		const podcastEpisodeId = `podcast-episode-${String(i).padStart(3, "0")}`
		const hasFilm = i % 2 === 0
		return {
			id: podcastEpisodeId,
			audioKey: i === 1 ? "episodes/podcast-episode-001/resumed/audio.mp3" : null,
			script: i % 3 === 0 ? null : TWO_CHAPTER_SCRIPT,
			introKey: hasFilm ? `films/${podcastEpisodeId}/intro.mp4` : null,
			chaptersKey: null,
			signOffKey: null,
			filmKey: hasFilm ? `films/${podcastEpisodeId}/film.mp4` : null,
			captionsKey: null,
			podcastEpisodeId: hasFilm ? podcastEpisodeId : null,
			imageHash: hasFilm ? `hash-${podcastEpisodeId}` : null,
		}
	})
	const podcastEpisodeKeySelection = {
		id: podcastEpisodes.id,
		audioKey: podcastEpisodes.audioKey,
		script: podcastEpisodes.script,
		introKey: topicVideos.introKey,
		chaptersKey: topicVideos.chaptersKey,
		signOffKey: topicVideos.signOffKey,
		filmKey: topicVideos.filmKey,
		captionsKey: topicVideos.captionsKey,
		podcastEpisodeId: topicVideos.podcastEpisodeId,
		imageHash: topicVideos.imageHash,
	}

	// the stubbed database returns the rows after the sent id, up to the sent limit, and counts each page's rows
	const pageRowCounts: number[] = []
	const sentQueries = stubConnectionPool(({ values }) => {
		// the page after the sent id, up to the sent limit
		const pageRowLimit = Number(values[values.length - 1])
		const afterPodcastEpisodeId = values.length === 3 ? String(values[1]) : ""
		const pageRows = podcastEpisodeRows
			.filter((podcastEpisodeRow) => podcastEpisodeRow.id > afterPodcastEpisodeId)
			.slice(0, pageRowLimit)
		// count the page's rows, and return them as the selection's rows
		pageRowCounts.push(pageRows.length)
		return pageRows.map((pageRow) => toSelectionRow(podcastEpisodeKeySelection, pageRow))
	})

	// the keys match the keys of every row read at once, and no page holds more rows than the query's limit
	const objectKeys = await loadTopicPodcastEpisodeObjectKeys("topic-1")
	const expectedObjectKeys = podcastEpisodeRows.flatMap((podcastEpisodeRow) => [
		...toPodcastEpisodeAudioKeys(podcastEpisodeRow),
		...toTopicVideoKeys({ ...podcastEpisodeRow, chapterCount: podcastEpisodeRow.script ? 2 : 0 }),
	])
	expect(objectKeys).toEqual(expectedObjectKeys)
	expect(objectKeys).toContain("episodes/podcast-episode-000/audio.mp3")
	expect(objectKeys).toContain("episodes/podcast-episode-001/resumed/audio.mp3")
	expect(pageRowCounts).toEqual([50, 50, 20])
	expect(sentQueries.every((sentQuery) => sentQuery.text.includes('order by "episodes"."id"'))).toBe(true)
})
