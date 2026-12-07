import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { TableSelect } from "./TableSelect"

const meta = {
	title: "Table/TableSelect",
	component: TableSelect,
	args: {
		"aria-label": "Team role",
		defaultValue: "member",
		children: (
			<>
				<option value="leader">leader</option>
				<option value="member">member</option>
			</>
		),
	},
} satisfies Meta<typeof TableSelect>

export default meta
type Story = StoryObj<typeof meta>

// Both values share one width, including when the role cannot be changed.
export const Default: Story = {}
export const Disabled: Story = { args: { defaultValue: "leader", disabled: true } }
