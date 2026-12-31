import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { inspectionFetch, withInspectionCalls } from "./inspectionModelCalls"
import * as modelPrices from "./litellmProxy"
import { FABLE_PRICES } from "./modelPriceTestFixtures"

afterEach(() => mock.restore())

test.each([undefined, 64000])(
	"the platform hold covers the exact finder output limit sent for %s",
	async (outputLimit) => {
		// Capture the priced request without contacting a provider.
		spyOn(modelPrices, "readLiteLLMModelPrices").mockResolvedValue(FABLE_PRICES)
		// Cross a cent boundary when the default limit is added to the serialized request.
		const requestPayload = JSON.stringify({ messages: ["x".repeat(808)], max_tokens: outputLimit })
		const endpoint = "https://fixture.invalid/v1/messages"
		const finderRequest = new Request(endpoint, {
			method: "POST",
			headers: { "content-length": String(requestPayload.length), "content-type": "application/json" },
			body: requestPayload,
		})
		let heldCents = 0
		let sentBody = ""
		const sendRequest = inspectionFetch(
			"fixture",
			"high",
			async (requestInput, requestOptions) => {
				// Retain the caller's content type and check for stale size metadata.
				const sentRequest = new Request(requestInput, requestOptions)
				sentBody = await sentRequest.text()
				expect(sentRequest.headers.get("content-type")).toBe("application/json")
				const contentLength = sentRequest.headers.get("content-length")
				if (contentLength !== null) {
					expect(Number(contentLength)).toBe(Buffer.byteLength(sentBody))
				}
				return Response.json({})
			},
			"inspection",
		)
		// Let the fixture recorder observe the pending hold.
		await withInspectionCalls(
			"fixture",
			"finder",
			() => sendRequest(finderRequest),
			async (modelAttempt, pendingCents) => {
				if (modelAttempt.durationMs === null) {
					heldCents = pendingCents ?? 0
				}
			},
		)
		// Match both the requested output and the body used for the input bound.
		const sentFields = JSON.parse(sentBody)
		expect(sentFields.max_tokens).toBe(outputLimit ?? 32768)
		expect(sentFields.max_completion_tokens).toBeUndefined()
		// Check the normalized price and preserve an explicit caller limit verbatim.
		if (outputLimit === undefined) {
			expect(Buffer.byteLength(requestPayload)).toBe(825)
			expect(heldCents).toBe(137)
		} else {
			expect(sentBody).toBe(requestPayload)
		}
		const inputCostDollars = (Buffer.byteLength(sentBody) + 4096) * FABLE_PRICES.cacheCreationInputTokenCost
		expect(heldCents).toBe(
			Math.ceil(100 * (inputCostDollars + sentFields.max_tokens * FABLE_PRICES.outputCostPerToken)),
		)
	},
)

test.each(["request", "stream"])(
	"a free rate limit retries a %s with the same explicit output limit and body bytes",
	async (bodyKind) => {
		// Consume the actual Request on each send as the proxy transport does.
		spyOn(Bun, "sleep").mockResolvedValue(undefined)
		spyOn(modelPrices, "readLiteLLMModelPrices").mockResolvedValue(FABLE_PRICES)
		const payload = '{ "messages" : [], "max_tokens": 64000 }'
		const finderRequest = new Request("https://fixture.invalid/v1/messages", { method: "POST", body: payload })
		const dispatchedBodies: string[] = []
		const sendRequest = inspectionFetch(
			"fixture",
			"high",
			async (requestInput, requestOptions) => {
				const sentRequest =
					requestInput instanceof Request && requestOptions?.body == null
						? requestInput
						: new Request(requestInput, requestOptions)
				dispatchedBodies.push(await sentRequest.text())
				// refuse the first request
				return dispatchedBodies.length === 1
					? Response.json({}, { status: 429 })
					: Response.json({ usage: { prompt_tokens: 5, completion_tokens: 2 } })
			},
			"inspection",
		)
		// reuse the same physical body bytes after an unbilled rejection
		const dispatch = (): Promise<Response> =>
			bodyKind === "request"
				? sendRequest(finderRequest)
				: sendRequest(finderRequest.url, { method: "POST", body: new Response(payload).body })
		// Give both attempts the same logical call and an inert receipt writer.
		await inspectionAttempt.run({ durable: true, deadline: Infinity, metrics: {}, rates: {} }, () =>
			withInspectionCalls("fixture", "finder", dispatch, async () => {}),
		)
		expect(dispatchedBodies).toEqual([payload, payload])
	},
)
