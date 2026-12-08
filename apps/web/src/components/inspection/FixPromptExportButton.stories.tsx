import {
	FIX_PROMPT_EXPORT_STORY_REQUESTS,
	FIX_PROMPT_EXPORT_STORY_SUBJECT,
} from "@carlnotes/core/lib/fixPromptDialogStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, userEvent, within } from "storybook/test"
import { findVisibleByRole } from "../../../.storybook/play"
import { FixPromptExportButton } from "./FixPromptButton"

// the "Export prompt" button of the issues list, which opens the export dialog. its requests answer at once and reach
// no api
const meta = {
	title: "Inspection/FixPromptExportButton",
	component: FixPromptExportButton,
	args: { ...FIX_PROMPT_EXPORT_STORY_SUBJECT, requests: FIX_PROMPT_EXPORT_STORY_REQUESTS },
} satisfies Meta<typeof FixPromptExportButton>
export default meta
type Story = StoryObj<typeof meta>
export const Default: Story = {}

// a press opens the dialog on the export's count line
export const Opened: Story = {
	play: async ({ canvasElement }) => {
		const page = within(canvasElement.ownerDocument.body)
		await userEvent.click(page.getByRole("button", { name: "Export prompt" }))
		const dialog = await findVisibleByRole("dialog", { name: "Export prompt" })
		await Promise.allSettled(dialog.getAnimations().map(({ finished }) => finished))
		await expect(await page.findByText("2 issues")).toBeVisible()
	},
}
