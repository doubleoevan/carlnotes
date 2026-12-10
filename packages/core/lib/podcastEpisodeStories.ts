import type { PodcastEpisodeCard } from "@carlnotes/contracts/home"
import type { PodcastEpisode, PodcastEpisodeTranscriptBlock } from "@carlnotes/contracts/podcast"
import {
	toPodcastEpisodeChapterFixture,
	toPodcastEpisodeFixture,
	toTopicPodcastFixture,
} from "@carlnotes/contracts/podcastEpisodeTestFixtures"
import { toTestTopicFinding, toTestTopicResponse } from "@carlnotes/contracts/topicFeedTestFixtures"
import { type ReactNode, useEffect } from "react"
import type { ChapterTopicFeed } from "../components/PodcastEpisodeChapters"
import type { PodcastEpisodeChapterTagProps } from "../components/PodcastEpisodeChapterTag"
import type { PodcastFeedState } from "../hooks/usePodcastFeed"
import { setPodcastEpisodeListenAccount } from "../stores/podcastEpisodeListenStore"
import {
	pausePodcastEpisode,
	playPodcastEpisode,
	registerPodcastEpisodeAudioAdapter,
	reportPodcastEpisodeAudioEvent,
} from "../stores/podcastEpisodePlayerStore"
import type { LoadPodcastEpisodeAudioOptions } from "./podcastEpisodeAudio"
import type { PodcastEpisodeEditorPage } from "./podcastEpisodeEditor"
import { STORY_TOPIC_IMAGE } from "./storyFixtures"

// both component browsers use the same six chapters and fictional findings
export const PODCAST_STORY_EPISODE = toPodcastEpisodeFixture({
	title: "Better beans, better mornings",
	isVoiceChatConfigured: false,
	chapterCount: 6,
	durationSeconds: 360,
	chapters: Array.from({ length: 6 }, (_, position) =>
		toPodcastEpisodeChapterFixture({
			position,
			title: `Coffee chapter ${position + 1}`,
			findingId: `coffee-${position}`,
			startSeconds: position * 60,
			endSeconds: (position + 1) * 60,
		}),
	),
})
// the Edit podcast form's page: the podcast episode with a description, an image drawn from an image prompt, and
// most of the month's regenerations left
export const PODCAST_STORY_EDITOR_PAGE: PodcastEpisodeEditorPage = {
	podcastEpisode: {
		...PODCAST_STORY_EPISODE,
		description: "Why fresher beans and a finer grind make the morning cup sweeter.",
		image: STORY_TOPIC_IMAGE,
	},
	topic: { name: "Home espresso" },
	podcastEpisodeImageOrigin: "generated",
	podcastEpisodeImagePrompt: "a sunrise over a coffee farm, watercolor",
	imageRegenerationQuota: { used: 3, limit: 15 },
}

// a podcast episode with an eight-second film in four chapters, from the stories' own film and captions files
export const PODCAST_STORY_FILM_EPISODE: PodcastEpisode = {
	...PODCAST_STORY_EDITOR_PAGE.podcastEpisode,
	durationSeconds: 8,
	chapterCount: 4,
	chapters: PODCAST_STORY_EPISODE.chapters.slice(0, 4).map((chapter) => ({
		...chapter,
		startSeconds: chapter.position * 2,
		endSeconds: (chapter.position + 1) * 2,
	})),
	hasVideo: true,
	video: {
		videoUrl: "/stories/topic-video.mp4",
		captionsUrl: "/stories/topic-video.vtt",
	},
}

// Share the same chapter state across inspection posters, cards and players.
export const PODCAST_STORY_INSPECTION_FILM: PodcastEpisode = {
	...PODCAST_STORY_FILM_EPISODE,
	inspectionKind: "quality",
	musicBounds: { openingMusicEndSeconds: 1, closingMusicStartSeconds: 7 },
	chapters: PODCAST_STORY_FILM_EPISODE.chapters.map((chapter) => ({
		...chapter,
		startSeconds: Math.max(1, chapter.startSeconds),
		inspectionFindingId: "story-finding",
		inspectionFindingStatus: "open" as const,
	})),
	inspectionModulePaths: ["apps/web", "apps/api"],
}

// eight films of the story topic as cards, newest first, so the topic video section shows two pages
const PODCAST_STORY_FILM_CARDS: PodcastEpisodeCard[] = Array.from({ length: 8 }, (_, index) => ({
	podcastEpisode: {
		...PODCAST_STORY_FILM_EPISODE,
		id: `story-film-${index}`,
		episodeNumber: 8 - index,
		title: `${PODCAST_STORY_FILM_EPISODE.title} ${8 - index}`,
	},
	topic: {
		id: "story-topic",
		name: "Home espresso",
		path: "/topics/story-topic/home-espresso",
		image: STORY_TOPIC_IMAGE,
	},
	reactionCount: index,
}))

// a topic whose latest film is the story film, with eight films as cards
export const PODCAST_STORY_FILM_TOPIC = toTestTopicResponse({
	podcast: toTopicPodcastFixture({
		latestSeasonPodcastEpisodes: { podcastEpisodes: [PODCAST_STORY_FILM_EPISODE] },
		topicPodcastEpisodeVideoSection: { podcastEpisode: PODCAST_STORY_FILM_EPISODE },
	}),
	topicPodcastEpisodeVideoCards: PODCAST_STORY_FILM_CARDS,
})

// a topic with two films as cards, which end short of the far right of a desktop's row of three
export const PODCAST_STORY_TWO_FILM_TOPIC = {
	...PODCAST_STORY_FILM_TOPIC,
	topicPodcastEpisodeVideoCards: PODCAST_STORY_FILM_CARDS.slice(0, 2),
}

// a topic with no ready film, whose latest podcast episode's film is rendering
export const PODCAST_STORY_VIDEO_RENDERING_TOPIC = toTestTopicResponse({
	podcast: toTopicPodcastFixture({
		latestSeasonPodcastEpisodes: { podcastEpisodes: [PODCAST_STORY_EPISODE] },
		topicPodcastEpisodeVideoSection: null,
	}),
	latestPodcastEpisode: { ...PODCAST_STORY_EPISODE, isVideoRendering: true },
})

// a topic with eight films whose newer podcast episode's film is rendering
export const PODCAST_STORY_NEWER_VIDEO_RENDERING_TOPIC = {
	...PODCAST_STORY_FILM_TOPIC,
	latestPodcastEpisode: { ...PODCAST_STORY_EPISODE, id: "story-newer-podcast-episode", isVideoRendering: true },
}

// a podcast episode title and chapter titles long enough to run past a phone's width
export const PODCAST_STORY_LONG_TITLE_EPISODE: PodcastEpisode = {
	...PODCAST_STORY_EPISODE,
	title: "The surprisingly long story of how a small change to grind size changed every morning cup of coffee",
	chapters: PODCAST_STORY_EPISODE.chapters.map((chapter) => ({
		...chapter,
		title: `${chapter.title}: how a finer grind pulls more flavor from the same beans`,
	})),
}
export const PODCAST_STORY_FEED: ChapterTopicFeed = {
	topic: toTestTopicResponse(),
	topicFindings: PODCAST_STORY_EPISODE.chapters.map((chapter) =>
		toTestTopicFinding({ findingId: chapter.findingId ?? "missing", title: chapter.title }),
	),
	isRatable: true,
	isBookmarkable: true,
	topicFeedHandlers: {
		openTopicFinding: () => {},
		consumeTopicFinding: () => {},
		rateTopicFinding: () => {},
		bookmarkTopicFinding: () => {},
		keepTopicFindingReactions: () => {},
	},
}
export const PODCAST_STORY_TRANSCRIPT: PodcastEpisodeTranscriptBlock[] = Array.from({ length: 4 }, (_, index) => ({
	heading: index ? `Coffee chapter ${index}` : null,
	turns: [
		{
			speakerName: "Carl",
			text: "I read the research before the kettle boiled. A consistent grind and clean water make the comparison useful.",
		},
		{
			speakerName: "Vienna",
			text: "Then let’s compare the findings, one cup at a time. The source matters as much as the tasting note.",
		},
	],
}))
// an inspection podcast episode's three finding chapters, each linking its code still's lines at the pinned commit
export const PODCAST_STORY_INSPECTION_CHAPTERS = [0, 1, 2].map((position) =>
	toPodcastEpisodeChapterFixture({
		position,
		title: `Coffee chapter ${position + 1}`,
		inspectionFindingId: `finding-${position + 1}`,
		sourceUrl: `https://github.com/roastery-labs/bean-market/blob/4f2a9c1/apps/checkout-api/src/orders.ts#L${12 + position * 40}-L${26 + position * 40}`,
		startSeconds: position * 60,
		endSeconds: (position + 1) * 60,
	}),
)
// keep feed previews independent of account tokens and reset requests
export const PODCAST_STORY_FEED_STATE: PodcastFeedState = {
	url: "https://example.test/podcast/fictional-feed.xml",
	videoUrl: null,
	format: "audio",
	chosenFeedUrl: "https://example.test/podcast/fictional-feed.xml",
	isLoading: false,
	isResetting: false,
	isConfirmingReset: false,
	message: null,
	chooseFormat: () => {},
	confirmReset: () => {},
	cancelReset: () => {},
	reset: async () => {},
}
export const PODCAST_STORY_CHAPTER_TAG: PodcastEpisodeChapterTagProps = {
	podcastEpisodeChapter: { podcastEpisodeId: PODCAST_STORY_EPISODE.id, chapterPosition: 1 },
	podcastEpisodeNote: {
		podcastEpisodeTitle: PODCAST_STORY_EPISODE.title ?? "Coffee chapter",
		chapterPosition: 1,
		chapterTitle: "Coffee chapter 2",
		speaker: "host",
	},
}
export const PODCAST_STORY_LONG_CHAPTER_NOTE: PodcastEpisodeChapterTagProps["podcastEpisodeNote"] = {
	podcastEpisodeTitle: "The surprisingly long story of how a small change to grind size changed every morning cup",
	chapterPosition: 1,
	chapterTitle: "Comparing six different ways to make a better cup of coffee",
	speaker: "host",
}
export type PodcastPlaybackStoryState = "unloaded" | "playing" | "paused" | "buffering" | "error"

/**
 * Exercises the real shared player with an inert audio adapter, without account writes or media downloads.
 */
export function PodcastEpisodeStory({
	children,
	episode = PODCAST_STORY_EPISODE,
	state = "unloaded",
}: {
	children: ReactNode
	episode?: PodcastEpisode
	state?: PodcastPlaybackStoryState
}): ReactNode {
	useEffect(() => {
		// isolate preview controls from account playback and report the same status events as either audio adapter
		setPodcastEpisodeListenAccount(null)
		let selectedAudioLoad: LoadPodcastEpisodeAudioOptions | undefined
		const unregister = registerPodcastEpisodeAudioAdapter({
			load: (options) => {
				selectedAudioLoad = options
			},
			play: () => {
				if (state === "error") {
					throw new Error("Preview playback failure")
				}
				if (selectedAudioLoad) {
					reportPodcastEpisodeAudioEvent({ loadId: selectedAudioLoad.loadId, type: "playback", isPlaying: true })
				}
			},
			pause: () => {
				if (selectedAudioLoad) {
					reportPodcastEpisodeAudioEvent({ loadId: selectedAudioLoad.loadId, type: "playback", isPlaying: false })
				}
			},
			seek: (positionSeconds) => {
				if (selectedAudioLoad) {
					reportPodcastEpisodeAudioEvent({ loadId: selectedAudioLoad.loadId, type: "position", positionSeconds })
				}
			},
			setPlaybackRate: () => {},
			unload: () => {},
			updateMetadata: () => {},
		})
		// play the podcast episode from 75 seconds for every state except unloaded
		let isActive = true
		if (state !== "unloaded") {
			void playPodcastEpisode(episode, 75).then(() => {
				// skip a story that unmounted, or whose audio never loaded
				if (!isActive || !selectedAudioLoad) {
					return
				}
				// pause a paused story, and mark a buffering story as loading
				if (state === "paused") {
					pausePodcastEpisode()
				}
				if (state === "buffering") {
					reportPodcastEpisodeAudioEvent({ type: "buffering", loadId: selectedAudioLoad.loadId, isBuffering: true })
				}
			})
		}
		// on unmount, ignore the pending play and remove the inert audio adapter
		return () => {
			isActive = false
			unregister()
		}
	}, [episode, state])
	return children
}
