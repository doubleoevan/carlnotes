// podcast episode shape tests: each topic's latest podcast episode with its chapters or as a summary with its chapter
// count, limited to what the user may listen to, and whether the player may ask carl and vienna about it
import { afterEach, expect, test } from "bun:test"
import {
	ADMIN_USER_ACCESS_ROW,
	restoreConnectionPool,
	stubConnectionPool,
	toTableRow,
} from "@carlnotes/db/connectionPoolStub"
import { podcastEpisodeChapters } from "@carlnotes/db/schema/podcast"
import type { topics } from "@carlnotes/db/schema/topics"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { loadLatestPodcastEpisodeSummaries, loadLatestPodcastEpisodes } from "./latestPodcastEpisodes"
import type { PodcastEpisodeRowTopic } from "./podcastEpisodeShapes"
import { loadPodcastEpisode, loadPodcastEpisodeSummaries, toPodcastEpisode } from "./podcastEpisodeShapes"
import { toPublishedPodcastEpisodeRow } from "./podcastEpisodeTestFixtures"

// the speech model, which turns podcast episodes on, the transcription model, which turns voice chat on beside it, and
// the secret that signs cover urls, put back after each test
const restorePodcastSettings = saveEnvSettings([
	"PODCAST_SPEECH_MODEL",
	"CHAT_TRANSCRIPTION_MODEL",
	"BETTER_AUTH_SECRET",
])
afterEach(() => {
	restoreConnectionPool()
	restorePodcastSettings()
})

// a topic row with only the fields that the podcast episode reads use
function toTopicRow(id: string, visibility: "public" | "invite"): typeof topics.$inferSelect {
	return { id, name: `Topic ${id}`, ownerId: "owner-1", teamId: null, visibility } as typeof topics.$inferSelect
}

// a published podcast episode row in the column order that the episode reads select
function toTopicPodcastEpisodeRow(podcastEpisodeId: string, topicId: string): unknown[] {
	return toPublishedPodcastEpisodeRow({
		id: podcastEpisodeId,
		topicId,
		title: `Episode of ${topicId}`,
		description: "Burrs.",
		episodeNumber: 14,
	})
}

test("a visitor gets a public topic's latest podcast episode with its chapters, and none from an invite topic", async () => {
	// speech is on, cover urls can be signed, and each topic has a published podcast episode with one chapter
	Bun.env.PODCAST_SPEECH_MODEL = "test-speech-model"
	Bun.env.BETTER_AUTH_SECRET = "test-secret"
	const sentQueries = stubConnectionPool(({ text }) => {
		if (text.includes('from "episodes"')) {
			return [
				toTopicPodcastEpisodeRow("public-episode", "public-topic"),
				toTopicPodcastEpisodeRow("invite-episode", "invite-topic"),
			]
		}
		const chapterRow = toTableRow(podcastEpisodeChapters, {
			podcastEpisodeId: "public-episode",
			position: 0,
			title: "The quiet burrs",
			findingId: "finding-1",
			sourceUrl: "https://burrnotes.example/quiet-burrs",
			startSeconds: 0,
			endSeconds: 90,
		})
		return text.includes('from "episode_chapters"') ? [chapterRow] : []
	})

	// the public topic's episode comes back with its chapter, and the invite topic's episode is left out
	const latestPodcastEpisodeByTopic = await loadLatestPodcastEpisodes(
		[toTopicRow("public-topic", "public"), toTopicRow("invite-topic", "invite")],
		null,
	)
	expect([...latestPodcastEpisodeByTopic.keys()]).toEqual(["public-topic"])
	expect(latestPodcastEpisodeByTopic.get("public-topic")).toMatchObject({
		id: "public-episode",
		episodeNumber: 14,
		chapters: [{ position: 0, findingId: "finding-1" }],
	})

	// the chapters are read once, for the episode that the visitor may listen to alone
	const chapterQueries = sentQueries.filter((sentQuery) => sentQuery.text.includes('from "episode_chapters"'))
	expect(chapterQueries.map((chapterQuery) => chapterQuery.values)).toEqual([["public-episode"]])

	// each topic's newest published episode is a lateral read stopped at one row, over the topics asked for
	const [podcastEpisodeQuery] = sentQueries.filter((sentQuery) => sentQuery.text.includes('from "episodes"'))
	expect(podcastEpisodeQuery?.text).toContain('from "topics" inner join lateral (select "id", "topic_id"')
	expect(podcastEpisodeQuery?.text).toContain(
		'order by "episodes"."published_at" desc limit $2) "latest_podcast_episodes" on true',
	)
	expect(podcastEpisodeQuery?.values).toEqual(["published", 1, "public-topic", "invite-topic"])
})

test("a summary of each topic's latest podcast episode counts its chapters in one query, and none from an invite topic", async () => {
	// speech is on, each topic has a published podcast episode, and the public topic's episode has twelve chapters
	Bun.env.PODCAST_SPEECH_MODEL = "test-speech-model"
	const sentQueries = stubConnectionPool(({ text }) => {
		if (text.includes('from "episodes"')) {
			return [
				toTopicPodcastEpisodeRow("public-episode", "public-topic"),
				toTopicPodcastEpisodeRow("invite-episode", "invite-topic"),
			]
		}
		return text.includes('from "episode_chapters"') ? [["public-episode", 12]] : []
	})

	// the public topic's summary comes back with its count, its page, and its description, with no chapters, and the
	// invite topic's is left out
	const latestPodcastEpisodeSummaryByTopic = await loadLatestPodcastEpisodeSummaries(
		[toTopicRow("public-topic", "public"), toTopicRow("invite-topic", "invite")],
		null,
	)
	expect([...latestPodcastEpisodeSummaryByTopic.keys()]).toEqual(["public-topic"])
	expect(latestPodcastEpisodeSummaryByTopic.get("public-topic")).toEqual({
		id: "public-episode",
		audioUrl: "/api/episodes/public-episode/audio.mp3",
		video: null,
		title: "Episode of public-topic",
		description: "Burrs.",
		season: 2026,
		episodeNumber: 14,
		durationSeconds: 1440,
		publishedAt: "2026-10-03T12:00:00.000Z",
		pagePath: "/topics/public-topic/topic-public-topic/episodes/2026/14",
		chapterCount: 12,
		image: null,
		inspectionModulePaths: null,
		hasVideo: false,
		videoPosterUrl: null,
	})

	// one count of the listenable episode's chapters, and no chapter rows
	const chapterQueries = sentQueries.filter((sentQuery) => sentQuery.text.includes('from "episode_chapters"'))
	expect(chapterQueries).toHaveLength(1)
	expect(chapterQueries[0]?.text).toContain("count(*)")
	expect(chapterQueries[0]?.text).toContain('group by "episode_chapters"."episode_id"')
	expect(chapterQueries[0]?.values).toEqual(["public-episode"])
})

test("an admin's table of somebody else's topics plays no podcast episode of an inspection that the admin can't open", async () => {
	// the podcast episode of an inspection, and the topics that the admin may open
	Bun.env.PODCAST_SPEECH_MODEL = "test-speech-model"
	let viewableTopicRows: unknown[][] = []
	stubConnectionPool(({ text }) => {
		if (text.includes('from "episodes"')) {
			return [[...toTopicPodcastEpisodeRow("security-episode", "security-topic"), "inspection", "security", null]]
		}
		// the admin's access row, then the topics of the query that the admin may open
		if (text.includes('from "users" where "users"."id"')) {
			return [ADMIN_USER_ACCESS_ROW]
		}
		return text.startsWith('select "id" from "topics"') ? viewableTopicRows : []
	})

	// the same read with and without an invite to the inspection
	const loadPlayableTopicIds = async (userId: string): Promise<string[]> => [
		...(await loadLatestPodcastEpisodeSummaries([toTopicRow("security-topic", "invite")], userId)).keys(),
	]
	expect(await loadPlayableTopicIds("admin-1")).toEqual([])
	viewableTopicRows = [["security-topic"]]
	expect(await loadPlayableTopicIds("admin-1")).toEqual(["security-topic"])

	// the inspection's owner plays the podcast episode without a view check
	viewableTopicRows = []
	expect(await loadPlayableTopicIds("owner-1")).toEqual(["security-topic"])
})

test("summaries keep their order, an episode with no chapter row counts none, and each says if it has a film", async () => {
	// two podcast episodes, and a chapter count and a ready film for the second alone
	const sentQueries = stubConnectionPool(({ text }) => {
		if (text.includes('from "topic_videos"')) {
			return [["episode-2", "ready", 5678, "film-hash"]]
		}
		return text.includes('from "episode_chapters"') ? [["episode-2", 4]] : []
	})
	const podcastEpisodeSummaries = await loadPodcastEpisodeSummaries([
		toPodcastEpisodeRowTopic("episode-1", 1),
		toPodcastEpisodeRowTopic("episode-2", 2),
	])

	// the order given, each with its own count, film, and the poster of the film's own image, from one count query and
	// one film query
	const summaryFields = podcastEpisodeSummaries.map(({ id, chapterCount, hasVideo, videoPosterUrl }) => ({
		id,
		chapterCount,
		hasVideo,
		videoPosterUrl,
	}))
	expect(summaryFields).toEqual([
		{ id: "episode-1", chapterCount: 0, hasVideo: false, videoPosterUrl: null },
		{
			id: "episode-2",
			chapterCount: 4,
			hasVideo: true,
			videoPosterUrl: "/api/topic-podcast-episode-video-images/episode-2/film-hash/poster.jpg",
		},
	])
	expect(sentQueries).toHaveLength(2)
})

test("a podcast episode lets the player ask carl and vienna with a speech model and a set or default transcription model", () => {
	// speech, transcription, and signed cover urls are on
	Bun.env.PODCAST_SPEECH_MODEL = "test-speech-model"
	Bun.env.CHAT_TRANSCRIPTION_MODEL = "test-transcription-model"
	Bun.env.BETTER_AUTH_SECRET = "test-secret"
	expect(toPodcastEpisode(toPodcastEpisodeRowTopic("episode-1", 1)).isVoiceChatConfigured).toBe(true)

	// an unset transcription model falls back to the default model, so voice chat stays on
	delete Bun.env.CHAT_TRANSCRIPTION_MODEL
	expect(toPodcastEpisode(toPodcastEpisodeRowTopic("episode-1", 1)).isVoiceChatConfigured).toBe(true)
})

test("a podcast episode keeps the player from asking carl and vienna if the transcription model is set empty", () => {
	// speech and signed cover urls are on, and an empty transcription model turns voice chat off
	Bun.env.PODCAST_SPEECH_MODEL = "test-speech-model"
	Bun.env.CHAT_TRANSCRIPTION_MODEL = ""
	Bun.env.BETTER_AUTH_SECRET = "test-secret"
	expect(toPodcastEpisode(toPodcastEpisodeRowTopic("episode-1", 1)).isVoiceChatConfigured).toBe(false)
})

// a published podcast episode of one public topic, with its row and its topic, numbered
function toPodcastEpisodeRowTopic(podcastEpisodeId: string, episodeNumber: number): PodcastEpisodeRowTopic {
	return {
		podcastEpisodeRow: {
			id: podcastEpisodeId,
			topicId: "topic-1",
			scanId: null,
			status: "published",
			kind: "scan",
			title: `Episode ${episodeNumber}`,
			description: null,
			season: 2026,
			episodeNumber,
			audioKey: null,
			audioByteSize: null,
			durationSeconds: 600,
			listenerCount: 0,
			publishedAt: new Date("2026-10-03T12:00:00.000Z"),
			imageHash: null,
			musicBounds: null,
		},
		topic: {
			id: "topic-1",
			name: "Agents",
			visibility: "public",
			imageHash: null,
			topicKind: "topic",
			inspectionKind: null,
			packageSkill: null,
		},
	}
}

test("an older inspection episode reads current issue statuses in its one chapter query", async () => {
	// separate the architecture chapter from two Inspection Findings with different outcomes
	Bun.env.BETTER_AUTH_SECRET = "test-secret"
	// prepare a quality inspection episode
	const episode = toPodcastEpisodeRowTopic("episode-1", 1)
	episode.podcastEpisodeRow.kind = "inspection"
	episode.topic.inspectionKind = "quality"
	episode.podcastEpisodeRow.musicBounds = { openingMusicEndSeconds: 6, closingMusicStartSeconds: 592 }
	// include dismissed and fixed inspection findings beside the architecture chapter
	const sentQueries = stubConnectionPool(({ text }) => {
		if (!text.includes('from "episode_chapters"')) {
			return []
		}
		return [null, "dismissed", "fixed"].map((status, position) => [
			...toTableRow(podcastEpisodeChapters, {
				podcastEpisodeId: "episode-1",
				position,
				title: "Chapter",
				sourceUrl: "",
				inspectionFindingId: status ? `issue-${position}` : null,
			}),
			status,
		])
	})

	// keep the overview and load both statuses in one query
	const { chapters, inspectionKind, musicBounds } = await loadPodcastEpisode({ ...episode, userId: null })
	expect(inspectionKind).toBe("quality")
	expect(musicBounds).toEqual(episode.podcastEpisodeRow.musicBounds)
	expect(chapters.map((chapter) => chapter.inspectionFindingStatus)).toEqual([undefined, "dismissed", "fixed"])
	const queries = sentQueries.filter(({ text }) => text.includes('from "episode_chapters"'))
	expect(queries).toHaveLength(1)
	expect(queries[0]?.text).toContain(
		'left join "inspection_findings" on "inspection_findings"."id" = "episode_chapters"."inspection_finding_id"',
	)
})
