import type { Meta, StoryObj } from "@storybook/react-native"
import { SpeechPlaybackControl } from "./SpeechPlaybackButton"

// the component fixture and preview layout
const meta: Meta<typeof SpeechPlaybackControl> = {
	title: "Chat/SpeechPlaybackButton",
	component: SpeechPlaybackControl,
	args: { spokenAnswerState: "idle", onToggle: () => {}, onReplay: () => {} },
	parameters: { webReference: "apps/web/src/components/chat/SpeechPlaybackButton.tsx" },
}
export default meta
type Story = StoryObj<typeof meta>
// rendered component states
export const Idle: Story = {}
export const Loading: Story = { args: { spokenAnswerState: "loading" } }
export const Playing: Story = { args: { spokenAnswerState: "playing" } }
export const Paused: Story = { args: { spokenAnswerState: "paused" } }
