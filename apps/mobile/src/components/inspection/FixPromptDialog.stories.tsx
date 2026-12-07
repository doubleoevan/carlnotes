import {
	FIX_PROMPT_STORY_REQUESTS,
	FIX_PROMPT_STORY_STATES,
	FIX_PROMPT_STORY_SUBJECT,
	FIX_PROMPT_STORY_TABS,
} from "@carlnotes/core/lib/fixPromptDialogStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { type ComponentProps, type ComponentRef, useRef, useState } from "react"
import { View } from "react-native"
import { Button } from "@/components/primitives/button"
import { Text } from "@/components/primitives/text"
import { FixPromptDialog } from "./FixPromptDialog"

// the dialog in each state, each opened from a trigger: the read as it opens, the read under way, a read that failed,
// the Fix Prompt with and without model lines, and a second tab. its read returns at once and reaches no api
const meta = {
	title: "Inspection/FixPromptDialog",
	component: DialogExample,
	parameters: { webReference: "apps/web/src/components/inspection/FixPromptDialog.tsx, as a native bottom sheet" },
} satisfies Meta<typeof DialogExample>
export default meta
type Story = StoryObj<typeof meta>

// the dialog opened on the read, in each state, and with a second tab
export const OpensOnFixPrompt: Story = { args: {} }
export const Loading: Story = { args: { initialState: FIX_PROMPT_STORY_STATES.loading } }
export const Unreadable: Story = { args: { initialState: FIX_PROMPT_STORY_STATES.unreadable } }
export const Ready: Story = { args: { initialState: FIX_PROMPT_STORY_STATES.ready } }
export const ReadyWithoutModelLines: Story = { args: { initialState: FIX_PROMPT_STORY_STATES.readyWithoutModelLines } }
export const SecondTab: Story = { args: { initialState: FIX_PROMPT_STORY_STATES.ready, tabs: FIX_PROMPT_STORY_TABS } }

// mount the sheet from a persistent trigger, so closing it returns focus there
function DialogExample(props: Pick<ComponentProps<typeof FixPromptDialog>, "initialState" | "tabs">) {
	const [isOpen, setIsOpen] = useState(false)
	const triggerRef = useRef<ComponentRef<typeof View>>(null)
	return (
		<View>
			<Button ref={triggerRef} accessibilityLabel="Open the fix prompt dialog" onPress={() => setIsOpen(true)}>
				<Text>Fix prompt</Text>
			</Button>
			{isOpen && (
				<FixPromptDialog
					{...props}
					{...FIX_PROMPT_STORY_SUBJECT}
					requests={FIX_PROMPT_STORY_REQUESTS}
					triggerRef={triggerRef}
					onClose={() => setIsOpen(false)}
				/>
			)}
		</View>
	)
}
