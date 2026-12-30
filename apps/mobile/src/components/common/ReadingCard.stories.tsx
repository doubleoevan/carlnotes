import type { Meta, StoryObj } from "@storybook/react-native"
import { Text } from "@/components/primitives/text"
import { ReadingCard } from "./ReadingCard"

const meta: Meta<typeof ReadingCard> = {
	title: "Common/ReadingCard",
	component: ReadingCard,
	parameters: { webReference: "apps/web/src/components/common/ReadingCard.tsx" },
}
export default meta
type Story = StoryObj<typeof meta>

// Let the same text wrap naturally across browser and device widths.
const paragraph = "Carl checked the package against each version in the lockfile."
export const Short: Story = {
	args: { children: <Text className="text-sm">{paragraph}</Text> },
}
export const Long: Story = {
	args: { children: <Text className="text-sm">{`${paragraph}\n\n`.repeat(26)}</Text> },
}
