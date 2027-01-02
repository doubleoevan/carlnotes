import { INSPECTION_START_STORY_REQUESTS } from "@carlnotes/core/lib/inspectionStartStories"
import {
	INSPECTION_STORY_REPOSITORY,
	INSPECTION_STORY_RUNNING_REPOSITORY,
} from "@carlnotes/core/lib/inspectionTopicPageStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { View } from "react-native"
import { InspectionStartButton } from "./InspectionStartButton"

// the Inspect button as a person who may start an Inspection sees it, and its running label with the stop icon and
// without it for a reader who may not stop it. a press on Inspect opens the story's window. the requests change nothing
// and reach no api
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
		requests: INSPECTION_START_STORY_REQUESTS.platform,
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
// Inspect opens the estimates with the AI model dropdown, and another model loads new prices
export const Ready: Story = {}
// a Security inspection offers its one AI model
export const Security: Story = {
	args: {
		topic: {
			id: "story-topic",
			canStartInspection: true,
			inspectionKind: "security",
			inspectionRepository: INSPECTION_STORY_REPOSITORY,
		},
		requests: INSPECTION_START_STORY_REQUESTS.security,
	},
}
// a teammate on a Topic whose owner uses an own key chooses no AI model and no full inspection
export const OwnerKeyTeammate: Story = { args: { requests: INSPECTION_START_STORY_REQUESTS.ownerKeyTeammate } }
export const OverBudget: Story = { args: { requests: INSPECTION_START_STORY_REQUESTS.overBudget } }
export const PlanWithoutInspections: Story = {
	args: { requests: INSPECTION_START_STORY_REQUESTS.planWithoutInspections },
}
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
