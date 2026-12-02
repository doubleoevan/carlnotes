import { TOPIC_MEMORY_STORY_TEXT } from "@carlnotes/core/lib/topicMemoryStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { TopicMemoriesList, TopicMemoryRow, TopicMemorySkeleton } from "./topic-memories-list"

const meta: Meta<typeof TopicMemoriesList> = {
	title: "Primitives/TopicMemoriesList",
	component: TopicMemoriesList,
	parameters: { webReference: "Primitives/TopicMemoriesList at 375px" },
	args: { isLoading: false },
	render: ({ isLoading }) => (
		<TopicMemoriesList isLoading={isLoading}>
			{isLoading ? (
				<TopicMemorySkeleton itemNumber={1} isLast text={TOPIC_MEMORY_STORY_TEXT.repeat(4)} canRate />
			) : (
				<TopicMemoryRow itemNumber={1} isLast text={TOPIC_MEMORY_STORY_TEXT} />
			)}
		</TopicMemoriesList>
	),
}

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}
export const Loading: Story = { args: { isLoading: true } }
