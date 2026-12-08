import { expect, spyOn, test } from "bun:test"
import {
	toPodcastEpisodeChapterFixture,
	toPodcastEpisodeFixture,
} from "@carlnotes/contracts/podcastEpisodeTestFixtures"
import { toTestTopicFinding, toTestTopicResponse } from "@carlnotes/contracts/topicFeedTestFixtures"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { renderWithRouter } from "@/components/chat/renderWithRouter"
import * as popover from "@/components/primitives/popover"
import * as feed from "@/providers/TopicFeedProvider"
import { TopicLinkedFinding } from "./TopicLinkedFinding"

// Render the real query link and its controls inline because a server render has no portal target.
async function renderLinkedFinding(hasFilm: boolean, chapterFindingId: string | null) {
	// Use the same source on both sides so only an exact Finding id can match.
	const finding = toTestTopicFinding({ findingId: "linked", rating: "down" })
	const chapter = toPodcastEpisodeChapterFixture({
		findingId: chapterFindingId,
		position: 11,
		sourceUrl: finding.url,
		startSeconds: 1246,
		endSeconds: 1354,
	})
	const latestPodcastEpisode = toPodcastEpisodeFixture({
		episodeNumber: 31,
		chapters: [chapter],
		video: hasFilm ? { videoUrl: "/film.mp4", captionsUrl: "/captions.vtt", posterUrl: "/poster.jpg" } : null,
	})
	const topic = toTestTopicResponse({ findings: [finding], latestPodcastEpisode })
	const topicFeedHandlers = {
		openTopicFinding: () => {},
		consumeTopicFinding: () => {},
		rateTopicFinding: () => {},
		bookmarkTopicFinding: () => {},
		keepTopicFindingReactions: () => {},
	}

	// Only the platform portal and session are replaced. Keep the chapter lookup and both controls real.
	const inline = spyOn(popover, "PopoverContent").mockImplementation(({ children }) => <>{children}</>)
	const signedIn = spyOn(feed, "useIsSignedIn").mockReturnValue(false)
	try {
		return await renderWithRouter(
			<QueryClientProvider client={new QueryClient()}>
				<TopicLinkedFinding topic={topic} topicFeedHandlers={topicFeedHandlers} />
			</QueryClientProvider>,
			"/?finding=linked",
		)
	} finally {
		inline.mockRestore()
		signedIn.mockRestore()
	}
}

test("a direct Finding link shows the matching film and podcast chapter controls", async () => {
	// Both formats point at the chapter that narrates this Finding.
	const html = await renderLinkedFinding(true, "linked")
	expect(html).toContain('aria-label="E31 · ch 12, Play film from chapter 12"')
	expect(html).toContain('aria-label="E31 · ch 12, play episode 31, chapter 12"')
})

test("a direct Finding link omits unavailable films and unrelated chapters", async () => {
	// Audio-only episodes still expose their matching chapter.
	const audio = await renderLinkedFinding(false, "linked")
	expect(audio).toContain('aria-label="E31 · ch 12, play episode 31, chapter 12"')
	expect(audio).not.toContain("Play film from chapter")

	// Sharing a source URL does not make another Finding's chapter a match.
	const unrelated = await renderLinkedFinding(true, "another")
	expect(unrelated).toContain("Topic Finding")
	expect(unrelated).not.toContain("E31 · ch 12")
})
