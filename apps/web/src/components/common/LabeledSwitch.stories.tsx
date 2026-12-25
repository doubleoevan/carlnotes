// a switch with its label beside it, like the Pause under a schedule's selects
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { useState } from "react"
import { fn } from "storybook/test"
import { LabeledSwitch } from "./LabeledSwitch"

const meta = {
	title: "Common/LabeledSwitch",
	component: LabeledSwitch,
	args: { label: "Pause", isChecked: false, onChange: fn() },
	parameters: { surface: "card" },
} satisfies Meta<typeof LabeledSwitch>

export default meta
type Story = StoryObj<typeof meta>

// the switch off, as a running schedule's Pause shows
export const Off: Story = {}

// the switch on, as a paused schedule's Pause shows
export const On: Story = { args: { isChecked: true } }

// a switch a press turns
export const Interactive: Story = {
	render: function InteractiveSwitch(args) {
		const [isChecked, setIsChecked] = useState(args.isChecked)
		return <LabeledSwitch {...args} isChecked={isChecked} onChange={setIsChecked} />
	},
}
