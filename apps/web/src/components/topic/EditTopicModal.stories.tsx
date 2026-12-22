import { fetchLeaderTeams } from "@carlnotes/client/teamClient"
import { toTopicPodcastFixture } from "@carlnotes/contracts/podcastEpisodeTestFixtures"
import { toTestTopicResponse } from "@carlnotes/contracts/topicFeedTestFixtures"
import { INSPECTION_STORY_REPOSITORY } from "@carlnotes/core/lib/inspectionTopicPageStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn, mocked, screen, waitFor } from "storybook/test"
import { TopicFeedProvider } from "@/providers/TopicFeedProvider"
import { mockUserTopicFeed } from "../../../.storybook/fixtures/topicFeed"
import { findLoadedDialog } from "../../../.storybook/play"
import { EditTopicModal } from "./EditTopicModal"

// a saved topic with its podcast, and an inspection Topic, whose form holds its name, tags, visibility, Team, and image
// alone. the form reads the signed-in user's topic feed for the known tags and the daily slots
const meta = {
	title: "Topic/EditTopicModal",
	component: EditTopicModal,
	// the provider reads the route, so it renders here, inside the story's router, instead of in a decorator
	render: (args) => (
		<TopicFeedProvider>
			<EditTopicModal {...args} />
		</TopicFeedProvider>
	),
	args: {
		topic: toTestTopicResponse({ name: "LLM evals", podcast: toTopicPodcastFixture() }),
		onClose: fn(),
		onTopicSaved: fn(async () => undefined),
	},
	// the user's topic feed, and no team the user leads
	beforeEach: () => {
		mockUserTopicFeed()
		mocked(fetchLeaderTeams).mockResolvedValue([])
	},
	parameters: { session: "user" },
} satisfies Meta<typeof EditTopicModal>
export default meta
type Story = StoryObj<typeof meta>

// a topic's form, with the prompt, the schedule, the Sources, and the podcast switch
export const Topic: Story = {
	play: async () => {
		// the fields an inspection Topic hides show here
		const maxFindingsLabel = await screen.findByText("Max findings")
		await waitFor(() => expect(maxFindingsLabel).toBeVisible())
		await expect(screen.getByText("Podcast")).toBeVisible()
	},
}

// an inspection Topic's form, which hides what its inspection sets
export const InspectionTopic: Story = {
	args: {
		topic: toTestTopicResponse({
			name: "bean-market performance",
			inspectionKind: "performance",
			inspectionRepository: INSPECTION_STORY_REPOSITORY,
			podcast: toTopicPodcastFixture(),
		}),
	},
	play: async () => {
		// the form keeps its hidden fields in the page, and renders no podcast switch
		const visibilityLabel = await screen.findByText("Visibility")
		await waitFor(() => expect(visibilityLabel).toBeVisible())
		for (const hiddenLabel of ["Max findings", "Sources", "Attachments"]) {
			await expect(screen.getByText(hiddenLabel)).not.toBeVisible()
		}
		await expect(screen.queryByText("Podcast")).toBeNull()
	},
}

// The Share action must keep the saved visibility for a private repository.
export const PrivateInspection: Story = {
	args: {
		topic: toTestTopicResponse({
			name: "Mapstore Performance",
			inspectionKind: "performance",
			visibility: "private",
			inspectionRepository: { ...INSPECTION_STORY_REPOSITORY, isPrivateRepository: true },
		}),
		isMakingTopicPublic: true,
	},
	play: async () => {
		await findLoadedDialog()
		const title = await screen.findByDisplayValue("Mapstore Performance")
		await expect(title).toBeEnabled()
		await expect(screen.getByRole("combobox", { name: "Visibility" })).toHaveTextContent("private")
		await expect(screen.getByText("Private repos can’t have public inspections.")).toBeVisible()
		await expect(screen.queryByText("Invite people")).not.toBeInTheDocument()
	},
}
