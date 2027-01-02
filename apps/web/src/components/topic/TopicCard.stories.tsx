// the topic card: a topic with an image, a team byline, a topic with no image, and the reaction count
import type { TopicCard as TopicCardFields } from "@carlnotes/contracts/home"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn } from "storybook/test"
import { SAMPLE_TOPIC_IMAGE } from "../../../.storybook/fixtures/topics"
import { TopicCard } from "./TopicCard"

// a public topic with an image, tags, and reactions
const TOPIC: TopicCardFields = {
	id: "topic-1",
	name: "Home espresso",
	path: "/topics/topic-1/home-espresso",
	image: SAMPLE_TOPIC_IMAGE,
	tags: ["coffee", "gear"],
	owner: { userId: "user-1", username: "CoffeeReader", avatarSource: "generated", avatarVersion: null },
	teamLink: null,
	reactionCount: 12,
	latestPodcastEpisode: null,
}

const meta = {
	title: "Topic/TopicCard",
	component: TopicCard,
	args: { topic: TOPIC, onOpen: fn() },
	decorators: [(Story) => <div className="w-80">{Story()}</div>],
} satisfies Meta<typeof TopicCard>

export default meta
type Story = StoryObj<typeof meta>

// the card as the home page shows it, and a click on it reports the open
export const Default: Story = {
	play: async ({ canvas, args }) => {
		await canvas.getByRole("link", { name: "Open Home espresso" }).click()
		await expect(args.onOpen).toHaveBeenCalled()
	},
}

// a team topic names the team in its byline
export const Team: Story = {
	args: { topic: { ...TOPIC, teamLink: { teamId: "team-1", name: "Coffee's for Closers", avatarVersion: null } } },
}

// a topic whose image has not rendered yet shows the muted ground, and one with no tags or reactions keeps no last line
export const NoImage: Story = { args: { topic: { ...TOPIC, image: null, tags: [], reactionCount: 0 } } }

// a topic with no tag shows its reaction count at the right of the byline's row, with no row of its own
export const NoTags: Story = { args: { topic: { ...TOPIC, tags: [] } } }

// the card of a Releases Topic has the rocket icon and the word Releases on the image
export const ReleasesTopic: Story = {
	args: { topic: { ...TOPIC, name: "Open Source Releases", topicKind: "releases", tags: ["open source", "releases"] } },
}

// Show only the tags the inspection owner saved.
export const Inspection: Story = {
	args: { topic: { ...TOPIC, inspectionKind: "quality", tags: ["Health Code", "coffee"] } },
	play: async ({ canvas }) => {
		// A card must neither duplicate the default tag nor restore it after removal.
		await expect(canvas.getByText("Code Quality")).toBeVisible()
		await expect(canvas.getAllByText("Health Code")).toHaveLength(1)
		await expect(canvas.getByText("coffee")).toBeVisible()
	},
}

// Show only the tags the inspection owner saved.
export const InspectionWithoutDefaultTag: Story = {
	args: { topic: { ...TOPIC, inspectionKind: "quality", tags: ["coffee"] } },
	play: async ({ canvas }) => {
		// A card must neither duplicate the default tag nor restore it after removal.
		await expect(canvas.queryByText("Health Code")).toBeNull()
		await expect(canvas.getByText("coffee")).toBeVisible()
	},
}
