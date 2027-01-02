import { INSPECTIONS_EXPLAINER_LINK } from "@carlnotes/contracts/inspectionsExplainer"
import { SITE_URL } from "@carlnotes/contracts/site"
import type { Meta, StoryObj } from "@storybook/react-native"
import { LaunchLink } from "./LaunchLink"

// the same destinations as the web's common-launchlink stories
const meta = {
	title: "Common/LaunchLink",
	component: LaunchLink,
	parameters: { webReference: "common-launchlink--docs-page, --app-page, --external-page" },
	args: { label: INSPECTIONS_EXPLAINER_LINK.linkLabel, href: `${SITE_URL}${INSPECTIONS_EXPLAINER_LINK.docsPath}` },
} satisfies Meta<typeof LaunchLink>
export default meta
type Story = StoryObj<typeof meta>
export const DocsPage: Story = {}
export const AppPage: Story = { args: { label: "View Skill", href: "/topics/vite-releases-upgrades" } }
export const ExternalPage: Story = {
	args: { label: "View on GitHub", href: "https://github.com/carlnotes/skills/tree/main/skills/zod" },
}
