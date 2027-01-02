// a season's podcast episodes: each says whether it has a ready film and whether its film is rendering, and the films
// filter keeps only those with a ready film. a topic page's podcast lists every ready film's card, newest first
import { afterAll, afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as podcastEpisodeSettings from "@carlnotes/server/podcastEpisodeSettings"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import * as topicCards from "../home/topicCards"
import { loadSeasonPodcastEpisodes, loadTopicPodcast } from "./helpers"
import type { PodcastEpisodeRow, TopicRow } from "./podcastEpisodeRows"
import * as episodeRows from "./podcastEpisodeRows"

// a public topic, and a published podcast episode of the 2026 season
const topic = { id: "topic-1", name: "Coffee", visibility: "public", imageHash: null } as TopicRow
const toPodcastEpisodeRow = (id: string, episodeNumber: number): PodcastEpisodeRow => ({
	id,
	topicId: "topic-1",
	scanId: `scan-${id}`,
	status: "published",
	kind: "scan",
	title: `Episode ${episodeNumber}`,
	description: null,
	season: 2026,
	episodeNumber,
	audioKey: `audio-${id}`,
	musicBounds: null,
	audioByteSize: 1234,
	durationSeconds: 60,
	listenerCount: 0,
	publishedAt: new Date(),
	imageHash: null,
})

// put the pool and every spy back after each test, and the signing secret back after the file
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})
afterAll(saveEnvSettings(["BETTER_AUTH_SECRET"]))

test("the films filter keeps the season's podcast episodes with a ready film", async () => {
	// two podcast episodes. episode-2 has a ready film, and the film of episode-1 is rendering. the secret signs their
	// cover urls
	Bun.env.BETTER_AUTH_SECRET = "test-secret"
	spyOn(episodeRows, "loadPublishedPodcastEpisodeRows").mockResolvedValue([
		toPodcastEpisodeRow("episode-2", 2),
		toPodcastEpisodeRow("episode-1", 1),
	])
	stubConnectionPool((sentQuery) =>
		sentQuery.text.includes('from "topic_videos"')
			? [
					["episode-2", "ready", 5678],
					["episode-1", "rendering", null],
				]
			: [],
	)

	// the whole season marks the podcast episode that has a film, and the one whose film is rendering
	const seasonOptions = { topic, userId: null, season: 2026 }
	const seasonPodcastEpisodes = await loadSeasonPodcastEpisodes(seasonOptions)
	const filmUrls = seasonPodcastEpisodes.podcastEpisodes.map((podcastEpisode) => podcastEpisode.video?.videoUrl ?? null)
	expect(filmUrls).toEqual(["/api/episodes/episode-2/video.mp4", null])
	expect(seasonPodcastEpisodes.podcastEpisodes.map((podcastEpisode) => podcastEpisode.isVideoRendering)).toEqual([
		false,
		true,
	])

	// Keep the ready film and apply paging before reading any films or listens.
	const seasonFilms = await loadSeasonPodcastEpisodes({ ...seasonOptions, hasVideo: "true" })
	expect(seasonFilms.podcastEpisodes.map((podcastEpisode) => podcastEpisode.id)).toEqual(["episode-2"])
	await loadSeasonPodcastEpisodes({ ...seasonOptions, page: 2, hasVideo: "true" })
	expect(episodeRows.loadPublishedPodcastEpisodeRows).toHaveBeenLastCalledWith(topic, null, {
		season: 2026,
		page: 2,
		hasVideo: true,
	})
})

test("a topic page's podcast lists the cards of its ready films, newest first", async () => {
	// three podcast episodes, newest first. episode-3 and episode-1 have ready films, and the film of episode-2 is
	// rendering. the card loader returns one card for each id it gets
	Bun.env.BETTER_AUTH_SECRET = "test-secret"
	spyOn(podcastEpisodeSettings, "isPodcastEpisodeRecordingConfigured").mockReturnValue(true)
	const newestPodcastEpisodeRow = toPodcastEpisodeRow("episode-3", 3)
	spyOn(episodeRows, "loadPublishedAndNewestPodcastEpisodeRows").mockResolvedValue({
		publishedPodcastEpisodeRows: [
			newestPodcastEpisodeRow,
			toPodcastEpisodeRow("episode-2", 2),
			toPodcastEpisodeRow("episode-1", 1),
		],
		newestPodcastEpisodeRow,
	})
	stubConnectionPool((sentQuery) =>
		sentQuery.text.includes('from "topic_videos"')
			? [
					["episode-3", "ready", 5678],
					["episode-2", "rendering", null],
					["episode-1", "ready", 1234],
				]
			: [],
	)
	const loadPodcastEpisodeCardsFromRows = spyOn(topicCards, "loadPodcastEpisodeCardsFromRows").mockImplementation(
		async (podcastEpisodeCardRows) =>
			podcastEpisodeCardRows.map(({ podcastEpisodeRow }) => ({
				podcastEpisode: { id: podcastEpisodeRow.id },
				topic: { id: "topic-1", name: "Coffee", path: "/topics/topic-1", image: null },
				reactionCount: 0,
			})) as Awaited<ReturnType<typeof topicCards.loadPodcastEpisodeCardsFromRows>>,
	)

	// the cards are the two ready films, newer first, from the rows already read, and the rendering film has none
	const { topicPodcastEpisodeVideoCards } = await loadTopicPodcast(topic, null)
	// Keep the fallback bounded even when there are no visible scans.
	expect(episodeRows.loadPublishedAndNewestPodcastEpisodeRows).toHaveBeenCalledWith(topic, null, new Set())
	const [[podcastEpisodeCardRows] = []] = loadPodcastEpisodeCardsFromRows.mock.calls
	expect(podcastEpisodeCardRows?.map(({ podcastEpisodeRow }) => podcastEpisodeRow.id)).toEqual([
		"episode-3",
		"episode-1",
	])
	expect(topicPodcastEpisodeVideoCards.map((podcastEpisodeCard) => podcastEpisodeCard.podcastEpisode.id)).toEqual([
		"episode-3",
		"episode-1",
	])
})

test("progress reads keep each batch at 100 and never return a partial list", async () => {
	// Leave an empty request and a visitor out of the database.
	const ids = Array.from({ length: 201 }, (_, index) => String(index))
	const queries = stubConnectionPool(({ values }) => values.slice(1).map((id) => [id, 4, null]))
	expect(await episodeRows.loadPodcastEpisodeListenRows(null, ids)).toEqual([])
	expect(await episodeRows.loadPodcastEpisodeListenRows("listener", [])).toEqual([])
	expect(queries).toHaveLength(0)

	// Count only unique ids and allow a single short batch.
	const listens = await episodeRows.loadPodcastEpisodeListenRows("listener", [...ids, "0"])
	expect(listens.map((row) => row.podcastEpisodeId)).toEqual(ids)
	expect(queries.map(({ values }) => values.length - 1)).toEqual([100, 100, 1])

	// Fail the second progress batch.
	const failed = stubConnectionPool(({ values }) => {
		if (values.includes("100")) {
			throw new Error("progress unavailable")
		}
		return []
	})
	// Abort without reading the final batch.
	await expect(episodeRows.loadPodcastEpisodeListenRows("listener", ids)).rejects.toThrow()
	expect(failed).toHaveLength(2)
})

test("a season page past the end still reports its full visible count", async () => {
	// The window cannot supply a count after another reader has removed its last episode.
	spyOn(episodeRows, "loadPublishedPodcastEpisodeRows").mockResolvedValue([])
	const count = spyOn(episodeRows, "loadSeasonEpisodeCount").mockResolvedValue(5)
	stubConnectionPool(() => [])
	const result = await loadSeasonPodcastEpisodes({ topic, season: 2026, page: 1, userId: null })
	expect(count).toHaveBeenCalledWith(topic, null, 2026, false)
	expect(result).toEqual({ podcastEpisodes: [], totalCount: 5 })
})
