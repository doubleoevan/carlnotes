import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, userEvent, within } from "storybook/test"
import { ReadingCard } from "./ReadingCard"

const meta: Meta<typeof ReadingCard> = {
	title: "Common/ReadingCard",
	component: ReadingCard,
}
export default meta
type Story = StoryObj<typeof meta>

// Let the same text wrap naturally across browser and device widths.
const paragraph = "Carl checked the package against each version in the lockfile."
export const Short: Story = {
	args: { children: <p>{paragraph}</p> },
	play: async ({ canvasElement }) => {
		const card = within(canvasElement)
		await expect(card.getByText(paragraph)).toBeVisible()
		await expect(card.queryByRole("button", { name: /read more|read less/i })).toBeNull()
	},
}
export const Long: Story = {
	args: { children: <p className="whitespace-pre-line">{`${paragraph}\n\n`.repeat(26)}</p> },
	play: async ({ canvasElement }) => {
		const card = within(canvasElement)
		await userEvent.click(await card.findByRole("button", { name: /read more/i }))
		await expect(card.getByRole("button", { name: /read less/i })).toHaveAttribute("aria-expanded", "true")
	},
}
