import type { Meta, StoryObj } from "@storybook/react-native"
import { useState } from "react"
import { View } from "react-native"
import { Button } from "@/components/primitives/button"
import { Text } from "@/components/primitives/text"
import { FlashingCount } from "./FlashingCount"

const meta = {
	title: "Common/FlashingCount",
	component: FlashingCount,
	parameters: { webReference: "common-flashingcount--changing" },
	args: { label: "Visitors", count: 12 },
} satisfies Meta<typeof FlashingCount>
export default meta
type Story = StoryObj<typeof meta>
export const Default: Story = {}
export const Thousands: Story = { args: { count: 12_345 } }

// Repeat with the device's Reduce Motion setting enabled.
export const Changing: Story = { render: () => <ChangingCount /> }
function ChangingCount() {
	const [count, setCount] = useState(11)
	return (
		<View className="flex-row flex-wrap items-center gap-4">
			<FlashingCount label="Visitors" count={count} />
			<Button variant="outline" size="sm" accessibilityLabel="Add one" onPress={() => setCount(count + 1)}>
				<Text>Add one</Text>
			</Button>
		</View>
	)
}
