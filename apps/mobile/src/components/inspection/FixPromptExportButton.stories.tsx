import {
	FIX_PROMPT_EXPORT_STORY_REQUESTS,
	FIX_PROMPT_EXPORT_STORY_SUBJECT,
} from "@carlnotes/core/lib/fixPromptDialogStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { FixPromptExportButton } from "./FixPromptButton"

// the "Export prompt" button of the issues list, which opens the export sheet. its requests answer at once and reach no
// api
const meta = {
	title: "Inspection/FixPromptExportButton",
	component: FixPromptExportButton,
	args: { ...FIX_PROMPT_EXPORT_STORY_SUBJECT, requests: FIX_PROMPT_EXPORT_STORY_REQUESTS },
	parameters: { webReference: "apps/web/src/components/inspection/FixPromptButton.tsx" },
} satisfies Meta<typeof FixPromptExportButton>
export default meta
type Story = StoryObj<typeof meta>
export const Default: Story = {}
