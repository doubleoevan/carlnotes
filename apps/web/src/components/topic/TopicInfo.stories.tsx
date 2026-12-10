import { fetchPodcastEpisode } from "@carlnotes/client/podcastEpisodeClient"
import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import { toTestTopicFeed } from "@carlnotes/contracts/topicFeedTestFixtures"
import { TopicPersonalSourcesSectionStory } from "@carlnotes/core/components/TopicPersonalSourcesSectionStory"
import {
	INSPECTION_STORY_RUNNING_REPOSITORY,
	INSPECTION_STORY_TOPIC_FIELDS,
} from "@carlnotes/core/lib/inspectionTopicPageStories"
import { PODCAST_STORY_EPISODE, PODCAST_STORY_FILM_EPISODE } from "@carlnotes/core/lib/podcastEpisodeStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, mocked, screen } from "storybook/test"
import { Button } from "@/components/primitives/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/primitives/popover"
import { POPOVER_PANEL_CLASS } from "@/lib/styleClasses"
import { findVisibleByText } from "../../../.storybook/play"
import { PERSONAL_SOURCES_ELEMENTS } from "./personalSourcesElements"
import { TopicInfo } from "./TopicInfo"

// show the same Topic info content used by the Topic page
const meta = {
	title: "Topic/TopicInfo",
	component: TopicInfo,
	args: { topic: toTestTopicFeed({ visibility: "private", findings: [], scanSummary: null }) },
} satisfies Meta<typeof TopicInfo>
export default meta
type Story = StoryObj<typeof meta>
export const Default: Story = { render: () => <InfoStory isClosed /> }

// render both flat item states inside the real platform popover
export const PersonalSourcesCollapsed: Story = { render: () => <InfoStory isClosed /> }
export const PersonalSourcesWithItems: Story = { render: () => <InfoStory /> }
export const PersonalSourcesExpanded: Story = { render: () => <InfoStory isExpanded /> }
export const PersonalSourcesEmpty: Story = { render: () => <InfoStory isEmpty /> }
export const Paginated: Story = { render: () => <InfoStory isPaged /> }

// the latest podcast episode with no film, which shows its row alone
export const WithPodcast: Story = {
	render: () => <InfoStory isClosed latestPodcastEpisode={PODCAST_STORY_EPISODE} />,
}

// the latest podcast episode with a ready film, which shows the film above its row. a press on the poster opens the
// Video dialog on the story's film, so the story never reaches the api
export const WithFilm: Story = {
	render: () => <InfoStory isClosed latestPodcastEpisode={PODCAST_STORY_FILM_EPISODE} />,
	beforeEach: () => {
		mocked(fetchPodcastEpisode).mockResolvedValue(PODCAST_STORY_FILM_EPISODE)
	},
}

// an inspection Topic, whose info shows no prompt and no Sources
export const InspectionTopic: Story = {
	render: () => <InfoStory isClosed isInspection />,
	play: async () => {
		// The popup keeps the repository and leaves visibility and spend on the Clipboard.
		await findVisibleByText("roastery-labs/bean-market")
		await expect(screen.getByText("Inspection by")).toBeVisible()
		await expect(screen.queryByText("Visibility")).toBeNull()
		await expect(screen.queryByText("Cost this month")).toBeNull()
		await expect(screen.queryByText("Carl's Prompt")).toBeNull()
		await expect(screen.queryByText("Sources")).toBeNull()
	},
}
export const Inspecting: Story = {
	render: () => <InfoStory isClosed isInspection isInspecting />,
	play: async () => {
		// The title, image pill and active status appear together.
		await findVisibleByText("Code Quality inspection")
		await expect(screen.getByText("Code Quality")).toBeVisible()
		await expect(screen.getByText("Steeping…")).toBeVisible()
	},
}

function InfoStory({
	isInspecting = false,
	isExpanded = false,
	isEmpty = false,
	isClosed = false,
	isPaged = false,
	latestPodcastEpisode = null,
	isInspection = false,
}: {
	isExpanded?: boolean
	isEmpty?: boolean
	isClosed?: boolean
	isPaged?: boolean
	latestPodcastEpisode?: PodcastEpisode | null
	isInspection?: boolean
	isInspecting?: boolean
}) {
	// fictional owner data stays local to the story
	const topic = toTestTopicFeed({
		name: "LLM evals",
		prompt: "New methods for evaluating LLM agents, especially catching drift and regressions before users do.",
		visibility: "private",
		findings: [],
		scanSummary: null,
		latestPodcastEpisode,
		...(isInspection
			? {
					...INSPECTION_STORY_TOPIC_FIELDS,
					...(isInspecting
						? {
								name: "Bean Market Code Quality",
								inspectionKind: "quality" as const,
								inspectionRepository: INSPECTION_STORY_RUNNING_REPOSITORY,
							}
						: {}),
					owner: { userId: "user-1", username: "CoffeeReader", avatarSource: "generated", avatarVersion: null },
				}
			: {}),
	})
	const personalSources = (
		<TopicPersonalSourcesSectionStory
			className="border-t border-dashed border-separator-strong"
			elements={PERSONAL_SOURCES_ELEMENTS}
			isEntryExpanded={isExpanded}
			initialOpen={!isClosed}
			variant={isEmpty ? "empty" : isPaged ? "paged" : "ready"}
		/>
	)
	return (
		<Popover defaultOpen>
			<PopoverTrigger asChild>
				<Button>Topic details</Button>
			</PopoverTrigger>
			<PopoverContent className={POPOVER_PANEL_CLASS}>
				<TopicInfo topic={topic} personalSources={personalSources} />
			</PopoverContent>
		</Popover>
	)
}
