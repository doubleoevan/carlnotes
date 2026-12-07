import type { Meta, StoryObj } from "@storybook/react-native"
import { WordByWordText } from "./WordByWordText"

const meta: Meta<typeof WordByWordText> = {
	title: "Common/WordByWordText",
	component: WordByWordText,
	args: { children: "I kept coming back to the coffee harvest this week." },
}
export default meta
type Story = StoryObj<typeof meta>

// A saved note on first display.
export const Default: Story = {}
