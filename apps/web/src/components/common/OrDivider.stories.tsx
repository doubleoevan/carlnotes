// the word between two ways to do one thing: the Topic Post editor's two forms and the inspection dialog's two sources
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { OrDivider } from "./OrDivider"

const meta = {
	title: "Common/OrDivider",
	component: OrDivider,
	args: { label: "or" },
	parameters: { layout: "padded" },
} satisfies Meta<typeof OrDivider>

export default meta
type Story = StoryObj<typeof meta>

// the word between the lines
export const Default: Story = {}

// the bold word in the text's color, between a new Topic Post draft's two forms
export const Emphasized: Story = { args: { isEmphasized: true } }
