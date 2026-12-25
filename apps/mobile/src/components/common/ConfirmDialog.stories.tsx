// the platform's confirmation alert, opened by a press: deleting a Topic
import type { Meta, StoryObj } from "@storybook/react-native"
import { fn } from "storybook/test"
import { Button } from "@/components/primitives/button"
import { Text } from "@/components/primitives/text"
import { showConfirmAlert } from "./ConfirmDialog"

// a button that opens the alert with the story's copy
function ConfirmAlertButton(props: Parameters<typeof showConfirmAlert>[0]) {
	return (
		<Button accessibilityLabel="Open the alert" onPress={() => showConfirmAlert(props)}>
			<Text>Open the alert</Text>
		</Button>
	)
}

const meta: Meta<typeof ConfirmAlertButton> = {
	title: "Common/ConfirmDialog",
	component: ConfirmAlertButton,
	parameters: { webReference: "apps/web/src/components/common/ConfirmDialog.tsx" },
	args: {
		title: "Delete this topic?",
		children: "'LLM tooling' and its 42 findings and 6 scans go with it.",
		confirmLabel: "Delete topic",
		cancelLabel: "Keep it",
		onConfirm: fn(async () => {}),
		onClose: fn(),
	},
}
export default meta
type Story = StoryObj<typeof meta>

// deleting a topic, the most common confirmation
export const DeleteTopic: Story = {}
