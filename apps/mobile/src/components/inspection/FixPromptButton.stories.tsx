import { FIX_PROMPT_STORY_REQUESTS, FIX_PROMPT_STORY_SUBJECT } from "@carlnotes/core/lib/fixPromptDialogStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { FixPromptButton } from "./FixPromptButton"

// the "Fix prompt" button, with no price and no status, which opens its sheet on the preview. its requests answer at
// once and reach no api
const meta = {
	title: "Inspection/FixPromptButton",
	component: FixPromptButton,
	args: { ...FIX_PROMPT_STORY_SUBJECT, requests: FIX_PROMPT_STORY_REQUESTS },
	parameters: { webReference: "apps/web/src/components/inspection/FixPromptButton.tsx" },
} satisfies Meta<typeof FixPromptButton>
export default meta
type Story = StoryObj<typeof meta>
export const Default: Story = {}
