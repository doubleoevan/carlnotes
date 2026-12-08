import {
	INSPECTION_STORY_REPOSITORY,
	INSPECTION_STORY_RUNNING_REPOSITORY,
} from "@carlnotes/core/lib/inspectionTopicPageStories"
import { INSPECTION_START_STORY_REQUESTS } from "@carlnotes/core/lib/newInspectionStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { View } from "react-native"
import { InspectionStartButton } from "./InspectionStartButton"

// the Inspect button as a reader who may start an Inspection sees it, and its running label with the stop icon and
// without it for a reader who may not stop it. the requests change nothing and reach no api
const meta: Meta<typeof InspectionStartButton> = {
	title: "Inspection/InspectionStartButton",
	component: InspectionStartButton,
	parameters: { webReference: "apps/web/src/components/inspection/InspectionStartButton.tsx" },
	args: {
		topic: {
			id: "story-topic",
			canStartInspection: true,
			inspectionKind: "performance",
			inspectionRepository: INSPECTION_STORY_REPOSITORY,
		},
		requests: INSPECTION_START_STORY_REQUESTS,
		onReloadTopicPage: () => undefined,
	},
	decorators: [
		(Story) => (
			<View className="flex-row justify-end p-4">
				<Story />
			</View>
		),
	],
}
export default meta
type Story = StoryObj<typeof meta>
export const Ready: Story = {}
export const Running: Story = {
	args: {
		topic: { id: "story-topic", canStartInspection: true, inspectionRepository: INSPECTION_STORY_RUNNING_REPOSITORY },
	},
}
export const RunningForReader: Story = {
	args: {
		topic: { id: "story-topic", canStartInspection: false, inspectionRepository: INSPECTION_STORY_RUNNING_REPOSITORY },
	},
}
