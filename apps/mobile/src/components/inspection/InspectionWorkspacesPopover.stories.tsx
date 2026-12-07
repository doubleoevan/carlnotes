import type { Meta, StoryObj } from "@storybook/react-native"
import { InspectionWorkspacesPopover } from "./InspectionWorkspacesPopover"

// the count of the workspaces an Inspection read: a link on the repository line, which opens their sheet on a press
const meta = {
	title: "Inspection/InspectionWorkspacesPopover",
	component: InspectionWorkspacesPopover,
	args: { modulePaths: ["apps/web", "packages/core", "."], variant: "link" },
	parameters: { webReference: "apps/web/src/components/inspection/InspectionWorkspacesPopover.tsx" },
} satisfies Meta<typeof InspectionWorkspacesPopover>
export default meta
type Story = StoryObj<typeof meta>
export const Link: Story = {}

// the pill over a film or podcast episode card's image
export const Pill: Story = { args: { modulePaths: ["apps/web"], variant: "pill" } }

// the plain text in the player card's top right corner
export const Text: Story = { args: { modulePaths: ["apps/web"], variant: "text" } }
