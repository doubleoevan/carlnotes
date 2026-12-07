// playback progress for a chat reply, Topic scan note or Topic finding note

import type { PublicTopicSpeechPayload } from "@carlnotes/contracts/chat"
import type { PodcastEpisodeSpeaker } from "@carlnotes/contracts/enums"
import type { VoiceChatPage } from "@carlnotes/contracts/payloads"
import { PODCAST_EPISODE_SPEAKER_NAMES } from "@carlnotes/contracts/podcastEpisodes"
import type { SpokenAnswerSpeakerMetadata } from "../lib/spokenAnswerPlayer"

// show the current spoken part's state on every button for the same playback key
export type SpokenAnswerState = "idle" | "loading" | "playing" | "paused"

// a playback key identifies the same passage across views
export type SpokenAnswerQueue = {
	spokenAnswerKey: string
	page: VoiceChatPage | PublicTopicSpeechPayload["page"]
	// the speaker whose voice speaks the reply, and what the lock screen shows while they speak, the speaker's name
	// alone if nothing is given
	speaker: PodcastEpisodeSpeaker
	mediaSessionMetadata?: SpokenAnswerSpeakerMetadata
	// the spoken text of every spoken part appended so far
	spokenParts: string[]
	nextSpokenPartIndex: number
	// whether every spoken part is appended, so the queue finishes after the last one instead of waiting for more
	isComplete: boolean
	// distinguish a pending speech request from a part the player can resume
	spokenPartLoadState: "waiting" | "fetching" | "loaded"
	state: Exclude<SpokenAnswerState, "idle">
	// whether the queue is the conversation's own reply, played with no tap
	isAutoPlayed: boolean
	// whether a spoken part has started playing, which the end of the queue reads for the callback
	hasPlayed: boolean
	// called once, with when the first spoken part started playing, or with null if the queue ended before one did
	onFirstPlaying?: (playingAt: number | null) => void
}

// callers supply the passage and voice. The queue owns all playback progress
export type SpokenAnswerOptions = Omit<
	SpokenAnswerQueue,
	"nextSpokenPartIndex" | "spokenPartLoadState" | "state" | "hasPlayed"
>

/**
 * Initializes a queue at its first spoken part.
 */
export function toSpokenAnswerQueue(options: SpokenAnswerOptions): SpokenAnswerQueue {
	return { ...options, nextSpokenPartIndex: 0, spokenPartLoadState: "waiting", state: "loading", hasPlayed: false }
}

// how a reply ended: the reply's key, whether it played to its end instead of being stopped, whether it was the
// conversation's own reply, played with no tap, and whether the lock screen or headphones paused it
export type SpokenAnswerEnd = {
	spokenAnswerKey: string
	isPlayedToEnd: boolean
	isAutoPlayed: boolean
	isMediaSessionPause?: boolean
}

// the speaker and the lock screen a queue may name, carl and his name alone if it names neither
export type SpokenAnswerSpeaker = Partial<Pick<SpokenAnswerQueue, "speaker" | "mediaSessionMetadata">>

/**
 * Returns what the queue does next: play its next spoken part, wait for a spoken part still streaming, or finish.
 */
export function toNextSpokenPartAction(
	queue: Pick<SpokenAnswerQueue, "spokenParts" | "nextSpokenPartIndex" | "isComplete">,
): "play" | "wait" | "finish" {
	if (queue.nextSpokenPartIndex < queue.spokenParts.length) {
		return "play"
	}
	return queue.isComplete ? "finish" : "wait"
}

/**
 * Returns the spoken answer key of a chat room message, which the room's bubbles and its stream handler share.
 */
export function toChatRoomSpokenAnswerKey(chatMessageId: number): string {
	return `room-message-${chatMessageId}`
}

/**
 * Returns what the lock screen shows while a queue's host speaks: the given metadata, or the host's name alone.
 */
export function toSpokenAnswerSpeakerMetadata({
	speaker,
	mediaSessionMetadata,
}: Pick<SpokenAnswerQueue, "speaker" | "mediaSessionMetadata">): SpokenAnswerSpeakerMetadata {
	return mediaSessionMetadata ?? { title: PODCAST_EPISODE_SPEAKER_NAMES[speaker] }
}
