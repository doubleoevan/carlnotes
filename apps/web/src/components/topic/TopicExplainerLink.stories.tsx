// the link right under a Topic's name to the docs page that explains Inspections. a Skill, Releases and every
// Inspection have the link
import { INSPECTIONS_EXPLAINER_LINK } from "@carlnotes/contracts/inspectionsExplainer"
import { RELEASES_STORY_TOPIC } from "@carlnotes/core/lib/releasesTopicStories"
import { SKILL_STORY_PAGE } from "@carlnotes/core/lib/skillTopicStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect } from "storybook/test"
import { TopicExplainerLink } from "./TopicExplainerLink"

const meta: Meta<typeof TopicExplainerLink> = {
	title: "Topic/TopicExplainerLink",
	component: TopicExplainerLink,
	args: { topic: RELEASES_STORY_TOPIC },
}
export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
	play: async ({ canvas }) => {
		const explainerLink = canvas.getByRole("link", { name: INSPECTIONS_EXPLAINER_LINK.linkLabel })
		await expect(explainerLink).toHaveAttribute("href", INSPECTIONS_EXPLAINER_LINK.docsPath)
		await expect(explainerLink).toHaveAttribute("target", "_blank")
	},
}

// under a long name the link stays on its own line
export const UnderLongTopicName: Story = {
	args: { topic: SKILL_STORY_PAGE },
	render: (args) => (
		<div className="max-w-sm">
			<h1 className="font-display text-2xl leading-tight">{"TanStack Start: Releases & Upgrades"}</h1>
			<TopicExplainerLink {...args} />
		</div>
	),
	play: async ({ canvas }) => {
		const topicNameHeading = canvas.getByRole("heading", { level: 1 })
		const explainerLink = canvas.getByRole("link", { name: INSPECTIONS_EXPLAINER_LINK.linkLabel })
		await expect(explainerLink.getBoundingClientRect().top).toBeGreaterThanOrEqual(
			topicNameHeading.getBoundingClientRect().bottom,
		)
	},
}
