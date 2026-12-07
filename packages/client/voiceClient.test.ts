// the voice client: the page a private chat names, how each route's status is read, the spoken questions read, the one
// retry, and the question event's shape
import { expect, spyOn, test } from "bun:test"
import { SPOKEN_QUESTIONS_PAUSED_ERROR } from "@carlnotes/contracts/chat"
import {
	configureVoiceClient,
	fetchSpokenAnswerAudio,
	fetchSpokenQuestionsStatus,
	sendTranscription,
	toRecordingFileName,
	toRetryDelayMs,
	toSpokenQuestionEvent,
	toVoiceChatPage,
} from "./voiceClient"
import { TEST_TOPIC_VOICE_CHAT_PAGE } from "./voiceClientTestFixtures"

// a 503 that asks for no wait, so a retry test runs at once
function toRetryNowResponse(): Response {
	return new Response(null, { status: 503, headers: { "Retry-After": "0" } })
}

// make one call against a stubbed fetch that returns these responses in turn, or throws the error in a response's
// place, and return the call's result with how many fetches it made. the real fetch goes back after
async function withFetchResponses<T>(
	responses: (Response | Error)[],
	call: () => Promise<T>,
): Promise<{ result: T; fetchCount: number }> {
	// the stub returns the responses in turn and repeats the last one
	const originalFetch = globalThis.fetch
	let fetchCount = 0
	globalThis.fetch = (async () => {
		const response = responses[Math.min(fetchCount, responses.length - 1)]
		fetchCount += 1

		// an error in a response's place is a network failure
		if (response instanceof Error) {
			throw response
		}
		return response
	}) as unknown as typeof fetch

	// make the call, then put the real fetch back
	try {
		return { result: await call(), fetchCount }
	} finally {
		globalThis.fetch = originalFetch
	}
}

// make one call against a stubbed fetch that returns this response
async function withFetchResponse<T>(response: Response, call: () => Promise<T>): Promise<T> {
	return (await withFetchResponses([response], call)).result
}

// post a recording for transcription from the test topic's voice chat page
function sendTestTranscription(): ReturnType<typeof sendTranscription> {
	return sendTranscription({
		page: TEST_TOPIC_VOICE_CHAT_PAGE,
		recording: new Blob(["bytes"], { type: "audio/webm;codecs=opus" }),
	})
}

// each private chat page maps to the voice page kind the api authorizes it as
test("toVoiceChatPage names the topic, the team, or the new-topic chat", () => {
	expect(toVoiceChatPage({ topicId: "topic-1" })).toEqual({ kind: "topic", topicId: "topic-1" })
	expect(toVoiceChatPage({ teamId: "team-1" })).toEqual({ kind: "team", teamId: "team-1" })
	expect(toVoiceChatPage({ newTopic: true })).toEqual({ kind: "newTopic" })
})

// the recording posts under the name of the container the browser recorded
test("toRecordingFileName names the container", () => {
	expect(toRecordingFileName("audio/mp4")).toBe("recording.mp4")
	expect(toRecordingFileName("audio/webm;codecs=opus")).toBe("recording.webm")
})

// a transcript comes back as is, an empty one included, and a failed status reads as the chat's rejection
test("sendTranscription returns the transcript or the chat rejection", async () => {
	const sendTranscriptionResult = await withFetchResponse(Response.json({ transcript: "" }), sendTestTranscription)
	expect(sendTranscriptionResult).toEqual({ transcript: "" })

	// a spent budget, the rate limit, and a page the user may not chat on each read as their rejection
	expect(await withFetchResponse(new Response(null, { status: 402 }), sendTestTranscription)).toBe("budget")
	expect(await withFetchResponse(new Response(null, { status: 429 }), sendTestTranscription)).toBe("rateLimited")
	expect(await withFetchResponse(new Response(null, { status: 404 }), sendTestTranscription)).toBe("forbidden")
	expect(await withFetchResponse(toRetryNowResponse(), sendTestTranscription)).toBe("failed")
})

// the spoken questions cutoff's own 402 reads as paused, and a 402 with any other error reads as a spent budget
test("sendTranscription tells the spoken questions cutoff from a spent budget", async () => {
	const pausedResult = await withFetchResponse(
		Response.json({ error: SPOKEN_QUESTIONS_PAUSED_ERROR }, { status: 402 }),
		sendTestTranscription,
	)
	expect(pausedResult).toBe("spokenQuestionsPaused")

	// a spent budget's 402 names the chat's budget error
	const budgetResult = await withFetchResponse(
		Response.json({ error: "budget exhausted" }, { status: 402 }),
		sendTestTranscription,
	)
	expect(budgetResult).toBe("budget")
})

// the spoken questions read returns the route's status, and a failed status or a network failure reads as allowed
test("fetchSpokenQuestionsStatus returns the status, or allowed if the read fails", async () => {
	for (const status of ["allowed", "paused", "budget"] as const) {
		expect(await withFetchResponse(Response.json({ status }), fetchSpokenQuestionsStatus)).toBe(status)
	}

	// a visitor's 401 and a network failure leave the mic to the transcription's own check
	expect(await withFetchResponse(new Response(null, { status: 401 }), fetchSpokenQuestionsStatus)).toBe("allowed")
	const networkResult = await withFetchResponses([new TypeError("offline")], fetchSpokenQuestionsStatus)
	expect(networkResult).toEqual({ result: "allowed", fetchCount: 1 })
})

// a 503 is tried once more, and the retry's transcript comes back
test("sendTranscription retries a 503 once", async () => {
	const { result, fetchCount } = await withFetchResponses(
		[toRetryNowResponse(), Response.json({ transcript: "hello" })],
		sendTestTranscription,
	)
	expect(result).toEqual({ transcript: "hello" })
	expect(fetchCount).toBe(2)
})

// a native recording posts as its own file part, which React Native's FormData reads from the uri, with the same one
// retry and the same cutoff as a Blob
test("sendTranscription posts a native file part as itself, retried once, and reads the cutoff", async () => {
	// capture what each FormData is given. Bun's FormData turns the part into a string
	const appendSpy = spyOn(FormData.prototype, "append")
	const recordingFile = { uri: "file:///cache/recording.m4a", name: "recording.m4a", type: "audio/mp4" }
	try {
		const { result, fetchCount } = await withFetchResponses(
			[toRetryNowResponse(), Response.json({ transcript: "hello" })],
			() => sendTranscription({ page: TEST_TOPIC_VOICE_CHAT_PAGE, recording: recordingFile }),
		)
		expect(result).toEqual({ transcript: "hello" })
		expect(fetchCount).toBe(2)
		expect(appendSpy.mock.calls).toContainEqual(["recording", recordingFile as unknown as Blob])

		// the cutoff's 402 reads the same for a file part
		const pausedResult = await withFetchResponse(
			Response.json({ error: SPOKEN_QUESTIONS_PAUSED_ERROR }, { status: 402 }),
			() => sendTranscription({ page: TEST_TOPIC_VOICE_CHAT_PAGE, recording: recordingFile }),
		)
		expect(pausedResult).toBe("spokenQuestionsPaused")
	} finally {
		appendSpy.mockRestore()
	}
})

// the configured reader reads a 200's audio, which in the mobile app is the bytes and their content type
test("fetchSpokenAnswerAudio reads the audio through the configured reader", async () => {
	const page = { kind: "room", topicId: null, teamId: "team-1" } as const
	configureVoiceClient({
		readSpokenPartAudio: async (response) => ({
			bytes: new Uint8Array(await response.arrayBuffer()),
			type: response.headers.get("Content-Type") ?? "",
		}),
	})
	try {
		const spokenAnswerAudio = await withFetchResponse(
			new Response(new Uint8Array([82, 73, 70, 70]), { status: 200, headers: { "Content-Type": "audio/wav" } }),
			() => fetchSpokenAnswerAudio({ page, text: "hello" }),
		)
		expect(spokenAnswerAudio).toEqual({ bytes: new Uint8Array([82, 73, 70, 70]), type: "audio/wav" })

		// a rejection never reaches the reader
		expect(
			await withFetchResponse(new Response(null, { status: 402 }), () => fetchSpokenAnswerAudio({ page, text: "hi" })),
		).toBe("budget")
	} finally {
		// the browser's Blob reader goes back for the tests after this one
		configureVoiceClient({ readSpokenPartAudio: (response) => response.blob() })
	}
})

test("a session change cancels a pending speech retry", async () => {
	// abandon the request after it starts but before the next attempt
	const speechAbortController = new AbortController()
	const speechFetchResult = await withFetchResponses([toRetryNowResponse(), new Response("audio")], async () => {
		const pendingSpeechRequest = fetchSpokenAnswerAudio(
			{ page: TEST_TOPIC_VOICE_CHAT_PAGE, text: "Private." },
			speechAbortController.signal,
		)
		speechAbortController.abort()
		return pendingSpeechRequest
	})
	expect(speechFetchResult).toEqual({ result: "failed", fetchCount: 1 })
})

// the queue distinguishes access and budget rejections from failed audio
test("fetchSpokenAnswerAudio returns the audio or the rejection", async () => {
	const page = { kind: "room", topicId: null, teamId: "team-1" } as const
	const spokenAnswerAudio = await withFetchResponse(
		new Response(new Uint8Array([255, 251]), { status: 200, headers: { "Content-Type": "audio/mpeg" } }),
		() => fetchSpokenAnswerAudio({ page, text: "hello" }),
	)
	expect(spokenAnswerAudio).toBeInstanceOf(Blob)

	// a spent budget, the rate limit, and a failed speech call each read as their rejection, with no retry
	const budgetResult = await withFetchResponses([new Response(null, { status: 402 })], () =>
		fetchSpokenAnswerAudio({ page, text: "hi" }),
	)
	expect(budgetResult).toEqual({ result: "budget", fetchCount: 1 })
	expect(
		await withFetchResponse(new Response(null, { status: 429 }), () => fetchSpokenAnswerAudio({ page, text: "hi" })),
	).toBe("rateLimited")
	expect(
		await withFetchResponse(new Response(null, { status: 502 }), () => fetchSpokenAnswerAudio({ page, text: "hi" })),
	).toBe("failed")
})

// a 503 or a network failure is tried once more, and a second failure reads as failed
test("fetchSpokenAnswerAudio retries a 503 or a network failure once", async () => {
	const page = { kind: "room", topicId: null, teamId: "team-1" } as const
	const audioResponse = (): Response => new Response(new Uint8Array([255, 251]), { status: 200 })
	const retriedResult = await withFetchResponses([toRetryNowResponse(), audioResponse()], () =>
		fetchSpokenAnswerAudio({ page, text: "hi" }),
	)
	expect(retriedResult.result).toBeInstanceOf(Blob)
	expect(retriedResult.fetchCount).toBe(2)

	// two 503s in a row fail after the one retry
	const failedResult = await withFetchResponses([toRetryNowResponse(), toRetryNowResponse()], () =>
		fetchSpokenAnswerAudio({ page, text: "hi" }),
	)
	expect(failedResult).toEqual({ result: "failed", fetchCount: 2 })

	// a network failure waits the default second, then retries
	const networkResult = await withFetchResponses([new TypeError("offline"), audioResponse()], () =>
		fetchSpokenAnswerAudio({ page, text: "hi" }),
	)
	expect(networkResult.result).toBeInstanceOf(Blob)
	expect(networkResult.fetchCount).toBe(2)
})

// the retry waits the Retry-After seconds, at most five, and a second without a response or a named wait
test("toRetryDelayMs reads Retry-After within five seconds", () => {
	const retryAfterResponse = (retryAfter: string): Response =>
		new Response(null, { status: 503, headers: { "Retry-After": retryAfter } })
	expect(toRetryDelayMs(retryAfterResponse("2"))).toBe(2_000)
	expect(toRetryDelayMs(retryAfterResponse("120"))).toBe(5_000)
	expect(toRetryDelayMs(new Response(null, { status: 503 }))).toBe(1_000)
	expect(toRetryDelayMs(null)).toBe(1_000)
})

// the question event includes the first spoken word's delay only if the reply played, and where it was asked from
test("toSpokenQuestionEvent measures the first word from the recording's send", () => {
	const spokenQuestionTimings = { secondsRecorded: 4, transcriptionMs: 900, recordingSentAt: 1_000 }
	expect(toSpokenQuestionEvent(spokenQuestionTimings, 3_500)).toEqual({
		kind: "question",
		secondsRecorded: 4,
		transcriptionMs: 900,
		chatTurnKind: "private",
		firstSpokenWordMs: 2_500,
	})
	expect(toSpokenQuestionEvent(spokenQuestionTimings, null, "podcast")).toEqual({
		kind: "question",
		secondsRecorded: 4,
		transcriptionMs: 900,
		chatTurnKind: "podcast",
	})
})
