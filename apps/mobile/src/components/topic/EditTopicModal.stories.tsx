import type { IncompleteSkill } from "@carlnotes/contracts/topicPayloads"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import {
	INSPECTION_STORY_REPOSITORY,
	INSPECTION_WORKSPACE_STORY_REQUESTS,
} from "@carlnotes/core/lib/inspectionTopicPageStories"
import {
	RELEASES_STORY_TOPIC,
	STORY_SKILL_WITH_UNCONFIRMED_PACKAGE,
	STORY_SKILL_WITHOUT_TEAM,
} from "@carlnotes/core/lib/releasesTopicStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { useState } from "react"
import { View } from "react-native"
import { Button } from "@/components/primitives/button"
import { Text } from "@/components/primitives/text"
import { EditTopicModal } from "./EditTopicModal"
import { STORY_TOPIC_PAGE } from "./topicPageStories"

// a saved Topic with its podcast, an inspection Topic and the Releases Topic, each in the form that a trigger opens.
// a save reaches the dev api, which has no Topic of the story's id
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

// the form of the Releases Topic, without the frequency, the max findings, the visibility, the Sources and the package
export const ReleasesTopic: Story = {
	args: { topic: { ...RELEASES_STORY_TOPIC, podcast: STORY_TOPIC_PAGE.podcast } },
}

// the form that Make a Skill opens at its Team field if the admin leads no Team with Skills of the language
export const SkillWithoutTeam: Story = { args: { topic: undefined, incompleteSkill: STORY_SKILL_WITHOUT_TEAM } }

// the same form if the registry didn't confirm the package. the package shows only if the device's user is an admin
export const SkillWithUnconfirmedPackage: Story = {
	args: { topic: undefined, incompleteSkill: STORY_SKILL_WITH_UNCONFIRMED_PACKAGE },
}

// an inspection Topic on the fourth Monday in Tokyo, with the time zone line under its schedule
export const InspectionTopicInAnotherZone: Story = {
	args: {
		topic: {
			...STORY_TOPIC_PAGE,
			name: "bean-market performance",
			inspectionKind: "performance",
			inspectionRepository: { ...INSPECTION_STORY_REPOSITORY, scheduledWeekOfMonth: "fourth" },
			scheduledTimeZone: "Asia/Tokyo",
		},
	},
}

// a paused inspection Topic on Enterprise Scale, whose muted selects offer Monthly, Weekly and On push above the Pause
export const PausedInspectionTopic: Story = {
	args: {
		topic: {
			...STORY_TOPIC_PAGE,
			name: "bean-market performance",
			inspectionKind: "performance",
			inspectionRepository: {
				...INSPECTION_STORY_REPOSITORY,
				frequency: "weekly",
				canScheduleWeekly: true,
				canStartOnPush: true,
			},
			isSchedulePaused: true,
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

// a monthly Topic on the second Wednesday, with the week select beside the day
export const MonthlyTopic: Story = {
	args: {
		topic: {
			...STORY_TOPIC_PAGE,
			frequency: "monthly",
			scheduledWeekOfMonth: "second",
			scheduledDayOfWeek: "wednesday",
		},
	},
}

// a Topic every 2 weeks on Monday, with the day select beside the time as a weekly Topic has, light and dark
export const BiweeklyTopic: Story = {
	args: { topic: { ...STORY_TOPIC_PAGE, frequency: "biweekly", scheduledDayOfWeek: "monday" } },
}
export const BiweeklyTopicDark: Story = { ...BiweeklyTopic, globals: { backgrounds: { value: "dark" } } }

// a Topic whose schedule reads in Tokyo, with the time zone line and the button that moves it to the device's time zone
export const TopicInAnotherZone: Story = {
	args: { topic: { ...STORY_TOPIC_PAGE, scheduledTimeZone: "Asia/Tokyo" } },
}

// a Topic that a calendar move set to 9:15, off the half hour
export const QuarterPastTime: Story = {
	args: { topic: { ...STORY_TOPIC_PAGE, scheduledTime: "09:15" } },
}

// mount the sheet from a persistent trigger, so closing it returns focus there
function EditExample({ topic, incompleteSkill }: { topic?: TopicResponse; incompleteSkill?: IncompleteSkill }) {
	const [isOpen, setIsOpen] = useState(true)
	return (
		<View>
			<Button accessibilityLabel="Edit topic" onPress={() => setIsOpen(true)}>
				<Text>Edit topic</Text>
			</Button>
			{isOpen && (
				<EditTopicModal
					workspaceRequests={INSPECTION_WORKSPACE_STORY_REQUESTS}
					topic={topic}
					isNewSkill={incompleteSkill !== undefined}
					incompleteSkill={incompleteSkill}
					initialTeam={incompleteSkill?.skillDraft.team}
					onClose={() => setIsOpen(false)}
					onTopicSaved={() => setIsOpen(false)}
				/>
			)}
		</View>
	)
}
