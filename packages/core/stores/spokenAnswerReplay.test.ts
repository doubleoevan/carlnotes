import { afterEach, expect, test } from "bun:test"
import {
	appendSpokenAnswerPart,
	completeSpokenAnswer,
	replaySpokenAnswer,
	speakSpokenAnswer,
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

afterEach(resetSpokenAnswerTest)

test("Replay starts at the first part and keeps the rest of the stream without announcing an end", async () => {
	const player = registerFakeSpokenAnswerPlayer()
	const { fetchedTexts } = stubSpeechRoute({})
	const spokenAnswerEnds = collectSpokenAnswerEnds()
	const passage = { spokenAnswerKey: "message", page: { kind: "topic", topicId: "topic-1" } } as const

	// Get to the second part and preserve its callback for a late event.
	appendSpokenAnswerPart({ ...passage, text: "First." })
	appendSpokenAnswerPart({ ...passage, text: "Second." })
	await flushSpokenAnswerQueue()
	// advance to the next audio part
	reportLatestPlay(player, "onPlaying")
	reportLatestPlay(player, "onEnded")
	await flushSpokenAnswerQueue()
	reportLatestPlay(player, "onPlaying")
	// try replaying an unrelated message
	const previousPartCallbacks = player.playCallbacks.at(-1)
	replaySpokenAnswer("unrelated")
	expect(player.playedAudio).toHaveLength(2)

	// A stale end cannot advance the restarted player or reopen the microphone.
	replaySpokenAnswer("message")
	await flushSpokenAnswerQueue()
	// ignore stale callbacks during replay
	previousPartCallbacks?.onEnded()
	expect(player.playedAudio[2]).toBe(player.playedAudio[0])
	expect(spokenAnswerEnds).toHaveLength(0)
	// finish the answer with another part
	appendSpokenAnswerPart({ ...passage, text: "Third." })
	completeSpokenAnswer("message")
	// play the three parts in order
	for (let part = 0; part < 3; part++) {
		reportLatestPlay(player, "onPlaying")
		reportLatestPlay(player, "onEnded")
		await flushSpokenAnswerQueue()
	}
	// verify speech requests and completion
	expect(fetchedTexts).toEqual(["First.", "Second.", "Third."])
	expect(spokenAnswerEnds).toHaveLength(1)
	expect(spokenAnswerEnds[0]?.isPlayedToEnd).toBe(true)
	expect(toSpokenAnswerState("message")).toBe("idle")
})

test("a public Topic speech limit stops a multipart summary without asking for later parts", async () => {
	registerFakeSpokenAnswerPlayer()
	const { fetchedTexts } = stubSpeechRoute({ "First.": 429 })
	speakSpokenAnswer({
		spokenAnswerKey: "summary",
		page: { kind: "publicTopicNote", topicId: "topic-1" },
		spokenParts: ["First.", "Second.", "Third."],
	})
	await flushSpokenAnswerQueue()
	expect(fetchedTexts).toEqual(["First."])
	expect(toSpokenAnswerState("summary")).toBe("idle")
})
