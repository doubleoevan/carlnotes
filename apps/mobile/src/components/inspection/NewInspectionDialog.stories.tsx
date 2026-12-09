import {
	NEW_INSPECTION_STORY_REQUESTS,
	NEW_INSPECTION_STORY_STATES,
	NEW_INSPECTION_STORY_TEAM,
} from "@carlnotes/core/lib/newInspectionStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { type ComponentProps, useState } from "react"
import { View } from "react-native"
import { Button } from "@/components/primitives/button"
import { Text } from "@/components/primitives/text"
import { NewInspectionDialog } from "./NewInspectionDialog"

// the dialog empty, over the limit with its workspaces table, with workspaces picked and their estimate, the schedule,
// and the visibility, each refusal shown in place, and from a team page's chooser, each opened from a trigger. its
// requests answer at once and reach no api
const meta = {
	title: "Inspection/NewInspectionDialog",
	component: DialogExample,
	parameters: { webReference: "apps/web/src/components/inspection/NewInspectionDialog.tsx, as a native bottom sheet" },
} satisfies Meta<typeof DialogExample>
export default meta
type Story = StoryObj<typeof meta>
export const Empty: Story = { args: {} }
export const QualityPublic: Story = { args: { initialState: NEW_INSPECTION_STORY_STATES.qualityPublic } }
export const QualityConversion: Story = { args: { initialState: NEW_INSPECTION_STORY_STATES.qualityConversion } }
export const OverSizeLimit: Story = { args: { initialState: NEW_INSPECTION_STORY_STATES.overSizeLimit } }
export const ModulesPicked: Story = { args: { initialState: NEW_INSPECTION_STORY_STATES.modulesPicked } }
export const Paused: Story = { args: { initialState: NEW_INSPECTION_STORY_STATES.paused } }
export const OverRepositoryLimit: Story = { args: { initialState: NEW_INSPECTION_STORY_STATES.overRepositoryLimit } }
export const Short: Story = { args: { initialState: NEW_INSPECTION_STORY_STATES.short } }
export const FromTeam: Story = { args: { initialTeam: NEW_INSPECTION_STORY_TEAM } }

// mount the sheet from a persistent trigger, so closing it returns focus there
function DialogExample(props: Pick<ComponentProps<typeof NewInspectionDialog>, "initialState" | "initialTeam">) {
	const [isOpen, setIsOpen] = useState(false)
	return (
		<View>
			<Button accessibilityLabel="Open the new inspection dialog" onPress={() => setIsOpen(true)}>
				<Text>Inspection</Text>
			</Button>
			{isOpen && (
				<NewInspectionDialog
					{...props}
					requests={NEW_INSPECTION_STORY_REQUESTS}
					onCreated={() => setIsOpen(false)}
					onClose={() => setIsOpen(false)}
				/>
			)}
		</View>
	)
}
