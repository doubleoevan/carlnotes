// a podcast episode page's read: its Topic has the image that a chapter's finding note shows
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { toTopicImageUrls } from "@carlnotes/contracts/topicImages"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { PUBLISHED_PODCAST_EPISODE } from "../uncheckedImageOverlayTestFixtures"
import { loadPodcastEpisodePage } from "./podcastEpisodePage"
import type { PodcastEpisodePageRow } from "./podcastEpisodePageRow"
import * as podcastEpisodePageRow from "./podcastEpisodePageRow"
import type { PodcastEpisodeRow, TopicRow } from "./podcastEpisodeRows"
import * as podcastEpisodeShapes from "./podcastEpisodeShapes"

// put the pool and every spy back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// the page row of a public Topic's published podcast episode, with the Topic's image hash, null for no image
function toPodcastEpisodePageRow(imageHash: string | null): PodcastEpisodePageRow {
	const topic = {
		id: "topic-1",
		ownerId: "owner-1",
		teamId: null,
		visibility: "public",
		inspectionKind: null,
		imageHash,
	}
	return {
		podcastEpisodeRow: { id: "episode-1", status: "published" } as PodcastEpisodeRow,
		podcastEpisodePageFields: { script: null, homeOrder: null, imageOrigin: null, imagePrompt: null },
		topic: topic as TopicRow,
		scanStartedAt: null,
		owner: { userId: "owner-1", username: "Roaster", avatarSource: "generated", avatarKey: null, image: null },
		topicHeadFields: { scanSummary: null, keptCount: 0 },
	}
}

test("a podcast episode page's Topic has its image, or null with none", async () => {
	// every read but the page row and the podcast episode finds nothing
	stubConnectionPool(() => [])
	spyOn(podcastEpisodeShapes, "loadPodcastEpisode").mockResolvedValue(PUBLISHED_PODCAST_EPISODE)
	const pageRowSpy = spyOn(podcastEpisodePageRow, "loadPodcastEpisodePageRow")
	const podcastEpisodePageRef = { topicId: "topic-1", season: 2026, episodeNumber: 2 }

	// a visitor reads the image of a Topic that has one
	pageRowSpy.mockResolvedValue(toPodcastEpisodePageRow("drawn"))
	const pageWithImage = await loadPodcastEpisodePage(podcastEpisodePageRef, null)
	expect(pageWithImage?.topic.image).toEqual(toTopicImageUrls("topic-1", "drawn"))

	// a Topic whose first image is not drawn yet reads null, which tells the note that it has none
	pageRowSpy.mockResolvedValue(toPodcastEpisodePageRow(null))
	expect((await loadPodcastEpisodePage(podcastEpisodePageRef, null))?.topic.image).toBeNull()
})
