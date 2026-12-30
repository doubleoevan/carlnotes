import {
	type SpeechPlaybackButtonOptions,
	toSpeechPlaybackButtonLabel,
	useSpeechPlaybackButton,
} from "@carlnotes/core/hooks/useSpeechPlaybackButton"
import type { SpokenAnswerState } from "@carlnotes/core/stores/spokenAnswerQueue"
import { Pause, Play, RotateCcw } from "lucide-react-native"
import { View } from "react-native"
import { ThemedSpinner } from "@/components/common/ThemedSpinner"
import { Icon } from "@/components/primitives/icon"
import { ChatMessageAction } from "./ChatMessageParts"

/**
 * Plays a chat reply, Topic scan note or Topic finding note.
 */
export function SpeechPlaybackButton(speechPlaybackButtonOptions: SpeechPlaybackButtonOptions) {
	const { spokenAnswerState, toggleSpokenAnswer, handleReplay } = useSpeechPlaybackButton(speechPlaybackButtonOptions)
	return (
		<SpeechPlaybackControl
			spokenAnswerState={spokenAnswerState}
			topicNoteLabel={speechPlaybackButtonOptions.topicNoteLabel}
			onToggle={toggleSpokenAnswer}
			onReplay={handleReplay}
		/>
	)
}

/**
 * Shows the current playback action with a touch target around the compact icon.
 */
export function SpeechPlaybackControl({
	spokenAnswerState,
	topicNoteLabel,
	onToggle,
	onReplay,
}: {
	spokenAnswerState: SpokenAnswerState
	topicNoteLabel?: SpeechPlaybackButtonOptions["topicNoteLabel"]
	onToggle: () => void
	onReplay: () => void
}) {
	return (
		<View className="flex-row items-center gap-2">
			<ChatMessageAction
				accessibilityLabel={toSpeechPlaybackButtonLabel(spokenAnswerState, topicNoteLabel)}
				onPress={onToggle}
			>
				{spokenAnswerState === "loading" ? (
					<ThemedSpinner color="primary" />
				) : (
					<Icon
						as={spokenAnswerState === "playing" ? Pause : Play}
						className="size-3.5 text-primary"
						fill="currentColor"
					/>
				)}
			</ChatMessageAction>
			{spokenAnswerState === "playing" && (
				<ChatMessageAction
					accessibilityLabel={toSpeechPlaybackButtonLabel("replay", topicNoteLabel)}
					onPress={onReplay}
				>
					<Icon as={RotateCcw} className="size-3.5 text-primary" />
				</ChatMessageAction>
			)}
		</View>
	)
}
