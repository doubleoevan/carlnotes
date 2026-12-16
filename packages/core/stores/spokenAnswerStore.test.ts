// the spoken answer queue: what it does next, how a failed spoken part, a prefetch, and the audio cache behave, how its
// end is announced, and how a stop keeps a streaming reply quiet
import { afterEach, expect, test } from "bun:test"
import type { VoiceChatPage } from "@carlnotes/contracts/payloads"
import { toNextSpokenPartAction } from "./spokenAnswerQueue"
import {
	appendSpokenAnswerPart,
	clearSpokenAnswers,
	completeSpokenAnswer,
	pauseSpokenAnswer,
	resumeSpokenAnswer,
	speakSpokenAnswer,
	stopSpokenAnswer,
	stopSpokenAnswerKey,
	toSpokenAnswerState,
} from "./spokenAnswerStore"
import {
	collectSpokenAnswerEnds,
	registerFakeSpokenAnswerPlayer,
	reportLatestPlay,
	resetSpokenAnswerTest,
	stubSpeechRoute,
} from "./spokenAnswerTestFixtures"
import { flushSpokenAnswerQueue } from "./voiceTestFixtures"

// the page every queue in these tests speaks on
const page: VoiceChatPage = { kind: "room", topicId: null, teamId: "team-a" }

afterEach(resetSpokenAnswerTest)

test("pausing a stream preserves the current part and waits to fetch later words", async () => {
	// start the first part and pause before the second arrives
	const player = registerFakeSpokenAnswerPlayer()
	const { fetchedTexts } = stubSpeechRoute({})
	const spokenAnswerEnds = collectSpokenAnswerEnds()
	// start the streaming answer
	appendSpokenAnswerPart({ spokenAnswerKey: "stream", page, text: "First." })
	await flushSpokenAnswerQueue()
	reportLatestPlay(player, "onPlaying")
	// finish the stream while paused
	pauseSpokenAnswer("stream")
	appendSpokenAnswerPart({ spokenAnswerKey: "stream", page, text: "Second." })
	completeSpokenAnswer("stream")
	// check the paused state and pending completion
	expect(toSpokenAnswerState("stream")).toBe("paused")
	expect(player.pauseCount).toBe(1)
	expect(fetchedTexts).toEqual(["First."])
	expect(spokenAnswerEnds).toHaveLength(0)

	// resume the existing audio and play the remaining words once
	await resumeSpokenAnswer("stream")
	expect(player.resumeCount).toBe(1)
	expect(player.playedAudio).toHaveLength(1)
	expect(toSpokenAnswerState("stream")).toBe("playing")
	// finish the resumed part
	reportLatestPlay(player, "onEnded")
	await flushSpokenAnswerQueue()
	expect(fetchedTexts).toEqual(["First.", "Second."])
	// check completion after the last part
	reportLatestPlay(player, "onEnded")
	expect(spokenAnswerEnds).toEqual([{ spokenAnswerKey: "stream", isAutoPlayed: true, isPlayedToEnd: true }])
})

test("pausing during a fetch holds the audio and resuming uses the same request", async () => {
	// pause immediately, before the speech request settles
	const player = registerFakeSpokenAnswerPlayer()
	const { fetchedTexts } = stubSpeechRoute({})
	speakSpokenAnswer({ spokenAnswerKey: "summary", page, spokenParts: ["One."] })
	pauseSpokenAnswer("summary")
	await flushSpokenAnswerQueue()
	expect(player.playedAudio).toHaveLength(0)
	expect(toSpokenAnswerState("summary")).toBe("paused")

	// start the buffered part without resuming the previous source
	await resumeSpokenAnswer("summary")
	await flushSpokenAnswerQueue()
	expect(player.playedAudio).toHaveLength(1)
	expect(player.resumeCount).toBe(0)
	expect(fetchedTexts).toEqual(["One."])
})

test("a file write rejected while paused releases the selection", async () => {
	// a failed write leaves no file for the native player to resume
	const player = registerFakeSpokenAnswerPlayer()
	stubSpeechRoute({})
	// start reading the written answer
	speakSpokenAnswer({ spokenAnswerKey: "write", page, spokenParts: ["One."] })
	await flushSpokenAnswerQueue()
	// reject playback after pausing
	pauseSpokenAnswer("write")
	player.playRejections[0]?.(new Error("No space left"))
	await flushSpokenAnswerQueue()
	expect(toSpokenAnswerState("write")).toBe("idle")
	// try to resume the answer
	await resumeSpokenAnswer("write")
	expect(player.resumeCount).toBe(0)
})

test("a denied prefetch ends the queue without repeating the request at the boundary", async () => {
	const player = registerFakeSpokenAnswerPlayer()
	const { fetchedTexts } = stubSpeechRoute({ "Denied.": 403 })
	speakSpokenAnswer({ spokenAnswerKey: "private", page, spokenParts: ["First.", "Denied.", "Last."] })
	await flushSpokenAnswerQueue()

	// a late player event cannot start the rejected part
	reportLatestPlay(player, "onPlaying")
	await flushSpokenAnswerQueue()
	expect(toSpokenAnswerState("private")).toBe("idle")
	reportLatestPlay(player, "onEnded")
	await flushSpokenAnswerQueue()
	expect(fetchedTexts).toEqual(["First.", "Denied."])
})

test("a part ending at pause waits at the boundary and a replacement retires the paused answer", async () => {
	// simulate the final playback event arriving after the pause
	const player = registerFakeSpokenAnswerPlayer()
	stubSpeechRoute({})
	speakSpokenAnswer({ spokenAnswerKey: "summary", page, spokenParts: ["One.", "Two."] })
	await flushSpokenAnswerQueue()
	// pause during playback
	reportLatestPlay(player, "onPlaying")
	pauseSpokenAnswer("summary")
	// deliver the player callback while paused
	reportLatestPlay(player, "onEnded")
	await flushSpokenAnswerQueue()
	expect(player.playedAudio).toHaveLength(1)
	// check playback after resuming
	await resumeSpokenAnswer("summary")
	await flushSpokenAnswerQueue()
	expect(player.playedAudio).toHaveLength(2)

	// a different selection wins even if the first control sends a late resume
	pauseSpokenAnswer("summary")
	speakSpokenAnswer({ spokenAnswerKey: "topic-finding-note", page, spokenParts: ["Topic finding note."] })
	await resumeSpokenAnswer("summary")
	expect(toSpokenAnswerState("summary")).toBe("idle")
	expect(toSpokenAnswerState("topic-finding-note")).toBe("loading")
	expect(player.resumeCount).toBe(0)
})

// the queue plays what is appended, waits while the stream may add more, and finishes once it is complete
test("toNextSpokenPartAction plays, waits, or finishes", () => {
	expect(toNextSpokenPartAction({ spokenParts: ["a", "b"], nextSpokenPartIndex: 1, isComplete: false })).toBe("play")
	expect(toNextSpokenPartAction({ spokenParts: ["a"], nextSpokenPartIndex: 1, isComplete: false })).toBe("wait")
	expect(toNextSpokenPartAction({ spokenParts: ["a"], nextSpokenPartIndex: 1, isComplete: true })).toBe("finish")
	expect(toNextSpokenPartAction({ spokenParts: [], nextSpokenPartIndex: 0, isComplete: true })).toBe("finish")
})

// the end listeners learn which reply ended, whether carl finished it, and whether it was the conversation's own
test("subscribeToSpokenAnswerEnd tells a finished reply from a stopped one and a tapped one", async () => {
	const fakeSpokenAnswerPlayer = registerFakeSpokenAnswerPlayer()
	stubSpeechRoute({})
	const spokenAnswerEnds = collectSpokenAnswerEnds()

	// a one-spoken part reply the user plays by its button, which plays to its end
	speakSpokenAnswer({ spokenAnswerKey: "tapped", page, spokenParts: ["All of it."] })
	await flushSpokenAnswerQueue()
	reportLatestPlay(fakeSpokenAnswerPlayer, "onPlaying")
	await flushSpokenAnswerQueue()
	reportLatestPlay(fakeSpokenAnswerPlayer, "onEnded")
	await flushSpokenAnswerQueue()
	expect(spokenAnswerEnds).toEqual([{ spokenAnswerKey: "tapped", isPlayedToEnd: true, isAutoPlayed: false }])

	// the conversation's own reply, stopped partway
	speakSpokenAnswer({ spokenAnswerKey: "stopped", page, spokenParts: ["Some of it."], isAutoPlayed: true })
	await flushSpokenAnswerQueue()
	stopSpokenAnswer()
	expect(spokenAnswerEnds[1]).toEqual({ spokenAnswerKey: "stopped", isPlayedToEnd: false, isAutoPlayed: true })

	// a streamed reply that queued nothing ends as finished, and one stopped before it queued ends as a stop
	completeSpokenAnswer("quiet")
	stopSpokenAnswerKey("never")
	expect(spokenAnswerEnds.slice(2)).toEqual([
		{ spokenAnswerKey: "quiet", isPlayedToEnd: true, isAutoPlayed: true },
		{ spokenAnswerKey: "never", isPlayedToEnd: false, isAutoPlayed: true },
	])

	// a stopped stream completing announces nothing more, and the conversation's reply with nothing to say finishes
	completeSpokenAnswer("never")
	speakSpokenAnswer({ spokenAnswerKey: "codeOnly", page, spokenParts: [], isAutoPlayed: true })
	expect(spokenAnswerEnds.slice(4)).toEqual([{ spokenAnswerKey: "codeOnly", isPlayedToEnd: true, isAutoPlayed: true }])
})

// a failed spoken part is skipped and the next one plays, and a spent budget stops the queue
test("a failed spoken part is skipped and a spent budget stops the queue", async () => {
	const fakeSpokenAnswerPlayer = registerFakeSpokenAnswerPlayer()
	const { fetchedTexts } = stubSpeechRoute({ "Skip one.": 502, "Skip three.": 402 })
	speakSpokenAnswer({
		spokenAnswerKey: "skip",
		page,
		spokenParts: ["Skip one.", "Skip two.", "Skip three.", "Skip four."],
	})
	await flushSpokenAnswerQueue()
	expect(fetchedTexts).toEqual(["Skip one.", "Skip two."])
	expect(fakeSpokenAnswerPlayer.playedAudio).toHaveLength(1)

	// the third spoken part's 402 stops the queue, so the fourth is never asked for
	reportLatestPlay(fakeSpokenAnswerPlayer, "onPlaying")
	await flushSpokenAnswerQueue()
	reportLatestPlay(fakeSpokenAnswerPlayer, "onEnded")
	await flushSpokenAnswerQueue()
	expect(toSpokenAnswerState("skip")).toBe("idle")
	expect(fetchedTexts).toEqual(["Skip one.", "Skip two.", "Skip three."])
})

// a spoken part appended while the one before it plays is fetched at once, so carl never waits a whole speech call
test("appendSpokenAnswerPart prefetches a spoken part appended while one plays", async () => {
	const fakeSpokenAnswerPlayer = registerFakeSpokenAnswerPlayer()
	const { fetchedTexts } = stubSpeechRoute({})
	appendSpokenAnswerPart({ spokenAnswerKey: "prefetch", page, text: "Prefetch one." })
	await flushSpokenAnswerQueue()

	// the second spoken part arrives while the first plays
	reportLatestPlay(fakeSpokenAnswerPlayer, "onPlaying")
	appendSpokenAnswerPart({ spokenAnswerKey: "prefetch", page, text: "Prefetch two." })
	await flushSpokenAnswerQueue()
	expect(fetchedTexts).toEqual(["Prefetch one.", "Prefetch two."])
})

// the cache is keyed on the spoken part's text, so the same spoken part in a reply with a new key is never fetched
// again
test("a spoken part's audio is cached by its text across reply keys", async () => {
	registerFakeSpokenAnswerPlayer()
	const { fetchedTexts } = stubSpeechRoute({})
	speakSpokenAnswer({ spokenAnswerKey: "cache-a", page, spokenParts: ["Cached spoken part."] })
	await flushSpokenAnswerQueue()
	stopSpokenAnswer()

	// the replay under a new key reads the cache
	speakSpokenAnswer({ spokenAnswerKey: "cache-b", page, spokenParts: ["Cached spoken part."] })
	await flushSpokenAnswerQueue()
	expect(fetchedTexts).toEqual(["Cached spoken part."])
})

// the same words in vienna's voice are their own audio, fetched once with her speaker, and cached apart from carl's
test("a spoken part in another host's voice is fetched with its speaker and cached apart", async () => {
	registerFakeSpokenAnswerPlayer()
	const { fetchedTexts, fetchedSpeakers } = stubSpeechRoute({})

	// carl's words, then the same words in vienna's voice, then vienna's again from the cache
	speakSpokenAnswer({ spokenAnswerKey: "voice-a", page, spokenParts: ["Same words."] })
	await flushSpokenAnswerQueue()
	stopSpokenAnswer()
	speakSpokenAnswer({ spokenAnswerKey: "voice-b", page, speaker: "cohost", spokenParts: ["Same words."] })
	await flushSpokenAnswerQueue()
	stopSpokenAnswer()
	speakSpokenAnswer({ spokenAnswerKey: "voice-c", page, speaker: "cohost", spokenParts: ["Same words."] })
	await flushSpokenAnswerQueue()

	// the words were fetched once in each voice
	expect(fetchedTexts).toEqual(["Same words.", "Same words."])
	expect(fetchedSpeakers).toEqual(["host", "cohost"])
})

test("a lock screen pause is reported separately from an application stop", async () => {
	registerFakeSpokenAnswerPlayer()
	stubSpeechRoute({})
	const spokenAnswerEnds = collectSpokenAnswerEnds()

	// compare a system interruption with an application stop
	speakSpokenAnswer({ spokenAnswerKey: "paused", page, spokenParts: ["Paused part."] })
	await flushSpokenAnswerQueue()
	stopSpokenAnswer({ isMediaSessionPause: true })
	speakSpokenAnswer({ spokenAnswerKey: "stopped", page, spokenParts: ["Stopped part."] })
	await flushSpokenAnswerQueue()
	stopSpokenAnswer()
	expect(spokenAnswerEnds.map((spokenAnswerEnd) => Boolean(spokenAnswerEnd.isMediaSessionPause))).toEqual([true, false])
})

// the cache drops its oldest spoken part once it holds more than its size, so that spoken part is fetched again
test("the audio cache drops its oldest spoken part past its size", async () => {
	registerFakeSpokenAnswerPlayer()
	const { fetchedTexts } = stubSpeechRoute({}, 21_000_000)

	// two spoken parts fill the cache past its size, so the first is gone by the replay
	for (const text of ["Big one.", "Big two.", "Big one."]) {
		speakSpokenAnswer({ spokenAnswerKey: `big-${fetchedTexts.length}`, page, spokenParts: [text] })
		await flushSpokenAnswerQueue()
		stopSpokenAnswer()
	}
	expect(fetchedTexts).toEqual(["Big one.", "Big two.", "Big one."])
})

// a rejected play stops only the queue it belonged to, never the reply that replaced it
test("a rejected play leaves the queue that replaced it", async () => {
	const fakeSpokenAnswerPlayer = registerFakeSpokenAnswerPlayer()
	stubSpeechRoute({})
	speakSpokenAnswer({ spokenAnswerKey: "rejected-a", page, spokenParts: ["Rejected A."] })
	await flushSpokenAnswerQueue()

	// the second reply replaces the first, whose pending play is then rejected
	speakSpokenAnswer({ spokenAnswerKey: "rejected-b", page, spokenParts: ["Rejected B."] })
	await flushSpokenAnswerQueue()
	fakeSpokenAnswerPlayer.playRejections[0]?.(new Error("interrupted"))
	await flushSpokenAnswerQueue()
	expect(toSpokenAnswerState("rejected-b")).toBe("loading")
})

// a streaming reply stopped by the user stays quiet after another reply is played and stopped
test("a stopped streaming reply stays quiet after another reply is played and stopped", () => {
	appendSpokenAnswerPart({ spokenAnswerKey: "streaming", page, text: "Streamed one." })
	stopSpokenAnswer()

	// another reply played and stopped, then the stopped stream's next spoken part
	speakSpokenAnswer({ spokenAnswerKey: "older", page, spokenParts: ["Older."] })
	stopSpokenAnswer()
	appendSpokenAnswerPart({ spokenAnswerKey: "streaming", page, text: "Streamed two." })
	expect(toSpokenAnswerState("streaming")).toBe("idle")
})

// a reply stopped before its first spoken part stays quiet, and another reply that is playing goes on
test("stopSpokenAnswerKey quiets a reply before its queue starts and leaves another reply", () => {
	speakSpokenAnswer({ spokenAnswerKey: "other", page, spokenParts: ["Other."] })
	stopSpokenAnswerKey("unstarted")
	appendSpokenAnswerPart({ spokenAnswerKey: "unstarted", page, text: "Quiet." })
	expect(toSpokenAnswerState("unstarted")).toBe("idle")
	expect(toSpokenAnswerState("other")).toBe("loading")
})

// a stop while the reply streams keeps its later spoken parts quiet, and a play tap on the reply speaks it again
test("appendSpokenAnswerPart stays quiet after a stop until the reply is played", () => {
	appendSpokenAnswerPart({ spokenAnswerKey: "a", page, text: "First." })
	expect(toSpokenAnswerState("a")).toBe("loading")
	stopSpokenAnswer()
	appendSpokenAnswerPart({ spokenAnswerKey: "a", page, text: "Second." })
	expect(toSpokenAnswerState("a")).toBe("idle")

	// a play tap on a reply with nothing to speak reports once and stays idle, and the reply may stream again
	const playingAts: (number | null)[] = []
	speakSpokenAnswer({
		spokenAnswerKey: "a",
		page,
		spokenParts: [],
		onFirstPlaying: (playingAt) => playingAts.push(playingAt),
	})
	expect(toSpokenAnswerState("a")).toBe("idle")
	expect(playingAts).toEqual([null])
	appendSpokenAnswerPart({ spokenAnswerKey: "a", page, text: "Third." })
	expect(toSpokenAnswerState("a")).toBe("loading")
	stopSpokenAnswer()
})

// the system's pause ends the reply as a lock screen pause, a report from a spoken part that was replaced changes
// nothing, and each playing spoken part names its host on the lock screen
test("a system pause ends the reply, and a replaced spoken part's report is ignored", async () => {
	const fakeSpokenAnswerPlayer = registerFakeSpokenAnswerPlayer()
	stubSpeechRoute({})
	const spokenAnswerEnds = collectSpokenAnswerEnds()

	// vienna's reply plays and names her, then a call pauses it
	speakSpokenAnswer({ spokenAnswerKey: "called", page, speaker: "cohost", spokenParts: ["Called part."] })
	await flushSpokenAnswerQueue()
	reportLatestPlay(fakeSpokenAnswerPlayer, "onPlaying")
	expect(fakeSpokenAnswerPlayer.speakerTitles).toEqual(["Vienna"])
	const calledPlayCallbacks = fakeSpokenAnswerPlayer.playCallbacks.at(-1)
	reportLatestPlay(fakeSpokenAnswerPlayer, "onSystemPause")
	expect(spokenAnswerEnds).toEqual([
		{ spokenAnswerKey: "called", isPlayedToEnd: false, isAutoPlayed: false, isMediaSessionPause: true },
	])

	// a late end from the paused spoken part never touches the next reply
	speakSpokenAnswer({ spokenAnswerKey: "next", page, spokenParts: ["Next part."] })
	await flushSpokenAnswerQueue()
	calledPlayCallbacks?.onEnded()
	expect(toSpokenAnswerState("next")).toBe("loading")
	expect(spokenAnswerEnds).toHaveLength(1)
})

// a sign-out stops the reply, stops the player, and drops the cached audio, so a replay asks the speech route again
test("clearSpokenAnswers stops the reply and empties the audio cache", async () => {
	// speak a reply, then sign out
	const fakeSpokenAnswerPlayer = registerFakeSpokenAnswerPlayer()
	const { fetchedTexts } = stubSpeechRoute({})
	speakSpokenAnswer({ spokenAnswerKey: "signed-out", page, spokenParts: ["Private part."] })
	await flushSpokenAnswerQueue()
	// pause playback before clearing the answer
	pauseSpokenAnswer("signed-out")
	expect(toSpokenAnswerState("signed-out")).toBe("paused")
	// compare the stop count across a reset
	const stopCountBeforeClear = fakeSpokenAnswerPlayer.stopCount
	clearSpokenAnswers()
	expect(toSpokenAnswerState("signed-out")).toBe("idle")
	expect(fakeSpokenAnswerPlayer.stopCount).toBe(stopCountBeforeClear + 1)

	// the same words are fetched again
	speakSpokenAnswer({ spokenAnswerKey: "signed-in", page, spokenParts: ["Private part."] })
	await flushSpokenAnswerQueue()
	expect(fetchedTexts).toEqual(["Private part.", "Private part."])
})
