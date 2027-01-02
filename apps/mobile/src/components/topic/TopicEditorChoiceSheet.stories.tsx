import type { Meta, StoryObj } from "@storybook/react-native"
import { type ComponentProps, type ComponentRef, useRef, useState } from "react"
import { View } from "react-native"
import { Button } from "@/components/primitives/button"
import { Text } from "@/components/primitives/text"
import { TopicEditorChoiceSheet } from "./TopicEditorChoiceSheet"

// the choices for a new Topic and for an edit, each opened from a trigger.
// an admin's menu also has the Skill, and the Releases Topic while there is none
const meta = {
	title: "Topic/TopicEditorChoiceSheet",
	component: ChoiceExample,
	parameters: { webReference: "apps/web/src/components/topic/TopicEditorChoiceDialog.tsx, as a native bottom sheet" },
} satisfies Meta<typeof ChoiceExample>
export default meta
type Story = StoryObj<typeof meta>
export const NewTopic: Story = { args: {} }
export const AdminNewTopic: Story = { args: { hasInspectionChoice: true, hasSkillChoice: true } }
export const AdminNewTopicWithReleasesTopic: Story = {
	args: { hasInspectionChoice: true, hasSkillChoice: true, hasReleasesTopicChoice: true },
}
export const AdminCreatingReleasesTopic: Story = {
	args: {
		hasInspectionChoice: true,
		hasSkillChoice: true,
		hasReleasesTopicChoice: true,
		isCreatingReleasesTopic: true,
	},
}
export const NewTopicWithInspection: Story = { args: { hasInspectionChoice: true } }
export const NewTopicFromTeam: Story = { args: { initialTeam: { teamId: "story-team", name: "Roasters" } } }
export const EditTopic: Story = { args: { topicId: "story-topic" } }

// mount the sheet from a persistent trigger, so closing it returns focus there
function ChoiceExample({
	hasInspectionChoice = false,
	hasSkillChoice = false,
	hasReleasesTopicChoice = false,
	...props
}: Pick<ComponentProps<typeof TopicEditorChoiceSheet>, "topicId" | "initialTeam" | "isCreatingReleasesTopic"> & {
	hasInspectionChoice?: boolean
	hasSkillChoice?: boolean
	hasReleasesTopicChoice?: boolean
}) {
	const [isOpen, setIsOpen] = useState(false)
	const triggerRef = useRef<ComponentRef<typeof View>>(null)
	return (
		<View>
			<Button ref={triggerRef} accessibilityLabel="Open the choice" onPress={() => setIsOpen(true)}>
				<Text>{props.topicId ? "Edit topic" : "New Topic"}</Text>
			</Button>
			{isOpen && (
				<TopicEditorChoiceSheet
					{...props}
					onChooseTopicForm={() => setIsOpen(false)}
					onChooseSkill={hasSkillChoice ? () => setIsOpen(false) : undefined}
					onChooseReleasesTopic={hasReleasesTopicChoice ? () => setIsOpen(false) : undefined}
					onChooseInspection={hasInspectionChoice ? () => setIsOpen(false) : undefined}
					onClose={() => setIsOpen(false)}
				/>
			)}
		</View>
	)
}
