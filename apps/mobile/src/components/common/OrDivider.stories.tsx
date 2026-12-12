import type { Meta, StoryObj } from "@storybook/react-native"
import { OrDivider } from "./OrDivider"

// the same word as the web's common-ordivider story
const meta = {
	title: "Common/OrDivider",
	component: OrDivider,
	parameters: { webReference: "common-ordivider--default, --emphasized" },
	args: { label: "or" },
} satisfies Meta<typeof OrDivider>
export default meta
type Story = StoryObj<typeof meta>
export const Default: Story = {}
export const Emphasized: Story = { args: { isEmphasized: true } }
