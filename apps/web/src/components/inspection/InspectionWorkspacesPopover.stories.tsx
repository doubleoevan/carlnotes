import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, userEvent, waitFor, within } from "storybook/test"
import { InspectionWorkspacesPopover } from "./InspectionWorkspacesPopover"

// the count of the workspaces an Inspection read: a link on the repository line, which opens their list on a click
const meta = {
	title: "Inspection/InspectionWorkspacesPopover",
	component: InspectionWorkspacesPopover,
	args: { modulePaths: ["apps/web", "packages/core", "."], variant: "link" },
} satisfies Meta<typeof InspectionWorkspacesPopover>
export default meta
type Story = StoryObj<typeof meta>
export const Link: Story = {}

// the pill over a film or podcast episode card's image
export const Pill: Story = { args: { modulePaths: ["apps/web"], variant: "pill" } }

// the plain text in the player card's top right corner
export const Text: Story = { args: { modulePaths: ["apps/web"], variant: "text" } }

// a click opens the list under its title, with the root files by name
export const Opened: Story = {
	play: async ({ canvasElement }) => {
		const page = within(canvasElement.ownerDocument.body)
		await userEvent.click(page.getByRole("button", { name: "3 workspaces" }))
		await waitFor(() => expect(page.getByText("Workspaces inspected")).toBeVisible())
		await expect(page.getByText("packages/core")).toBeVisible()
	},
}
