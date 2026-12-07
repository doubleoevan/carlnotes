import {
	FIX_PROMPT_EXPORT_STORY_REQUESTS,
	FIX_PROMPT_EXPORT_STORY_STATES,
	FIX_PROMPT_EXPORT_STORY_SUBJECT,
} from "@carlnotes/core/lib/fixPromptDialogStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { type ComponentProps, type ComponentRef, useRef, useState } from "react"
import { View } from "react-native"
import { Button } from "@/components/primitives/button"
import { Text } from "@/components/primitives/text"
import { FixPromptExportDialog } from "./FixPromptDialog"

// the export sheet in each state, each opened from a trigger: the read as it opens, the read under way, a read that
// failed, two issues, and none. its read returns at once and reaches no api
const meta = {
	title: "Inspection/FixPromptExportDialog",
	component: DialogExample,
	parameters: { webReference: "apps/web/src/components/inspection/FixPromptDialog.tsx, as a native bottom sheet" },
} satisfies Meta<typeof DialogExample>
export default meta
type Story = StoryObj<typeof meta>

// the sheet opened on the read, and in each state
export const OpensOnExport: Story = { args: {} }
export const Loading: Story = { args: { initialState: FIX_PROMPT_EXPORT_STORY_STATES.loading } }
export const Unreadable: Story = { args: { initialState: FIX_PROMPT_EXPORT_STORY_STATES.unreadable } }
export const Ready: Story = { args: { initialState: FIX_PROMPT_EXPORT_STORY_STATES.ready } }
export const Empty: Story = { args: { initialState: FIX_PROMPT_EXPORT_STORY_STATES.empty } }

// mount the sheet from a persistent trigger, so closing it returns focus there
function DialogExample(props: Pick<ComponentProps<typeof FixPromptExportDialog>, "initialState">) {
	const [isOpen, setIsOpen] = useState(false)
	const triggerRef = useRef<ComponentRef<typeof View>>(null)
	return (
		<View>
			<Button ref={triggerRef} accessibilityLabel="Open the export prompt dialog" onPress={() => setIsOpen(true)}>
				<Text>Export prompt</Text>
			</Button>
			{isOpen && (
				<FixPromptExportDialog
					{...props}
					{...FIX_PROMPT_EXPORT_STORY_SUBJECT}
					requests={FIX_PROMPT_EXPORT_STORY_REQUESTS}
					triggerRef={triggerRef}
					onClose={() => setIsOpen(false)}
				/>
			)}
		</View>
	)
}
