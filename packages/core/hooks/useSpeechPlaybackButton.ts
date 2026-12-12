import { sendSpokenEvent } from "@carlnotes/client/voiceClient"
import type { PodcastEpisodeSpeaker } from "@carlnotes/contracts/enums"
import { toSpokenParts } from "@carlnotes/contracts/spokenText"
import { TOPIC_POST_LABELS } from "../lib/topicPosts"
import type { SpokenAnswerQueue, SpokenAnswerState } from "../stores/spokenAnswerQueue"
import {
	pauseSpokenAnswer,
	replaySpokenAnswer,
	resumeSpokenAnswer,
	speakSpokenAnswer,
	unlockSpokenAnswer,
	useSpokenAnswerState,
} from "../stores/spokenAnswerStore"

// shared playback input for chat replies, Topic scan notes and Topic finding notes
export type SpeechPlaybackButtonOptions = {
	spokenAnswerKey: string
	page: SpokenAnswerQueue["page"]
	// only the selected passage goes to the speech service
	text: string
	// a reply from Vienna keeps her voice on replay
	speaker?: PodcastEpisodeSpeaker
	// identify the Topic or Topic Finding in the accessible label without speaking its title
	topicNoteLabel?: { kind: "topicScanNote" | "topicFindingNote" | "carlsTake"; topicNoteTitle: string }
}

/**
 * Names the action and identifies the passage for assistive technology.
 */
export function toSpeechPlaybackButtonLabel(
	state: SpokenAnswerState | "replay",
	topicNoteLabel?: SpeechPlaybackButtonOptions["topicNoteLabel"],
	isTooltip = false,
): string {
	const action = { idle: "Play", loading: "Pause", playing: "Pause", paused: "Resume", replay: "Replay" }[state]
	if (!topicNoteLabel) {
		return `${action} message`
	}

	// Keep the visible tooltip short and name the specific note for screen readers.
	const subject = {
		topicScanNote: "summary",
		topicFindingNote: "explanation",
		carlsTake: TOPIC_POST_LABELS.carlsTake,
	}[topicNoteLabel.kind]
	const label = `${action} ${subject}`
	return isTooltip ? label : `${label} for ${topicNoteLabel.topicNoteTitle}`
}

/**
 * Plays text on the first tap and keeps the player's position across pauses.
 */
export function useSpeechPlaybackButton({
	spokenAnswerKey,
	page,
	text,
	speaker = "host",
	topicNoteLabel,
}: SpeechPlaybackButtonOptions): {
	spokenAnswerState: SpokenAnswerState
	toggleSpokenAnswer: () => void
	handleReplay: () => void
} {
	const spokenAnswerState = useSpokenAnswerState(spokenAnswerKey)

	// pause a pending part or the audio currently playing
	function toggleSpokenAnswer(): void {
		if (spokenAnswerState === "playing" || spokenAnswerState === "loading") {
			pauseSpokenAnswer(spokenAnswerKey)
			return
		}
		// resume a paused answer where it stopped
		if (spokenAnswerState === "paused") {
			void resumeSpokenAnswer(spokenAnswerKey)
			return
		}

		// play from the start
		unlockSpokenAnswer()
		speakSpokenAnswer({ spokenAnswerKey, page, speaker, spokenParts: toSpokenParts(text) })
		if (!topicNoteLabel && page.kind !== "publicTopicNote") {
			sendSpokenEvent({ page, event: { kind: "answer_played" } })
		}
	}
	return { spokenAnswerState, toggleSpokenAnswer, handleReplay: () => replaySpokenAnswer(spokenAnswerKey) }
}
