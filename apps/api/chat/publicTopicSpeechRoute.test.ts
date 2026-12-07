import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { createHash } from "node:crypto"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import * as limits from "@carlnotes/db/redisRateLimits"
import * as speech from "@carlnotes/models/speech"
import * as voiceChat from "@carlnotes/server/voiceChat"
import { toJsonRequest } from "../testSession"
import { PUBLIC_TOPIC_SPEECH_PATH } from "./publicTopicSpeechRoute"
import {
	MP3_BYTES,
	RECORDED_SPOKEN_ANSWER,
	toSignedInVoiceApp,
	toVisitorVoiceApp,
	waitForCallCount,
} from "./voiceRouteTestFixtures"

const page = { kind: "publicTopicNote", topicId: "topic-1" }
const text = "The latest roast."

afterEach(() => {
	mock.restore()
	restoreConnectionPool()
	restoreRedisClient()
})

// Only the database and model are simulated. The route still checks the body and shared cache.
function toPublicTopicSpeechTest(): {
	recordSpokenAnswer: ReturnType<typeof spyOn<typeof speech, "recordSpokenAnswer">>
	request: (body: unknown) => Response | Promise<Response>
} {
	const app = toVisitorVoiceApp()
	spyOn(voiceChat, "isVoiceChatConfigured").mockReturnValue(true)
	spyOn(voiceChat, "publicTopicSpeechDailyDollars").mockReturnValue(5)
	const recordSpokenAnswer = spyOn(speech, "recordSpokenAnswer").mockResolvedValue(RECORDED_SPOKEN_ANSWER)
	return { recordSpokenAnswer, request: (body: unknown) => app.request(PUBLIC_TOPIC_SPEECH_PATH, toJsonRequest(body)) }
}

test("visitors share generated speech but every request rechecks the current public summary", async () => {
	const { recordSpokenAnswer, request } = toPublicTopicSpeechTest()
	let isPublic = true
	const queries = stubConnectionPool(() => (isPublic ? [[text, null]] : []))
	const responses = await Promise.all([request({ page, text }), request({ page, text })])
	for (const response of responses) {
		expect(response.status).toBe(200)
		expect(response.headers.get("Cache-Control")).toBe("private, no-store")
		expect(new Uint8Array(await response.arrayBuffer())).toEqual(MP3_BYTES)
	}
	expect((await request({ page, text })).status).toBe(200)
	expect(recordSpokenAnswer).toHaveBeenCalledTimes(1)
	expect(recordSpokenAnswer).toHaveBeenCalledWith({ text })

	// Removing the Topic immediately makes the cached bytes inaccessible.
	isPublic = false
	expect((await request({ page, text })).status).toBe(404)
	expect(queries.at(-1)?.values).toContain("public")
	expect(queries.at(-1)?.text).toContain('"topics"."visibility"')
	expect(recordSpokenAnswer).toHaveBeenCalledTimes(1)
})

test("a visitor can request only a whole part of the selected public Topic Finding", async () => {
	const { recordSpokenAnswer, request } = toPublicTopicSpeechTest()
	const topicFindingPage = { ...page, topicFindingId: "topic-finding-7" }
	const queries = stubConnectionPool(({ values }) =>
		values.includes("topic-finding-7") ? [["**The latest roast.**"]] : [],
	)
	expect((await request({ page: topicFindingPage, text })).status).toBe(200)
	expect(queries[0]?.values).toEqual(expect.arrayContaining(["topic-1", "topic-finding-7", "public"]))
	expect(queries[0]?.text).toContain("is distinct from 'down'")
	expect((await request({ page: topicFindingPage, text: "latest" })).status).toBe(404)
	expect((await request({ page: { ...page, topicFindingId: "hidden" }, text })).status).toBe(404)
	expect(recordSpokenAnswer).toHaveBeenCalledTimes(1)
})

test("a visitor cannot synthesize chat text, switch speakers or post an oversized summary", async () => {
	const { recordSpokenAnswer, request } = toPublicTopicSpeechTest()
	const queries = stubConnectionPool(() => [[text, null]])
	expect((await request({ page, text, speaker: "cohost" })).status).toBe(400)
	expect((await request({ page: { ...page, kind: "topic" }, text })).status).toBe(400)
	expect((await request({ page, text: "x".repeat(501) })).status).toBe(400)
	expect((await request({ page, text: "x".repeat(9000) })).status).toBe(413)
	expect((await request({ page: { ...page, topicId: "bad\u0000id" }, text })).status).toBe(400)
	expect((await request({ page: { ...page, topicFindingId: "bad\u0000id" }, text })).status).toBe(400)
	expect(queries).toHaveLength(0)
	expect((await request({ page, text: "Unpublished words." })).status).toBe(404)
	expect(recordSpokenAnswer).not.toHaveBeenCalled()
})

test("disabled voice, a failed shared budget check and an exhausted public Topic speech allowance block paid calls", async () => {
	const { recordSpokenAnswer, request } = toPublicTopicSpeechTest()
	stubConnectionPool(() => [[text, null]])
	spyOn(voiceChat, "isVoiceChatConfigured").mockReturnValueOnce(false)
	expect((await request({ page, text })).status).toBe(404)
	// The request limiter still has Redis when the separate platform reservation fails.
	const incrementWindow = limits.incrementSharedRateLimitWindow
	const counter = spyOn(limits, "incrementSharedRateLimitWindow").mockImplementation((key, windowMs) =>
		key === "rate-limit:public-topic-speech:recordings" ? Promise.resolve(null) : incrementWindow(key, windowMs),
	)
	expect((await request({ page, text })).status).toBe(503)
	counter.mockRestore()
	spyOn(voiceChat, "publicTopicSpeechDailyDollars").mockReturnValue(0)
	expect((await request({ page, text })).status).toBe(429)
	expect(recordSpokenAnswer).not.toHaveBeenCalled()
})

test("a signed-in caller cannot spend the visitor allowance", async () => {
	const app = toSignedInVoiceApp()
	const queries = stubConnectionPool(() => [[text, null]])
	const response = await app.request(PUBLIC_TOPIC_SPEECH_PATH, toJsonRequest({ page, text }))
	expect(response.status).toBe(403)
	expect(queries).toHaveLength(0)
})

test("a visitor waits for the Topic note audio another replica is preparing", async () => {
	const { recordSpokenAnswer, request } = toPublicTopicSpeechTest()
	stubConnectionPool(() => [[text, null]])
	const values = stubRedisClient()
	const key = `public-topic-speech:${createHash("sha256").update(text).digest("hex")}`
	const leaseKey = `${key}:recording`
	values.set(leaseKey, "other-replica")

	// The remote writer publishes audio before giving up its lease.
	const response = request({ page, text })
	await Bun.sleep(25)
	values.set(key, JSON.stringify({ audioBase64: Buffer.from(MP3_BYTES).toString("base64"), contentType: "audio/mpeg" }))
	values.delete(leaseKey)
	expect((await response).status).toBe(200)
	expect(recordSpokenAnswer).not.toHaveBeenCalled()
})

test("a full public Topic speech pool rejects new work and releases the lease for retry", async () => {
	const { recordSpokenAnswer, request } = toPublicTopicSpeechTest()
	const release = Promise.withResolvers<void>()
	recordSpokenAnswer.mockImplementation(async () => {
		await release.promise
		return RECORDED_SPOKEN_ANSWER
	})
	stubConnectionPool(({ values }) => [[values.find((value) => String(value).startsWith("topic-finding-"))]])
	const playTopicFindingNote = (topicFindingId: string): Response | Promise<Response> =>
		request({ page: { ...page, topicFindingId }, text: topicFindingId })
	const pending = ["topic-finding-1", "topic-finding-2", "topic-finding-3"].map(playTopicFindingNote)
	await waitForCallCount(recordSpokenAnswer, 3)
	try {
		expect((await playTopicFindingNote("topic-finding-4")).status).toBe(503)
		expect(recordSpokenAnswer).toHaveBeenCalledTimes(3)
	} finally {
		release.resolve()
		await Promise.all(pending)
	}
	expect((await playTopicFindingNote("topic-finding-4")).status).toBe(200)
})
