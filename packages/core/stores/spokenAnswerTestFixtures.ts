import type { SpokenPartAudio } from "@carlnotes/client/voiceClient"
import type { SpokenPartPlayCallbacks } from "../lib/spokenAnswerPlayer"
import type { SpokenAnswerEnd } from "./spokenAnswerQueue"
import { clearSpokenAnswers, registerSpokenAnswerPlayer, subscribeToSpokenAnswerEnd } from "./spokenAnswerStore"

// tests can deliver platform events after a pause or replacement
type FakeSpokenAnswerPlayer = {
	playedAudio: SpokenPartAudio[]
	playCallbacks: SpokenPartPlayCallbacks[]
	playRejections: ((error: Error) => void)[]
	speakerTitles: string[]
	// count playback control calls
	pauseCount: number
	resumeCount: number
	stopCount: number
}

// the calls that undo a test's fake player and stubbed fetch
const cleanups: (() => void)[] = []

/** Releases the player and restores the original fetch after each test. */
export function resetSpokenAnswerTest(): void {
	clearSpokenAnswers()
	for (const cleanup of cleanups.splice(0)) {
		cleanup()
	}
}

// register a fake player with the store. each play stays pending until the test rejects it
export function registerFakeSpokenAnswerPlayer(): FakeSpokenAnswerPlayer {
	const fakeSpokenAnswerPlayer: FakeSpokenAnswerPlayer = {
		playedAudio: [],
		playCallbacks: [],
		playRejections: [],
		speakerTitles: [],
		pauseCount: 0,
		resumeCount: 0,
		stopCount: 0,
	}
	cleanups.push(
		registerSpokenAnswerPlayer({
			unlock: () => {},
			pause: () => {
				fakeSpokenAnswerPlayer.pauseCount += 1
			},
			resume: async () => {
				fakeSpokenAnswerPlayer.resumeCount += 1
				reportLatestPlay(fakeSpokenAnswerPlayer, "onPlaying")
			},
			play: (audio, callbacks) => {
				fakeSpokenAnswerPlayer.playedAudio.push(audio)
				fakeSpokenAnswerPlayer.playCallbacks.push(callbacks)
				return new Promise<void>((_, reject) => fakeSpokenAnswerPlayer.playRejections.push(reject))
			},
			showSpeaker: (metadata) => {
				fakeSpokenAnswerPlayer.speakerTitles.push(metadata.title)
			},
			stop: () => {
				fakeSpokenAnswerPlayer.stopCount += 1
			},
		}),
	)
	return fakeSpokenAnswerPlayer
}

// report the latest play's start, end, or system pause, as the platform's player does
export function reportLatestPlay(
	fakeSpokenAnswerPlayer: FakeSpokenAnswerPlayer,
	report: keyof SpokenPartPlayCallbacks,
): void {
	fakeSpokenAnswerPlayer.playCallbacks.at(-1)?.[report]()
}

// stub the speech route with a status per spoken part's text, 200 by default, and return the texts and the speakers it
// was asked for. a 200 returns audio of the given size in bytes
export function stubSpeechRoute(
	statusByText: Record<string, number>,
	audioByteCount = 4,
): { fetchedTexts: string[]; fetchedSpeakers: string[] } {
	// the stub reads the spoken part's text and speaker from the body and returns its status
	const fetchedTexts: string[] = []
	const fetchedSpeakers: string[] = []
	const originalFetch = globalThis.fetch
	globalThis.fetch = (async (_url: string, init: RequestInit) => {
		const { text, speaker } = JSON.parse(String(init.body)) as { text: string; speaker: string }
		fetchedTexts.push(text)
		fetchedSpeakers.push(speaker)

		// a 200 returns the audio, and any other status returns no body
		const status = statusByText[text] ?? 200
		return status === 200 ? new Response(new Uint8Array(audioByteCount)) : new Response(null, { status })
	}) as unknown as typeof fetch
	cleanups.push(() => {
		globalThis.fetch = originalFetch
	})
	return { fetchedTexts, fetchedSpeakers }
}

// record completion separately from an explicit pause or interruption
export function collectSpokenAnswerEnds(): SpokenAnswerEnd[] {
	const spokenAnswerEnds: SpokenAnswerEnd[] = []
	cleanups.push(subscribeToSpokenAnswerEnd((end) => spokenAnswerEnds.push(end)))
	return spokenAnswerEnds
}
