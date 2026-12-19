// publish tests: a recording publishes only while its row still reads recording. a row that failed before the publish
// read it, or between that read and the save, publishes nothing and keeps no audio. a row that an overlapping attempt
// published keeps its audio. a publish and a failure clear the Topic's scan status copy, and a publish clears its
// visitor pages. a Scan's podcast episode stores its vector, and an inspection's stores none
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import {
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toPlainSentValue,
	toStoredJson,
	toTableRow,
} from "@carlnotes/db/connectionPoolStub"
import * as podcastFeedCache from "@carlnotes/db/podcastFeedCache"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { topics } from "@carlnotes/db/schema/topics"
import * as sharedComments from "@carlnotes/db/sharedComments"
import * as statusReadCaches from "@carlnotes/db/statusReadCaches"
import * as store from "@carlnotes/db/store"
import * as visitorPageCaches from "@carlnotes/db/visitorPageCaches"
import * as telemetry from "@carlnotes/models/telemetry"
import * as monitoring from "@carlnotes/server/monitoring"
import { failPodcastEpisode, publishPodcastEpisode } from "./publishPodcastEpisode"

// put back the connection pool and the module mocks after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// a script of one chapter, and the publish of that chapter's recording
const SCRIPT = {
	coldOpen: [],
	segments: [{ transition: [], chapters: [{ findingId: "finding-1", title: "A quieter grinder", turns: [] }] }],
	signOff: [],
}
const PUBLISH_OPTIONS = {
	podcastEpisodeId: "episode-1",
	plannedFindings: [{ findingId: "finding-1", resourceId: "resource-1", sourceUrl: "https://example.com/grinder" }],
	encodedPodcastEpisode: {
		audioKey: "episodes/episode-1/audio.mp3",
		audioByteSize: 1000,
		durationSeconds: 60,
		chapterTimes: [{ startSeconds: 0, endSeconds: 60 }],
	},
	speechTier: "standard",
	chapterAttemptCounts: [1],
	recordedChapterPositions: [0],
}

// the row as the publish reads it, at a status
function toPodcastEpisodeRow(status: string, revision = false): unknown[] {
	if (revision) {
		return toTableRow(podcastEpisodes, {
			id: "episode-1",
			inspectionId: "inspection-1",
			topicId: "topic-1",
			status,
			script: SCRIPT,
			cost: "0.2",
			createdAt: new Date(),
			publishedAt: new Date("2025-05-09"),
			season: 2025,
			episodeNumber: 17,
			audioKey: "episodes/episode-1/audio.mp3",
		})
	}
	return toTableRow(podcastEpisodes, {
		id: "episode-1",
		topicId: "topic-1",
		scanId: "scan-1",
		status,
		script: SCRIPT,
		cost: "0.2",
		createdAt: new Date(),
	})
}

const recordingId = crypto.randomUUID()

function revisionStepRow(): unknown[] {
	return [toStoredJson({ script: SCRIPT, recordingId })]
}
// stub the pool so the publish reads the row at a status, its publishing update changes a row or none, and a read of
// the status after an update that changed none finds the status the row stopped at. the store, the feed cache, and the
// trace are spied on, so nothing leaves the process
function stubPublish(
	status: string,
	isRowStillRecording: boolean,
	stoppedStatus = "failed",
	revision = false,
): { sentQueries: SentQuery[]; deletedKeys: string[] } {
	const sentQueries = stubConnectionPool(({ text }) => {
		// Return the staged draft only for a matching episode.
		if (revision && text.includes('from "inspection_steps"')) {
			return [revisionStepRow()]
		}
		// the publishing update returns its row only while the row is still recording
		if (text.startsWith('update "episodes"')) {
			return isRowStillRecording ? [["episode-1"]] : []
		}

		// the status read after an update that changed no row, then the publish's first read of the row, then the Topic
		if (text.startsWith('select "status" from "episodes"')) {
			return [[stoppedStatus]]
		}
		if (text.includes('from "episodes"') && text.includes('"episodes"."id" = ')) {
			return [toPodcastEpisodeRow(status, revision)]
		}
		return text.includes('from "topics"') ? [toTableRow(topics, { id: "topic-1", visibility: "private" })] : []
	})

	// keep the deleted keys, and leave the feed cache and the trace untouched
	const deletedKeys: string[] = []
	spyOn(store, "deleteStoredObjects").mockImplementation(async (objectKeys) => {
		deletedKeys.push(...objectKeys)
	})
	spyOn(podcastFeedCache, "deletePodcastFeedCache").mockResolvedValue(undefined)
	spyOn(telemetry, "tracePodcastEpisodeRecording").mockResolvedValue(undefined)
	return { sentQueries, deletedKeys }
}

// the audio that the recording stored: the finished file, and its one chapter
const RECORDED_AUDIO_KEYS: [string, string] = [
	"episodes/episode-1/audio.mp3",
	store.toPodcastEpisodeChapterKey("episode-1", 0),
]

test("a recording row publishes through an update that names the recording status", async () => {
	// the publish clears the Topic's scan status copy and its visitor pages
	const clearStatusReadsSpy = spyOn(statusReadCaches, "clearStatusReads").mockResolvedValue()
	const clearVisitorPagesSpy = spyOn(visitorPageCaches, "clearVisitorPagesOfTopic").mockResolvedValue()
	const { sentQueries, deletedKeys } = stubPublish("recording", true)
	expect(await publishPodcastEpisode(PUBLISH_OPTIONS)).toBe("published")
	expect(clearStatusReadsSpy).toHaveBeenCalledWith("scan", "topic-1")
	expect(clearVisitorPagesSpy.mock.calls).toEqual([["topic-1"]])

	// the update publishes only a row that still reads recording, and its chapters are written after it
	const queryTexts = sentQueries.map((sentQuery) => sentQuery.text)
	const publishIndex = queryTexts.findIndex((text) => text.startsWith('update "episodes"'))
	const chaptersIndex = queryTexts.findIndex((text) => text.startsWith('insert into "episode_chapters"'))
	expect(queryTexts[publishIndex]).toMatch(/where \("episodes"\."id" = \$\d+ and "episodes"\."status" = \$\d+\)/)
	expect(sentQueries[publishIndex]?.values).toContain("recording")
	// A Scan cannot delete a referenced Finding between the lookup and the chapter insert.
	const findingLockIndex = queryTexts.findIndex(
		(text) => text.includes('from "findings"') && text.includes("for key share"),
	)
	expect(findingLockIndex).toBeGreaterThan(publishIndex)
	expect(chaptersIndex).toBeGreaterThan(findingLockIndex)

	// the published chapter's temporary audio goes, and the finished file stays
	expect(deletedKeys).toEqual([store.toPodcastEpisodeChapterKey("episode-1", 0)])
})

test("refuse a late upload when a new draft has replaced its recording", async () => {
	const { sentQueries } = stubPublish("published", true, "published", true)
	const audioKey = `episodes/episode-1/resumed/${crypto.randomUUID()}/audio.mp3`
	// Refuse before replacing the audio or removing a chapter.
	await expect(
		publishPodcastEpisode({
			...PUBLISH_OPTIONS,
			encodedPodcastEpisode: { ...PUBLISH_OPTIONS.encodedPodcastEpisode, audioKey },
		}),
	).rejects.toThrow("discarded Inspection script")
	expect(sentQueries.some((query) => query.text.startsWith('update "episodes"'))).toBeFalse()
})

test("a resumed report replaces the interim audio and chapters under the same public episode", async () => {
	// Keep delivery in process.
	spyOn(statusReadCaches, "clearStatusReads").mockResolvedValue()
	spyOn(visitorPageCaches, "clearVisitorPagesOfTopic").mockResolvedValue()
	const { sentQueries, deletedKeys } = stubPublish("published", true, "published", true)
	const audioKey = `episodes/episode-1/resumed/${recordingId}/audio.mp3`
	expect(
		await publishPodcastEpisode({
			...PUBLISH_OPTIONS,
			encodedPodcastEpisode: { ...PUBLISH_OPTIONS.encodedPodcastEpisode, audioKey },
			inspectionChapterSources: { findingUrls: {} },
		}),
	).toBe("published")
	// Keep the original URL and require the previously playing key for the swap.
	const update = sentQueries.find((q) => q.text.startsWith('update "episodes"'))
	expect(update?.values).toContain(17)
	expect(update?.values).toContain(2025)
	expect(update?.values).toContain(audioKey)
	expect(update?.values).toContain(RECORDED_AUDIO_KEYS[0])
	// Cancel deletion of the final audio left by a failed attempt at this same key.
	expect(
		sentQueries.some(
			(query) => query.text.startsWith('delete from "pending_object_deletions"') && query.values.includes(audioKey),
		),
	).toBeTrue()
	expect(sentQueries.some((query) => query.values.includes("report-film-pending"))).toBeTrue()
	// Retire only the old publication once the new chapters have been stored.
	expect(sentQueries.some((q) => q.text.startsWith('delete from "episode_chapters"'))).toBeTrue()
	expect(deletedKeys).toContain(RECORDED_AUDIO_KEYS[0])
	expect(deletedKeys).not.toContain(audioKey)
})

// an inspection's visuals go to their own column, which no route returns, and the script that a read returns holds
// none of them
test("a publish stores the visuals apart from the script", async () => {
	// a chapter's visuals with its code still's lines
	spyOn(statusReadCaches, "clearStatusReads").mockResolvedValue()
	spyOn(visitorPageCaches, "clearVisitorPagesOfTopic").mockResolvedValue()
	const { sentQueries } = stubPublish("recording", true)
	const visualChapter = {
		chapterKind: "finding" as const,
		title: "Unbounded retries",
		inspectionFindingId: "finding-1",
		d2Texts: ["lit slice", "plain map"],
		highlight: { nodeNames: [], edges: [] },
		motion: "none" as const,
		filePath: "apps/api/billing.ts",
		codeLines: { startLine: 10, lines: ["return retry(charge)"] },
		fixSketch: null,
	}
	await publishPodcastEpisode({ ...PUBLISH_OPTIONS, inspectionVisuals: { chapters: [visualChapter] } })

	// the publishing update writes the visuals to their own column, and the script without them
	const publishUpdate = sentQueries.find((sentQuery) => sentQuery.text.startsWith('update "episodes"'))
	expect(publishUpdate?.text).toMatch(/"inspection_visuals" = \$\d+/)
	const plainValues = publishUpdate?.values.map(toPlainSentValue)
	expect(plainValues).toContainEqual(SCRIPT)
	expect(plainValues).toContainEqual({ chapters: [visualChapter] })
})

test("a Scan's podcast episode stores its vector from its chapters' resources", async () => {
	spyOn(statusReadCaches, "clearStatusReads").mockResolvedValue()
	spyOn(visitorPageCaches, "clearVisitorPagesOfTopic").mockResolvedValue()
	const { sentQueries } = stubPublish("recording", true)
	expect(await publishPodcastEpisode(PUBLISH_OPTIONS)).toBe("published")
	expect(sentQueries.some(({ text }) => text.startsWith('insert into "episode_vectors"'))).toBe(true)
})

test("an inspection's podcast episode, which may narrate a private repository's code, stores no vector", async () => {
	spyOn(statusReadCaches, "clearStatusReads").mockResolvedValue()
	spyOn(visitorPageCaches, "clearVisitorPagesOfTopic").mockResolvedValue()
	const { sentQueries } = stubPublish("recording", true)
	await publishPodcastEpisode({ ...PUBLISH_OPTIONS, inspectionChapterSources: { findingUrls: {} } })
	expect(sentQueries.some(({ text }) => text.includes('"episode_vectors"'))).toBe(false)
})

test("a late publish never writes over a failed row", async () => {
	const { sentQueries, deletedKeys } = stubPublish("failed", false)
	expect(await publishPodcastEpisode(PUBLISH_OPTIONS)).toBe("failed")

	// nothing is written, and the audio that the recording stored after the row failed goes
	expect(sentQueries.some((sentQuery) => /^(update|insert)/.test(sentQuery.text))).toBe(false)
	expect(deletedKeys).toEqual(RECORDED_AUDIO_KEYS)
})

// the reaper may fail the row after the publish read it as recording
test("a row that stops recording between the publish's read and its save publishes nothing", async () => {
	const { sentQueries, deletedKeys } = stubPublish("recording", false)
	expect(await publishPodcastEpisode(PUBLISH_OPTIONS)).toBe("failed")

	// the update changed no row, so no chapter is written and the feed is not told of a new podcast episode
	expect(sentQueries.some((sentQuery) => sentQuery.text.startsWith('insert into "episode_chapters"'))).toBe(false)
	expect(podcastFeedCache.deletePodcastFeedCache).not.toHaveBeenCalled()
	expect(deletedKeys).toEqual(RECORDED_AUDIO_KEYS)
})

test("a retry after a saved publish writes nothing and keeps the published audio", async () => {
	const { sentQueries, deletedKeys } = stubPublish("published", false)
	expect(await publishPodcastEpisode(PUBLISH_OPTIONS)).toBe("published")
	expect(sentQueries.some((sentQuery) => /^(update|insert)/.test(sentQuery.text))).toBe(false)
	expect(deletedKeys).toEqual([])
})

// a publish attempt that outlives its timeout may still save while its retry runs. the retry reads the row as
// recording, and its update finds the row the first attempt published
test("a publish that an overlapping attempt saved first keeps the published audio", async () => {
	const { sentQueries, deletedKeys } = stubPublish("recording", false, "published")
	expect(await publishPodcastEpisode(PUBLISH_OPTIONS)).toBe("published")
	expect(sentQueries.some((sentQuery) => sentQuery.text.startsWith('insert into "episode_chapters"'))).toBe(false)
	expect(deletedKeys).toEqual([])
})

test("a failed podcast episode clears its Topic's scan status copy", async () => {
	// the failing update returns the recording row's id, Topic, Scan, no Inspection, and script
	const clearStatusReadsSpy = spyOn(statusReadCaches, "clearStatusReads").mockResolvedValue()
	spyOn(store, "deleteStoredObjects").mockResolvedValue(undefined)
	spyOn(sharedComments, "releasePodcastEpisodeSharedComments").mockResolvedValue(undefined)
	spyOn(monitoring, "reportError").mockImplementation(() => {})
	spyOn(console, "error").mockImplementation(() => {})
	stubConnectionPool(({ text }) =>
		text.startsWith('update "episodes"') ? [["episode-1", "topic-1", "scan-1", null, toStoredJson(SCRIPT)]] : [],
	)
	await failPodcastEpisode({ podcastEpisodeId: "episode-1", reason: "the speech call failed" })
	expect(clearStatusReadsSpy).toHaveBeenCalledWith("scan", "topic-1")
})
