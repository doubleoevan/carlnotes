import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { WordByWordText } from "./WordByWordText"

const meta = {
	title: "Common/WordByWordText",
	component: WordByWordText,
	args: { children: "I kept coming back to the coffee harvest this week." },
} satisfies Meta<typeof WordByWordText>
export default meta
type Story = StoryObj<typeof meta>

// A saved note on first display.
export const Default: Story = {}
