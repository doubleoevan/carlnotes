import {
	type SpeechPlaybackButtonOptions,
	toSpeechPlaybackButtonLabel,
	useSpeechPlaybackButton,
} from "@carlnotes/core/hooks/useSpeechPlaybackButton"
import { LoaderCircle, Pause, Play, RotateCcw } from "lucide-react"
import { IconButton } from "@/components/common/IconButton"

/**
 * Plays a chat reply, Topic scan note or Topic finding note.
 */
export function SpeechPlaybackButton(speechPlaybackButtonOptions: SpeechPlaybackButtonOptions) {
	// keep a compact, filled icon inside the same tap target across states
	const { spokenAnswerState, toggleSpokenAnswer, handleReplay } = useSpeechPlaybackButton(speechPlaybackButtonOptions)
	const { topicNoteLabel } = speechPlaybackButtonOptions
	const buttonClassName = "text-primary hover:text-link grid size-6 shrink-0 place-items-center rounded-md"
	const PlaybackIcon = spokenAnswerState === "playing" ? Pause : Play
	return (
		<span className="inline-flex shrink-0 items-center">
			<IconButton
				tooltip={toSpeechPlaybackButtonLabel(spokenAnswerState, topicNoteLabel, true)}
				ariaLabel={toSpeechPlaybackButtonLabel(spokenAnswerState, topicNoteLabel)}
				onClick={toggleSpokenAnswer}
				className={buttonClassName}
			>
				{spokenAnswerState === "loading" ? (
					<LoaderCircle className="size-3.5 animate-spin" />
				) : (
					<PlaybackIcon className="size-3.5 -translate-y-[0.5px] fill-current" />
				)}
			</IconButton>
			{spokenAnswerState === "playing" && (
				<IconButton
					tooltip={toSpeechPlaybackButtonLabel("replay", topicNoteLabel, true)}
					ariaLabel={toSpeechPlaybackButtonLabel("replay", topicNoteLabel)}
					onClick={handleReplay}
					className={buttonClassName}
				>
					<RotateCcw className="size-3.5 -translate-x-px" />
				</IconButton>
			)}
		</span>
	)
}
