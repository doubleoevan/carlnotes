import {
	PODCAST_STORY_EPISODE,
	PODCAST_STORY_FEED,
	PODCAST_STORY_FILM_EPISODE,
	PODCAST_STORY_INSPECTION_CHAPTERS,
	PODCAST_STORY_LONG_TITLE_EPISODE,
	PodcastEpisodeStory,
} from "@carlnotes/core/lib/podcastEpisodeStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { ScrollView } from "react-native"
import { PodcastEpisodePlayerCard } from "./PodcastEpisodePlayerCard"

const meta: Meta<typeof PodcastEpisodePlayerCard> = {
	title: "Podcast/PodcastEpisodePlayerCard",
	component: PodcastEpisodePlayerCard,
	args: {
		podcastEpisode: PODCAST_STORY_EPISODE,
		chapterTopicFeed: PODCAST_STORY_FEED,
		onOpenPodcastFeedDialog: () => {},
	},
	parameters: { webReference: "apps/web/src/components/podcast/PodcastEpisodePlayerCard.tsx at 375px" },
	decorators: [
		(Story, context) => (
			<PodcastEpisodeStory episode={context.args.podcastEpisode} state={context.parameters.playbackState ?? "unloaded"}>
				<ScrollView className="w-full" contentContainerClassName="gap-3 pb-4">
					<Story />
				</ScrollView>
			</PodcastEpisodeStory>
		),
	],
}
export default meta
type Story = StoryObj<typeof meta>
export const Unloaded: Story = {}
export const Playing: Story = { parameters: { playbackState: "playing" } }
export const Paused: Story = { parameters: { playbackState: "paused" } }
export const Buffering: Story = { parameters: { playbackState: "buffering" } }
export const PlaybackError: Story = { parameters: { playbackState: "error" } }
export const LongTitle: Story = { args: { podcastEpisode: PODCAST_STORY_LONG_TITLE_EPISODE } }

// a podcast episode with a film, whose card has no button for the film and no theme song credits
export const WithFilm: Story = { args: { podcastEpisode: PODCAST_STORY_FILM_EPISODE } }

export const MissingFinding: Story = {
	args: {
		podcastEpisode: {
			...PODCAST_STORY_EPISODE,
			chapters: PODCAST_STORY_EPISODE.chapters.map((chapter) => ({ ...chapter, findingId: null, rating: "up" })),
		},
	},
}
export const ExpandableChapters: Story = { parameters: { playbackState: "paused" } }

// an inspection Topic's chapters, each narrating an Inspection Finding, whose row opens the finding's popup
export const InspectionChapters: Story = {
	args: {
		podcastEpisode: { ...PODCAST_STORY_EPISODE, chapters: PODCAST_STORY_INSPECTION_CHAPTERS },
		chapterTopicFeed: {
			...PODCAST_STORY_FEED,
			topic: { ...PODCAST_STORY_FEED.topic, inspectionKind: "performance", canReadFixPrompts: true },
			topicFindings: [],
		},
	},
}
