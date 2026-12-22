import { afterEach, beforeEach, expect, test } from "bun:test"
import { createCipheriv, createHmac, randomBytes } from "node:crypto"
import { invokeInspectionAdapter, invokeInspectionChat, probeInspectionRole } from "./inspectionProviderProbe"
import { saveEnvSettings } from "./savedEnvSettings"

const restore = saveEnvSettings(["LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])
const originalFetch = globalThis.fetch
const testMasterKey = "inspection-adapter-test-fixture"
const adapterKey = createHmac("sha256", testMasterKey).update("inspection-adapter-v1").digest()
const invocation = {
	ownerId: "owner",
	inspectionId: "turn",
	version: 2,
	role: "chat" as const,
	effort: "high" as const,
	modelId: "selected",
	credential: { provider: "anthropic" as const, apiKey: "inert-fixture" },
	body: { stream: true },
}

beforeEach(() => {
	Bun.env.LITELLM_BASE_URL = "http://localhost:4000"
	Bun.env.LITELLM_MASTER_KEY = testMasterKey
})
afterEach(() => {
	globalThis.fetch = originalFetch
	restore()
})

// reproduce the adapter's envelope with a fresh IV for every result
function seal(framePayload: unknown, requestNonce: Buffer, sequence?: number): Buffer {
	const iv = randomBytes(12)
	const cipher = createCipheriv("aes-256-gcm", adapterKey, iv)
	const frameSequenceBytes = Buffer.alloc(8)
	if (sequence !== undefined) {
		frameSequenceBytes.writeBigUInt64BE(BigInt(sequence))
	}
	// single results use the request nonce alone
	cipher.setAAD(sequence === undefined ? requestNonce : Buffer.concat([requestNonce, frameSequenceBytes]))
	return Buffer.concat([iv, cipher.update(JSON.stringify(framePayload)), cipher.final(), cipher.getAuthTag()])
}

function stubInvocation(
	reply: (requestNonce: Buffer, signal?: AbortSignal | null) => Response | Promise<Response>,
): void {
	globalThis.fetch = (async (url, init) => {
		// only the adapter receives an encrypted body
		expect(String(url)).toBe("http://localhost:4010/inspection")
		const encryptedRequest = Buffer.from(await new Response(init?.body).arrayBuffer())
		expect(encryptedRequest.toString()).not.toContain("inert-fixture")
		return reply(encryptedRequest.subarray(0, 12), init?.signal)
	}) as typeof fetch
}

test("ordered frames cross arbitrary network boundaries and retain usage", async () => {
	stubInvocation((requestNonce) => {
		const encodedFrames = [{ result: { delta: "First" } }, { result: { usage: { prompt_tokens: 12 } } }, { done: true }]
			.map((frame, index) => seal(frame, requestNonce, index).toString("base64"))
			.join("\n")
		// split a frame across two transport chunks
		return new Response(
			new ReadableStream({
				start(controller) {
					controller.enqueue(Buffer.from(encodedFrames.slice(0, 4)))
					controller.enqueue(Buffer.from(`${encodedFrames.slice(4)}\n`))
					controller.close()
				},
			}),
		)
	})
	expect(await Array.fromAsync(invokeInspectionChat(invocation))).toEqual([
		{ delta: "First" },
		{ usage: { prompt_tokens: 12 } },
	])
})

for (const fault of ["different request", "different position", "truncated"]) {
	test(`a ${fault} frame cannot complete a reply`, async () => {
		stubInvocation((requestNonce) => {
			const sealedFrame = seal(
				{ result: { delta: "Next" } },
				fault === "different request" ? randomBytes(12) : requestNonce,
				fault === "different position" ? 1 : 0,
			)
			return new Response(`${sealedFrame.toString("base64")}\n`)
		})
		await expect(Array.fromAsync(invokeInspectionChat(invocation))).rejects.toThrow()
	})
}

test("single chat completions and probes keep the original envelope", async () => {
	stubInvocation((requestNonce) => new Response(new Uint8Array(seal({ result: { choices: [{}] } }, requestNonce))))
	expect(await Array.fromAsync(invokeInspectionChat({ ...invocation, body: {} }))).toEqual([{ choices: [{}] }])
	await probeInspectionRole({ ...invocation, role: "script", prompt: "Test" })
})

test("an aborted or timed out request stops the adapter fetch", async () => {
	stubInvocation(
		(_nonce, signal) =>
			new Promise((_resolve, reject) => {
				if (signal?.aborted) {
					reject(new Error("stopped"))
				}
				signal?.addEventListener("abort", () => reject(new Error("stopped")), { once: true })
			}),
	)
	const abortController = new AbortController()
	const pendingStreamRead = Array.fromAsync(invokeInspectionChat(invocation, abortController.signal))
	abortController.abort()
	await expect(pendingStreamRead).rejects.toThrow("stopped")
	await expect(Array.fromAsync(invokeInspectionChat(invocation, AbortSignal.timeout(10)))).rejects.toThrow("stopped")
})

test("an authenticated queue expiry is an unbilled refusal for both forms of chat", async () => {
	for (const stream of [false, true]) {
		stubInvocation((requestNonce) => {
			const packet = seal({ status: 429 }, requestNonce, stream ? 0 : undefined)
			return new Response(stream ? `${packet.toString("base64")}\n` : new Uint8Array(packet))
		})
		// only an authenticated status can release the hold
		const request = { ...invocation, body: { stream } }
		await expect(Array.fromAsync(invokeInspectionChat(request))).rejects.toMatchObject({ reason: "rate" })
	}
})

test.each([
	[400, "schema_enforcement_failed", "schema_enforcement_failed"],
	[400, "data_retention", "data_retention"],
	[403, "data_retention", "data_retention"],
	[502, "data_retention", undefined],
	[400, "private-fixture-message", undefined],
] as const)("keep only an authenticated recovery reason for status %i", async (status, rejection, expected) => {
	stubInvocation((nonce) => new Response(new Uint8Array(seal({ status, rejection }, nonce))))
	const response = invokeInspectionAdapter({ ...invocation, role: "inspection", body: {} })
	await expect(response).rejects.toMatchObject({ status, rejection: expected })
})
