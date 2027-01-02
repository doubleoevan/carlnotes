// a standalone link that opens in a new tab, with the launch icon after its label
import { INSPECTIONS_EXPLAINER_LINK } from "@carlnotes/contracts/inspectionsExplainer"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect } from "storybook/test"
import { LaunchLink } from "./LaunchLink"

const meta = {
	title: "Common/LaunchLink",
	component: LaunchLink,
	args: { label: INSPECTIONS_EXPLAINER_LINK.linkLabel, href: INSPECTIONS_EXPLAINER_LINK.docsPath },
	// every destination opens in a new tab, and a screen reader skips the icon
	play: async ({ canvas, args: { label } }) => {
		const launchLink = canvas.getByRole("link", { name: label })
		await expect(launchLink).toHaveAttribute("target", "_blank")
		await expect(launchLink.querySelector("svg.lucide-external-link")).toHaveAttribute("aria-hidden", "true")
	},
} satisfies Meta<typeof LaunchLink>
export default meta
type Story = StoryObj<typeof meta>

// a link to a docs page
export const DocsPage: Story = {}

// a link to another page of the app
export const AppPage: Story = {
	args: { label: "View Skill", href: "/topics/vite-releases-upgrades" },
}

// a link to another site
export const ExternalPage: Story = {
	args: { label: "View on GitHub", href: "https://github.com/carlnotes/skills/tree/main/skills/zod" },
}
