import {
	FIX_PROMPT_STORY_ACTIONABLE_CHAPTER_POSITIONS,
	FIX_PROMPT_STORY_REQUESTS,
	FIX_PROMPT_STORY_TRANSCRIPT,
} from "@carlnotes/core/lib/fixPromptDialogStories"
import { PODCAST_STORY_INSPECTION_CHAPTERS, PODCAST_STORY_TRANSCRIPT } from "@carlnotes/core/lib/podcastEpisodeStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { CollapsibleSection } from "@/components/topic/CollapsibleSection"
import { PodcastEpisodeTranscript } from "./PodcastEpisodeTranscript"

const meta: Meta<typeof PodcastEpisodeTranscript> = {
	title: "Podcast/PodcastEpisodeTranscript",
	component: PodcastEpisodeTranscript,
	args: { transcript: PODCAST_STORY_TRANSCRIPT },
}
export default meta
type Story = StoryObj<typeof meta>
export const Default: Story = {}
export const Empty: Story = { args: { transcript: [] } }

// an inspection podcast episode's transcript for a reader who may read fix prompts: the first and third chapters are
// open, so their headings have the Fix prompt button, and the second chapter's has none
export const WithFixPromptButtons: Story = {
	args: {
		transcript: FIX_PROMPT_STORY_TRANSCRIPT,
		topicId: "topic-bean-market",
		canReadFixPrompts: true,
		actionableChapterPositions: FIX_PROMPT_STORY_ACTIONABLE_CHAPTER_POSITIONS,
		fixPromptRequests: FIX_PROMPT_STORY_REQUESTS,
	},
	parameters: { webReference: "apps/web/src/components/podcast/PodcastEpisodeTranscript.tsx" },
}

// an inspection podcast episode's transcript, where each finding chapter's heading links its code still's lines
export const WithChapterPermalinks: Story = {
	args: { transcript: FIX_PROMPT_STORY_TRANSCRIPT, chapters: PODCAST_STORY_INSPECTION_CHAPTERS },
	parameters: { webReference: "apps/web/src/components/podcast/PodcastEpisodeTranscript.tsx" },
}

export const EpisodeSection: Story = {
	render: (args) => (
		<CollapsibleSection title="Episode transcript" hasClosedDivider isContentKept>
			<PodcastEpisodeTranscript {...args} />
		</CollapsibleSection>
	),
}
