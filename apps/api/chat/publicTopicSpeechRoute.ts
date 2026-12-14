import { createHash } from "node:crypto"
import { publicTopicSpeechPayload } from "@carlnotes/contracts/chat"
import { SPOKEN_PART_PACKED_CHARS } from "@carlnotes/contracts/spokenText"
import { DAY_MS, HOUR_MS } from "@carlnotes/contracts/time"
import { cacheJson, readRedisJson, runWithRedis } from "@carlnotes/db/redis"
import { decrementRateLimitWindow, incrementSharedRateLimitWindow } from "@carlnotes/db/redisRateLimits"
import { maxSpokenAnswerDollars, recordSpokenAnswer } from "@carlnotes/models/speech"
import { isVoiceChatConfigured, publicTopicSpeechDailyDollars } from "@carlnotes/server/voiceChat"
import { zValidator } from "@hono/zod-validator"
import { Hono } from "hono"
import { toBodyLimit } from "../bodyLimit"
import { type AppEnv, currentUser } from "../currentUser"
import { speechRateLimiter } from "../rateLimit"
import { reportModelCallFailure } from "./modelCallFailureReport"
import { loadPublicTopicSpeechText } from "./publicTopicSpeech"

export const PUBLIC_TOPIC_SPEECH_PATH = "/chat/public-topic-speech"
// Release only our own lease if a slow speech request outlives its lock.
const RELEASE_PUBLIC_TOPIC_SPEECH_LEASE_SCRIPT =
	"if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0"

// The Redis key of the shared daily rate limit window that counts visitor recordings.
const PUBLIC_TOPIC_SPEECH_RATE_LIMIT_WINDOW_KEY = "rate-limit:public-topic-speech:recordings"

// Bound model calls and audio encodes across all visitors on this process.
const PUBLIC_TOPIC_SPEECH_CONCURRENCY_LIMIT = 3
let publicTopicSpeechCallsInProgress = 0

type PublicTopicSpeechAudio = { audioBase64: string; contentType: string }
type PublicTopicSpeechResult = PublicTopicSpeechAudio | "busy" | "unavailable" | "limited" | "failed"

/** Visitors have no access to the free-text chat endpoint or a choice of voice. */
export const publicTopicSpeechRoute = new Hono<AppEnv>().post(
	PUBLIC_TOPIC_SPEECH_PATH,
	speechRateLimiter,
	toBodyLimit(8192),
	zValidator("json", publicTopicSpeechPayload),
	async (context) => {
		// Signed-in playback belongs to the user's existing speech allowance.
		if (currentUser(context)) {
			return context.json({ error: "use signed-in speech" }, 403)
		}

		// A removed passage and a private Topic look the same, including on a cache hit.
		const payload = context.req.valid("json")
		const text = isVoiceChatConfigured() && (await loadPublicTopicSpeechText(payload))
		if (!text) {
			return context.json({ error: "not found" }, 404)
		}

		// Concurrent reads in one process share generated speech. Only successful audio enters the cache.
		const audioCacheKey = `public-topic-speech:${createHash("sha256").update(text).digest("hex")}`
		const publicTopicSpeech = await loadPublicTopicSpeechAudio(audioCacheKey, text)

		// A busy recording and a retryable model failure ask the visitor to retry in a moment.
		if (publicTopicSpeech === "busy") {
			return context.json({ error: "speech busy" }, 503, { "Retry-After": "5" })
		}
		if (publicTopicSpeech === "unavailable") {
			return context.json({ error: "speech unavailable" }, 503, { "Retry-After": "5" })
		}

		// A spent daily allowance and any other failure are final for this request.
		if (publicTopicSpeech === "limited") {
			return context.json({ error: "rate limited" }, 429)
		}
		if (publicTopicSpeech === "failed") {
			return context.json({ error: "speech failed" }, 502)
		}

		// Every new download must pass the current visibility check.
		return context.body(Buffer.from(publicTopicSpeech.audioBase64, "base64"), 200, {
			"Content-Type": publicTopicSpeech.contentType,
			"Cache-Control": "private, no-store",
		})
	},
)

// The lease spans the cache write. A failed request releases it before the next attempt.
async function loadPublicTopicSpeechAudio(audioCacheKey: string, text: string): Promise<PublicTopicSpeechResult> {
	const leaseKey = `${audioCacheKey}:recording`
	let acquiredLeaseOwnerId: string | undefined
	try {
		return await cacheJson<PublicTopicSpeechResult>({
			key: audioCacheKey,
			ttlMs: HOUR_MS,
			// Leave large fallback WAV files out of Redis.
			isStorable: (result) => typeof result !== "string" && result.audioBase64.length <= 1_000_000,
			load: async () => {
				// Distinguish an occupied lease from a failed Redis operation.
				const leaseOwnerId = crypto.randomUUID()
				const isLeaseAcquired = await runWithRedis(
					"claimPublicTopicSpeech",
					async (client) => (await client.set(leaseKey, leaseOwnerId, "PX", "100000", "NX")) === "OK",
				)
				if (isLeaseAcquired === null) {
					return "busy"
				}
				if (!isLeaseAcquired) {
					return waitForPublicTopicSpeechAudio(audioCacheKey, leaseKey)
				}

				// A different replica might have finished between the cache read and our claim.
				acquiredLeaseOwnerId = leaseOwnerId
				return (await readRedisJson<PublicTopicSpeechAudio>(audioCacheKey)) ?? recordPublicTopicSpeech(text)
			},
		})
	} finally {
		const leaseOwnerId = acquiredLeaseOwnerId
		if (leaseOwnerId) {
			await runWithRedis("releasePublicTopicSpeech", (client) =>
				client.send("EVAL", [RELEASE_PUBLIC_TOPIC_SPEECH_LEASE_SCRIPT, "1", leaseKey, leaseOwnerId]),
			)
		}
	}
}

// The public Topic speech lease covers generation through the cache write on the other replica.
async function waitForPublicTopicSpeechAudio(
	audioCacheKey: string,
	leaseKey: string,
): Promise<PublicTopicSpeechResult> {
	for (let attempt = 0; attempt < 23; attempt++) {
		const isPublicTopicSpeechRecording = await runWithRedis(
			"checkPublicTopicSpeech",
			async (client) => (await client.get(leaseKey)) !== null,
		)
		if (!isPublicTopicSpeechRecording) {
			return (await readRedisJson<PublicTopicSpeechAudio>(audioCacheKey)) ?? "busy"
		}
		await Bun.sleep(Math.min(250 * 2 ** attempt, 2000))
	}
	return "busy"
}

async function recordPublicTopicSpeech(text: string): Promise<PublicTopicSpeechResult> {
	if (publicTopicSpeechCallsInProgress >= PUBLIC_TOPIC_SPEECH_CONCURRENCY_LIMIT) {
		return "busy"
	}
	publicTopicSpeechCallsInProgress += 1
	try {
		// Reserve a full part against the shared allowance before calling the model.
		const publicTopicSpeechBudgetWindow = await incrementSharedRateLimitWindow(
			PUBLIC_TOPIC_SPEECH_RATE_LIMIT_WINDOW_KEY,
			DAY_MS,
		)
		if (!publicTopicSpeechBudgetWindow) {
			return "busy"
		}

		// Reservations that pass the daily dollars return limited.
		if (
			publicTopicSpeechBudgetWindow.count * maxSpokenAnswerDollars(SPOKEN_PART_PACKED_CHARS) >
			publicTopicSpeechDailyDollars()
		) {
			return "limited"
		}

		// Only server-selected words go to the host voice using the platform allowance. A retryable error status means the
		// provider did no billed work, so its reservation goes back. A response without audio and a timeout keep theirs.
		const result = await recordSpokenAnswer({ text })
		if (result.outcome !== "recorded") {
			if (result.outcome === "retryable" && result.httpStatus !== null && result.httpStatus >= 400) {
				await decrementRateLimitWindow(PUBLIC_TOPIC_SPEECH_RATE_LIMIT_WINDOW_KEY)
			}

			// Log and report the failure, and return unavailable for a retryable failure and failed for the rest.
			reportModelCallFailure(result, "public topic speech")
			return result.outcome === "retryable" ? "unavailable" : "failed"
		}

		// Return the recorded audio as base64 with its content type.
		return { audioBase64: Buffer.from(result.audioBytes).toString("base64"), contentType: result.audioContentType }
	} finally {
		publicTopicSpeechCallsInProgress -= 1
	}
}
