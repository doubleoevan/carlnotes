import type { TopicResponse } from "@carlnotes/contracts/topics"
import { INSPECTION_STORY_REPOSITORY } from "@carlnotes/core/lib/inspectionTopicPageStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { useState } from "react"
import { View } from "react-native"
import { Button } from "@/components/primitives/button"
import { Text } from "@/components/primitives/text"
import { EditTopicModal } from "./EditTopicModal"
import { STORY_TOPIC_PAGE } from "./topicPageStories"

// a saved topic with its podcast, and an inspection Topic, whose form holds its name, tags, visibility, Team, and image
// alone, each opened from a trigger. a save reaches the dev api, which has no topic of the story's id
const meta = {
	title: "Topic/EditTopicModal",
	component: EditExample,
	args: { topic: STORY_TOPIC_PAGE },
	parameters: { webReference: "apps/web/src/components/topic/EditTopicModal.tsx, as a native bottom sheet" },
} satisfies Meta<typeof EditExample>
export default meta
type Story = StoryObj<typeof meta>
export const Topic: Story = {}
export const InspectionTopic: Story = {
	args: {
		topic: {
			...STORY_TOPIC_PAGE,
			name: "bean-market performance",
			inspectionKind: "performance",
			inspectionRepository: INSPECTION_STORY_REPOSITORY,
		},
	},
}

export const PrivateInspection: Story = {
	args: {
		topic: {
			...STORY_TOPIC_PAGE,
			name: "Mapstore Performance",
			inspectionKind: "performance",
			visibility: "private",
			inspectionRepository: { ...INSPECTION_STORY_REPOSITORY, isPrivateRepository: true },
		},
	},
}

// mount the sheet from a persistent trigger, so closing it returns focus there
function EditExample({ topic }: { topic: TopicResponse }) {
	const [isOpen, setIsOpen] = useState(true)
	return (
		<View>
			<Button accessibilityLabel="Edit topic" onPress={() => setIsOpen(true)}>
				<Text>Edit topic</Text>
			</Button>
			{isOpen && (
				<EditTopicModal topic={topic} onClose={() => setIsOpen(false)} onTopicSaved={() => setIsOpen(false)} />
			)}
		</View>
	)
}
