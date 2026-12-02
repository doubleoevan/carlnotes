import type { Meta, StoryObj } from "@storybook/react-native"
import { Text } from "@/components/primitives/text"
import { WordByWordText } from "./WordByWordText"

const meta: Meta<typeof WordByWordText> = {
	title: "Common/WordByWordText",
	component: WordByWordText,
	args: { children: "I kept coming back to the coffee harvest this week." },
	decorators: [
		(Story) => (
			<Text className="font-display font-normal leading-relaxed tracking-wide">
				<Story />
			</Text>
		),
	],
}
export default meta
type Story = StoryObj<typeof meta>

// A saved note on first display.
export const Default: Story = {}
