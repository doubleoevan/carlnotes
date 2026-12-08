import { FIX_PROMPT_STORY_REQUESTS, FIX_PROMPT_STORY_SUBJECT } from "@carlnotes/core/lib/fixPromptDialogStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, userEvent, within } from "storybook/test"
import { findVisibleByRole } from "../../../.storybook/play"
import { FixPromptButton } from "./FixPromptButton"

// the "Fix prompt" button, with no price and no status, which opens its dialog on the Fix Prompt. its requests answer at
// once and reach no api
const meta = {
	title: "Inspection/FixPromptButton",
	component: FixPromptButton,
	args: { ...FIX_PROMPT_STORY_SUBJECT, requests: FIX_PROMPT_STORY_REQUESTS },
} satisfies Meta<typeof FixPromptButton>
export default meta
type Story = StoryObj<typeof meta>
export const Default: Story = {}

// a press opens the dialog on the Fix Prompt
export const Opened: Story = {
	play: async ({ canvasElement }) => {
		const page = within(canvasElement.ownerDocument.body)
		await userEvent.click(page.getByRole("button", { name: "Fix prompt" }))
		const dialog = await findVisibleByRole("dialog", { name: "Fix prompt" })
		await Promise.allSettled(dialog.getAnimations().map(({ finished }) => finished))
		await expect(await page.findByRole("button", { name: "Copy" })).toBeVisible()
	},
}
