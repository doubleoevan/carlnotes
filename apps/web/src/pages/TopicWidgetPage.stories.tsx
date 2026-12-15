// the topic widget at the three widths a site frames it at, light and dark: a topic with findings and a podcast episode
// with a film, a topic with neither, the not-found line, and the read-failed line
import { toTestTopicFinding } from "@carlnotes/contracts/topicFeedTestFixtures"
import { PODCAST_STORY_FILM_EPISODE, PODCAST_STORY_FILM_TOPIC } from "@carlnotes/core/lib/podcastEpisodeStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect } from "storybook/test"
import { findVisibleByText } from "../../.storybook/play"
import { TOPIC_WIDGET_EMPTY_LINE, TOPIC_WIDGET_READ_FAILED_LINE, TopicWidgetPage } from "./TopicWidgetPage"

// a public topic with three findings and a podcast episode with a film
const WIDGET_STORY_TOPIC = {
	...PODCAST_STORY_FILM_TOPIC,
	visibility: "public" as const,
	findings: [
		toTestTopicFinding({ findingId: "finding-1", fetchedAt: "2026-12-01T00:00:00.000Z" }),
		toTestTopicFinding({
			findingId: "finding-2",
			fetchedAt: "2026-12-02T00:00:00.000Z",
			title: "Why the second pour tastes sweeter",
			relevanceExplanation:
				"It measures extraction across two pours and finds the sweetness in the second, which is what you asked about.",
		}),
		toTestTopicFinding({ findingId: "finding-3", fetchedAt: "2026-11-30T00:00:00.000Z", title: "Grinders, ranked" }),
	],
	latestPodcastEpisode: { ...PODCAST_STORY_FILM_EPISODE, pagePath: "/topics/topic-1/coffee/episodes/1/2" },
}

const meta = {
	title: "Pages/TopicWidgetPage",
	component: TopicWidgetPage,
	args: {
		topic: WIDGET_STORY_TOPIC,
		description: "Carl reads the coffee news so you can drink the coffee.",
		siteUrl: "https://carlnotes.com",
	},
	// the frame's width, which a story's width parameter sets
	decorators: [
		(Story, { parameters }) => (
			<div style={{ width: parameters.frameWidth ?? 600, maxWidth: "100%" }}>
				<Story />
			</div>
		),
	],
} satisfies Meta<typeof TopicWidgetPage>

export default meta
type Story = StoryObj<typeof meta>

// the widest frame the snippet sets, with every part of the card
export const Wide: Story = {
	parameters: { frameWidth: 600 },
	play: async () => {
		await findVisibleByText("Coffee Break film")
		await findVisibleByText("Coffee Break podcast")
		await expect(await findVisibleByText("Latest findings")).toBeVisible()
	},
}
export const WideDark: Story = { parameters: { frameWidth: 600 }, globals: { theme: "dark" } }

// a sidebar's width
export const Medium: Story = { parameters: { frameWidth: 400 } }
export const MediumDark: Story = { parameters: { frameWidth: 400 }, globals: { theme: "dark" } }

// the narrowest phone column
export const Narrow: Story = { parameters: { frameWidth: 320 } }
export const NarrowDark: Story = { parameters: { frameWidth: 320 }, globals: { theme: "dark" } }

// a topic with no findings yet and no podcast episode
export const NoFindingsOrPodcastEpisode: Story = {
	args: { topic: { ...WIDGET_STORY_TOPIC, findings: [], latestPodcastEpisode: null } },
	play: async () => {
		await findVisibleByText(TOPIC_WIDGET_EMPTY_LINE)
	},
}
export const NoFindingsOrPodcastEpisodeDark: Story = {
	...NoFindingsOrPodcastEpisode,
	globals: { theme: "dark" },
}

// a topic the widget may not show
export const NotFound: Story = {
	args: { topic: null },
	play: async () => {
		await findVisibleByText("Carl couldn't find this topic. He checked twice.")
	},
}
export const NotFoundDark: Story = { ...NotFound, globals: { theme: "dark" } }

// a page read that failed
export const ReadFailed: Story = {
	args: { topic: null, isReadFailed: true },
	play: async () => {
		await findVisibleByText(TOPIC_WIDGET_READ_FAILED_LINE)
	},
}
