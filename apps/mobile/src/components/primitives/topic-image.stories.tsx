// the mobile TopicImage: each size's box, with the web stories' names. the coffee mug shows in every story, since a
// story has no api to load a file from
import { topicImageSizes } from "@carlnotes/contracts/enums"
import type { Meta, StoryObj } from "@storybook/react-native"
import { View } from "react-native"
import { TopicImage } from "./topic-image"

const meta = {
	title: "Primitives/TopicImage",
	component: TopicImage,
	parameters: { webReference: "apps/web/src/components/primitives/topic-image.stories.tsx" },
	args: { image: null, size: "page", name: "Home espresso" },
	argTypes: { size: { control: "inline-radio", options: topicImageSizes } },
	render: (args) => (
		<View className="w-80">
			<TopicImage {...args} />
		</View>
	),
} satisfies Meta<typeof TopicImage>

export default meta
type Story = StoryObj<typeof meta>

// the page size, which fills its column at 3:2 on a card and the topic screen header
export const Page: Story = {}

// the list size, beside a Topics tab row
export const List: Story = { args: { size: "list" } }

// the thumbnail, beside a search result
export const Thumbnail: Story = { args: { size: "thumbnail" } }

// a topic with no image to show draws the coffee mug on the muted background at the size's box
export const NoImage: Story = { args: { image: null } }

// the coffee mug at the list size
export const NoImageList: Story = { args: { image: null, size: "list" } }

// the coffee mug at the thumbnail size
export const NoImageThumbnail: Story = { args: { image: null, size: "thumbnail" } }

// A lead image is requested at the high priority of a page header or its first card.
export const Priority: Story = { ...Page, args: { ...Page.args, priority: true } }

// Compact images keep the inspection type in the accessible name.
export const InspectionIconOnly: Story = {
	args: {
		size: "page",
		topic: { topicKind: "inspection", inspectionKind: "upgrades" },
		isBadgeIconOnly: true,
		className: "w-36",
	},
}

// Compare a full Skill card, a compact header and a plain search thumbnail.
export const Skill: Story = { args: { topic: { topicKind: "skill" } } }
export const SkillHeader: Story = { args: { ...Skill.args, isBadgeIconOnly: true, className: "w-36" } }
export const SkillThumbnail: Story = { args: { ...Skill.args, size: "thumbnail" } }

// The Releases Topic has its own badge.
export const ReleasesTopic: Story = { args: { topic: { topicKind: "releases" } } }
export const ReleasesTopicHeader: Story = { args: { ...ReleasesTopic.args, isBadgeIconOnly: true, className: "w-36" } }
