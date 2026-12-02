import { PODCAST_STORY_FILM_EPISODE, PodcastEpisodeStory } from "@carlnotes/core/lib/podcastEpisodeStories"
import { toRecentUpdatesVideoStoryRequest } from "@carlnotes/core/lib/topicUpdatesStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { TopicVideoDialog } from "./TopicVideoDialog"

// the sheet reads the podcast episode from the configured api, so a fixture id shows the failure line
// The ordinary episode stories share these args. Reel variants supply their video request in render.
function EpisodeDialog(props: { podcastEpisodeId: string; title: string; onClose: () => void }) {
	return <TopicVideoDialog {...props} />
}

const meta: Meta<typeof EpisodeDialog> = {
	title: "Podcast/TopicVideoDialog",
	component: EpisodeDialog,
	args: {
		podcastEpisodeId: PODCAST_STORY_FILM_EPISODE.id,
		title: PODCAST_STORY_FILM_EPISODE.title ?? "",
		onClose: () => {},
	},
	parameters: { webReference: "apps/web/src/components/podcast/TopicVideoDialog.tsx at 375px" },
	decorators: [
		(Story) => (
			<PodcastEpisodeStory episode={PODCAST_STORY_FILM_EPISODE}>
				<Story />
			</PodcastEpisodeStory>
		),
	],
}
export default meta
type Story = StoryObj<typeof meta>

export const Open: Story = {}

export const ReelReady: Story = {
	render: (args) => (
		<TopicVideoDialog
			title="Brews News reel"
			videoRequest={toRecentUpdatesVideoStoryRequest("ready")}
			onClose={args.onClose}
		/>
	),
}

export const ColdReel: Story = {
	render: (args) => (
		<TopicVideoDialog
			title="Brews News reel"
			videoRequest={toRecentUpdatesVideoStoryRequest("cold")}
			onClose={args.onClose}
		/>
	),
}

export const ReelPreparing: Story = {
	render: (args) => (
		<TopicVideoDialog
			title="Brews News reel"
			videoRequest={toRecentUpdatesVideoStoryRequest("pending")}
			onClose={args.onClose}
		/>
	),
}

export const ReelClipsOnly: Story = {
	render: (args) => (
		<TopicVideoDialog
			title="Brews News reel"
			videoRequest={toRecentUpdatesVideoStoryRequest("clipsOnly")}
			onClose={args.onClose}
		/>
	),
}

export const ReelEmpty: Story = {
	render: (args) => (
		<TopicVideoDialog
			title="Brews News reel"
			videoRequest={toRecentUpdatesVideoStoryRequest("empty")}
			onClose={args.onClose}
		/>
	),
}

export const ReelFailed: Story = {
	render: (args) => (
		<TopicVideoDialog
			title="Brews News reel"
			videoRequest={toRecentUpdatesVideoStoryRequest("failed")}
			onClose={args.onClose}
		/>
	),
}

export const DurationLimit: Story = {
	render: (args) => (
		<TopicVideoDialog
			title="Brews News reel"
			videoRequest={toRecentUpdatesVideoStoryRequest("durationLimit")}
			onClose={args.onClose}
		/>
	),
}
