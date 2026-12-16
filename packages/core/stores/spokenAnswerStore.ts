// one active or paused passage across chat, Topic scan notes and Topic finding notes

import type { SpokenPartAudio } from "@carlnotes/client/voiceClient"
import { useSyncExternalStore } from "react"
import type { SpokenAnswerPlayerAdapter } from "../lib/spokenAnswerPlayer"
import { pausePodcastEpisode, refreshPodcastEpisodeMediaSession } from "./podcastEpisodePlayerStore"
import {
	type SpokenAnswerEnd,
	type SpokenAnswerOptions,
	type SpokenAnswerQueue,
	type SpokenAnswerSpeaker,
	type SpokenAnswerState,
	toNextSpokenPartAction,
	toSpokenAnswerQueue,
	toSpokenAnswerSpeakerMetadata,
} from "./spokenAnswerQueue"
import { cancelPendingSpokenAudio, clearSpokenAudioCache, loadSpokenPartAudio } from "./spokenAudioCache"
import { toEventListeners, toStoreListeners } from "./storeListeners"

// the registered player, the current queue, and the store's listeners
let spokenAnswerPlayer: SpokenAnswerPlayerAdapter | null = null
let spokenAnswer: SpokenAnswerQueue | null = null
const { publish, subscribe } = toStoreListeners()

// ignore late parts from stopped streams until explicit replay
const stoppedSpokenAnswerKeys = new Set<string>()

// whether a composer is recording or waiting for its transcript, which an auto-played reply reads
let isRecordingActive = false

// completion can reopen listen mode, while a pause cannot
const spokenAnswerEndListeners = toEventListeners<SpokenAnswerEnd>()

// a count of the spoken parts asked to play, so a player's report from an earlier spoken part is ignored
let spokenPartPlayCount = 0

/** Subscribes only to playback changes for this passage. */
export function useSpokenAnswerState(spokenAnswerKey: string): SpokenAnswerState {
	// the primitive snapshot keeps other rows from rerendering
	const getSpokenAnswerState = (): SpokenAnswerState => toSpokenAnswerState(spokenAnswerKey)
	return useSyncExternalStore(subscribe, getSpokenAnswerState, getSpokenAnswerState)
}

/** Reads playback state outside React. */
export function toSpokenAnswerState(spokenAnswerKey: string): SpokenAnswerState {
	return spokenAnswer?.spokenAnswerKey === spokenAnswerKey ? spokenAnswer.state : "idle"
}

/** Registers one platform player and returns its cleanup. */
export function registerSpokenAnswerPlayer(player: SpokenAnswerPlayerAdapter): () => void {
	spokenAnswerPlayer = player

	// return the call that stops the answer and removes this player, unless a newer player replaced it
	return () => {
		if (spokenAnswerPlayer === player) {
			stopSpokenAnswer()
			spokenAnswerPlayer = null
		}
	}
}

/** Uses the tap to unlock later browser audio. */
export function unlockSpokenAnswer(): void {
	spokenAnswerPlayer?.unlock()
}

/** Releases the previous account’s audio and pending requests. */
export function clearSpokenAnswers(): void {
	stopSpokenAnswer()
	stoppedSpokenAnswerKeys.clear()
	clearSpokenAudioCache()
}

/** Replaces the selection with a complete passage. */
export function speakSpokenAnswer({
	spokenAnswerKey,
	page,
	spokenParts,
	isAutoPlayed = false,
	onFirstPlaying,
	speaker = "host",
	mediaSessionMetadata,
}: Pick<SpokenAnswerQueue, "spokenAnswerKey" | "page" | "spokenParts" | "onFirstPlaying"> &
	SpokenAnswerSpeaker & {
		isAutoPlayed?: boolean
	}): void {
	stopSpokenAnswer()
	// a play tap on a stopped reply speaks it again
	stoppedSpokenAnswerKeys.delete(spokenAnswerKey)
	// a link-only reply still releases listen mode
	if (spokenParts.length === 0) {
		onFirstPlaying?.(null)
		if (isAutoPlayed) {
			spokenAnswerEndListeners.announce({ spokenAnswerKey, isPlayedToEnd: true, isAutoPlayed })
		}
		return
	}

	// a complete passage has no more parts arriving from a stream
	startSpokenAnswer({
		spokenAnswerKey,
		page,
		speaker,
		mediaSessionMetadata,
		spokenParts,
		isComplete: true,
		isAutoPlayed,
		onFirstPlaying,
	})
}

/** Starts a streaming reply on its first part and queues the rest in order. */
export function appendSpokenAnswerPart({
	spokenAnswerKey,
	page,
	text,
	onFirstPlaying,
	speaker = "host",
	mediaSessionMetadata,
}: Pick<SpokenAnswerQueue, "spokenAnswerKey" | "page" | "onFirstPlaying"> &
	SpokenAnswerSpeaker & { text: string }): void {
	// a reply stopped while it streamed stays quiet, so its later spoken parts never start it again
	if (stoppedSpokenAnswerKeys.has(spokenAnswerKey)) {
		return
	}
	// a spoken part for another reply replaces that reply's queue. a streamed reply plays with no tap
	if (spokenAnswer?.spokenAnswerKey !== spokenAnswerKey) {
		stopSpokenAnswer()
		startSpokenAnswer({
			spokenAnswerKey,
			page,
			speaker,
			mediaSessionMetadata,
			spokenParts: [],
			isComplete: false,
			isAutoPlayed: true,
			onFirstPlaying,
		})
	}

	// nothing to append without a queue or with no words
	if (!spokenAnswer || text === "") {
		return
	}

	// a stream can append during a pause without starting another request
	spokenAnswer.spokenParts.push(text)
	if (spokenAnswer.spokenPartLoadState === "waiting") {
		void playNextSpokenPart()
	} else {
		prefetchNextSpokenPart(spokenAnswer)
	}
}

/** Lets the queue finish once the last part plays. */
export function completeSpokenAnswer(spokenAnswerKey: string): void {
	// a reply that queued nothing, like a code block alone, ends as finished unless it was stopped
	if (spokenAnswer?.spokenAnswerKey !== spokenAnswerKey) {
		if (!stoppedSpokenAnswerKeys.has(spokenAnswerKey)) {
			spokenAnswerEndListeners.announce({ spokenAnswerKey, isPlayedToEnd: true, isAutoPlayed: true })
		}
		return
	}

	// a queue waiting on the stream finishes now
	spokenAnswer.isComplete = true
	if (spokenAnswer.spokenPartLoadState === "waiting") {
		void playNextSpokenPart()
	}
}

/** Starts at the first part while preserving incoming chat text and any pending prefetch. */
export function replaySpokenAnswer(spokenAnswerKey: string): void {
	const queue = spokenAnswer
	if (queue?.spokenAnswerKey !== spokenAnswerKey || queue.state !== "playing") {
		return
	}

	// Retire the old callbacks before the player reports its stop.
	spokenPartPlayCount += 1
	spokenAnswerPlayer?.stop()
	queue.spokenPartLoadState = "waiting"
	queue.nextSpokenPartIndex = 0
	void playNextSpokenPart()
}

/** Keeps the selected part and position until Resume. */
export function pauseSpokenAnswer(spokenAnswerKey: string): void {
	if (spokenAnswer?.spokenAnswerKey !== spokenAnswerKey || spokenAnswer.state === "paused") {
		return
	}

	// mark the pause before the player can report another playback event
	spokenAnswer.state = "paused"
	if (spokenAnswer.spokenPartLoadState === "loaded") {
		spokenAnswerPlayer?.pause()
	}
	publish()
}

/** Continues the paused part or starts the next one at a part boundary. */
export async function resumeSpokenAnswer(spokenAnswerKey: string): Promise<void> {
	// only the button for the paused answer can resume its audio
	const queue = spokenAnswer
	const player = spokenAnswerPlayer
	if (!player || queue?.spokenAnswerKey !== spokenAnswerKey || queue.state !== "paused") {
		return
	}

	// wait for the player to confirm playback before showing Pause again
	pausePodcastEpisode()
	queue.state = "loading"
	publish()
	// resume loading according to the pending part
	if (queue.spokenPartLoadState === "waiting") {
		void playNextSpokenPart()
		return
	}
	if (queue.spokenPartLoadState === "fetching") {
		return
	}

	// a rejected resume can only end this part of this answer
	const playCount = spokenPartPlayCount
	try {
		await player.resume()
	} catch {
		// stop only the queue whose resume failed
		if (spokenAnswer === queue && playCount === spokenPartPlayCount) {
			stopSpokenAnswer()
		}
	}
}

/** Ends speech and restores the podcast’s lock screen controls. */
export function stopSpokenAnswer({ isMediaSessionPause = false }: { isMediaSessionPause?: boolean } = {}): void {
	if (!spokenAnswer) {
		return
	}
	// remember the stopped reply, so the spoken parts its stream still sends stay quiet
	if (!spokenAnswer.isComplete) {
		stoppedSpokenAnswerKeys.add(spokenAnswer.spokenAnswerKey)
	}
	endSpokenAnswer({ isPlayedToEnd: false, isMediaSessionPause })
}

/** Silences one stream even if its first part has yet to arrive. */
export function stopSpokenAnswerKey(spokenAnswerKey: string): void {
	stoppedSpokenAnswerKeys.add(spokenAnswerKey)
	if (spokenAnswer?.spokenAnswerKey === spokenAnswerKey) {
		stopSpokenAnswer()
		return
	}

	// a reply stopped before its queue started still ends, as a stop
	spokenAnswerEndListeners.announce({ spokenAnswerKey, isPlayedToEnd: false, isAutoPlayed: true })
}

/** Tracks microphone input through transcription. */
export function setIsVoiceRecordingActive(isActive: boolean): void {
	isRecordingActive = isActive
}

/** Holds back automatic playback during microphone capture and transcription. */
export function isVoiceRecordingActive(): boolean {
	return isRecordingActive
}

/** Reports completion and interruption to listeners. */
export function subscribeToSpokenAnswerEnd(listener: (spokenAnswerEnd: SpokenAnswerEnd) => void): () => void {
	return spokenAnswerEndListeners.subscribe(listener)
}

// start a reply's queue, pause the podcast episode so carl never speaks over it, and play the first spoken part
function startSpokenAnswer(options: SpokenAnswerOptions): void {
	spokenAnswer = toSpokenAnswerQueue(options)
	pausePodcastEpisode()
	void playNextSpokenPart()
}

// read the current state after an asynchronous load
function isSpokenAnswerPaused(queue: SpokenAnswerQueue): boolean {
	return queue.state === "paused"
}

// a budget or access rejection ends the selection even if it arrives during prefetch
async function loadQueuedSpokenPart(
	queue: SpokenAnswerQueue,
	spokenPartIndex: number,
): ReturnType<typeof loadSpokenPartAudio> {
	// load the part and check the current queue
	const spokenPartAudio = await loadSpokenPartAudio(queue, spokenPartIndex)
	if (
		spokenAnswer === queue &&
		typeof spokenPartAudio === "string" &&
		(queue.page.kind === "publicTopicNote" || (spokenPartAudio !== "failed" && spokenPartAudio !== "rateLimited"))
	) {
		// stop playback for the rejected request
		stopSpokenAnswer()
	}
	return spokenPartAudio
}

// prefetch only while the current part is audible
function prefetchNextSpokenPart(queue: SpokenAnswerQueue): void {
	if (queue.state === "playing" && toNextSpokenPartAction(queue) === "play") {
		void loadQueuedSpokenPart(queue, queue.nextSpokenPartIndex)
	}
}

// load and play the queue's next spoken part, wait for one still streaming, or finish the queue
async function playNextSpokenPart(): Promise<void> {
	const queue = spokenAnswer
	if (!queue || !spokenAnswerPlayer || queue.state === "paused") {
		return
	}

	// nothing to play yet. the queue waits in its loading state for the next append, or finishes
	const nextSpokenPartAction = toNextSpokenPartAction(queue)
	if (nextSpokenPartAction !== "play") {
		// finish a complete answer
		if (nextSpokenPartAction === "finish") {
			endSpokenAnswer({ isPlayedToEnd: true })
		} else {
			// wait for more parts
			queue.state = "loading"
			publish()
		}
		return
	}

	// load the spoken part's audio from the cache or the speech route
	const spokenPartIndex = queue.nextSpokenPartIndex
	queue.nextSpokenPartIndex += 1
	queue.spokenPartLoadState = "fetching"
	queue.state = "loading"
	publish()
	const spokenPartAudio = await loadQueuedSpokenPart(queue, spokenPartIndex)

	// the queue may have been stopped or replaced, or the player removed, while the audio loaded
	const player = spokenAnswerPlayer
	if (spokenAnswer !== queue || !player) {
		return
	}

	// any other spoken part the speech route did not speak is skipped, and the next one plays
	if (typeof spokenPartAudio === "string") {
		queue.spokenPartLoadState = "waiting"
		void playNextSpokenPart()
		return
	}

	// leave the fetched part in the session cache until the user resumes
	if (isSpokenAnswerPaused(queue)) {
		queue.spokenPartLoadState = "waiting"
		queue.nextSpokenPartIndex = spokenPartIndex
		return
	}

	await playLoadedSpokenPart(queue, player, spokenPartAudio)
}

// ignore late reports from a replaced queue or an earlier part
async function playLoadedSpokenPart(
	queue: SpokenAnswerQueue,
	player: SpokenAnswerPlayerAdapter,
	spokenPartAudio: SpokenPartAudio,
): Promise<void> {
	// a pause holds the same play count until this part ends
	queue.spokenPartLoadState = "loaded"
	spokenPartPlayCount += 1
	const playCount = spokenPartPlayCount
	const isCurrentSpokenPart = (): boolean => spokenAnswer === queue && playCount === spokenPartPlayCount
	try {
		await player.play(spokenPartAudio, {
			onPlaying: () => isCurrentSpokenPart() && queue.state !== "paused" && handleSpokenPartPlaying(queue),
			onEnded: () => isCurrentSpokenPart() && handleSpokenPartEnded(queue),
			onSystemPause: () => isCurrentSpokenPart() && stopSpokenAnswer({ isMediaSessionPause: true }),
		})
	} catch {
		// a failed file write leaves no audio to resume, even if the user paused during the write
		if (isCurrentSpokenPart()) {
			stopSpokenAnswer()
		}
	}
}

// only the first playing event counts toward response time
function handleSpokenPartPlaying(queue: SpokenAnswerQueue): void {
	queue.state = "playing"
	publish()

	// the first spoken part's start is what the spoken question event measures
	if (!queue.hasPlayed) {
		queue.hasPlayed = true
		queue.onFirstPlaying?.(Date.now())
	}
	spokenAnswerPlayer?.showSpeaker(toSpokenAnswerSpeakerMetadata(queue))

	prefetchNextSpokenPart(queue)
}

// a spoken part ended: play the next one, wait for it, or finish the queue
function handleSpokenPartEnded(queue: SpokenAnswerQueue): void {
	// retire the part's callbacks while the next one waits for audio or a resume
	spokenPartPlayCount += 1
	queue.spokenPartLoadState = "waiting"
	void playNextSpokenPart()
}

// release the player before completion listeners can reopen the microphone
function endSpokenAnswer({
	isPlayedToEnd,
	isMediaSessionPause = false,
}: {
	isPlayedToEnd: boolean
	isMediaSessionPause?: boolean
}): void {
	// drop the queue and stop the player first, so a listener that reopens the mic finds nothing playing
	const endedQueue = spokenAnswer
	spokenAnswer = null
	cancelPendingSpokenAudio()
	spokenPartPlayCount += 1
	spokenAnswerPlayer?.stop()
	publish()

	// a queue that ended before any spoken part played still reports once
	if (endedQueue && !endedQueue.hasPlayed) {
		endedQueue.onFirstPlaying?.(null)
	}

	// tell the end listeners which reply ended, whether the host finished it, whether it was the conversation's own, and
	// whether the lock screen paused it
	if (endedQueue) {
		const { spokenAnswerKey, isAutoPlayed } = endedQueue
		spokenAnswerEndListeners.announce({
			spokenAnswerKey,
			isPlayedToEnd,
			isAutoPlayed,
			...(isMediaSessionPause ? { isMediaSessionPause } : {}),
		})
	}

	// the stopped player dropped carl from the lock screen, and a loaded podcast episode takes it back
	refreshPodcastEpisodeMediaSession()
}
