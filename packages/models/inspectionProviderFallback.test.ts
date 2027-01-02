import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { type InspectionModelAttempt, repeatableInspectionCallRoles } from "@carlnotes/contracts/inspectionModelCalls"
import * as inspectionBillingPin from "@carlnotes/db/inspectionBillingPin"
import * as execution from "@carlnotes/db/inspectionExecution"
import * as modelCallRows from "@carlnotes/db/inspectionModelCalls"
import { runWithConcurrency } from "@carlnotes/server/concurrency"
import * as adapter from "@carlnotes/server/inspectionProviderProbe"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { customerGrant } from "./inspectionGrantTestFixtures"
import { inspectionFetch, withInspectionCalls } from "./inspectionModelCalls"
import { reserveVerificationCost, retryAlternateInspectionRoute } from "./inspectionModelRouting"
import * as modelPrices from "./litellmProxy"
import { FABLE_PRICES, inspectionFallbackResponse } from "./modelPriceTestFixtures"

afterEach(() => {
	mock.restore()
})

// the ways a response is lost after the provider may have billed its request
const LOST_RESPONSES: Record<string, () => Response> = {
	"a gateway 500": () => new Response("", { status: 500 }),
	"a gateway 502": () => new Response("", { status: 502 }),
	"a gateway 504": () => new Response("", { status: 504 }),
	"a closed connection": () => {
		throw Object.assign(new Error("dropped"), { code: "ECONNRESET" })
	},
	"a response that breaks off": () =>
		new Response(new ReadableStream({ pull: (stream) => stream.error(new Error("socket closed")) })),
	"a response without usage": () => Response.json({ id: "unpriced" }),
}
// lose the response of each role whose requests are sent again
for (const [lossKind, loseResponse] of Object.entries(LOST_RESPONSES)) {
	test(`${lossKind} marks a platform's repeatable request as lost with an unknown cost`, async () => {
		for (const modelRole of repeatableInspectionCallRoles) {
			const { call, send, savedAttempts, metrics } = sendPlatformRequest(modelRole, loseResponse)
			// expect one request, whose bill is unknown
			await expect(call).rejects.toThrow("Inspection response lost")
			expect(send).toHaveBeenCalledTimes(1)
			expect(savedAttempts.at(-1)).toMatchObject({ status: "pending", isResponseLost: true, costDollars: null })
			expect(metrics).toEqual({ lostResponses: 1 })
		}
	})
}

test("a lost response of a step after the report stays unconfirmed", async () => {
	// keep the rule of every other role
	for (const modelRole of ["fieldNotes", "findingRanks"] as const) {
		const { call, send, savedAttempts } = sendPlatformRequest(modelRole, () => new Response("", { status: 502 }))
		await expect(call).rejects.toThrow("unconfirmed")
		expect(send).toHaveBeenCalledTimes(1)
		expect(savedAttempts.at(-1)).toMatchObject({ status: "pending", costDollars: null })
		expect(savedAttempts.at(-1)?.isResponseLost).toBeUndefined()
	}
})

// the two refusals of an Anthropic account that can't pay, as the proxy returns them
for (const accountProblem of [
	"Your credit balance is too low to access the Anthropic API.",
	"You have reached your specified API usage limits.",
]) {
	test(`"${accountProblem}" is a refusal that costs nothing, not a malformed request`, async () => {
		const providerError = JSON.stringify({ error: { type: "invalid_request_error", message: accountProblem } })
		const errorBody = { error: { message: `litellm.BadRequestError: AnthropicException - ${providerError}` } }
		spyOn(Bun, "sleep").mockResolvedValue(undefined)
		const refusedRequest = sendPlatformRequest("analysis", () => Response.json(errorBody, { status: 400 }))
		await expect(refusedRequest.call).rejects.toMatchObject({
			message: "Inspection route rejected",
			freeRejection: true,
		})

		// every request within the minute was refused, and none holds or costs money
		expect(refusedRequest.send).toHaveBeenCalledTimes(5)
		expect(refusedRequest.savedAttempts.at(-1)).toMatchObject({ status: "failed", costDollars: 0 })
	})
}

test("a malformed request is returned as it is and never sent again", async () => {
	const errorBody = { error: { message: "messages.0.content: Input should be a valid list" } }
	const refusal = sendPlatformRequest("analysis", () => Response.json(errorBody, { status: 400 }))
	const response = await refusal.call
	expect(response.status).toBe(400)
	expect(await response.json()).toEqual(errorBody)
	expect(refusal.send).toHaveBeenCalledTimes(1)
})

// send one request that the platform pays, inside a running activity
function sendPlatformRequest(
	modelRole: InspectionModelAttempt["role"],
	respond: () => Response,
): {
	call: Promise<Response>
	send: ReturnType<typeof mock>
	savedAttempts: InspectionModelAttempt[]
	metrics: Record<string, number>
} {
	const savedAttempts: InspectionModelAttempt[] = []
	const metrics: Record<string, number> = {}
	const send = mock(async () => respond())
	spyOn(modelPrices, "readLiteLLMModelPrices").mockResolvedValue(FABLE_PRICES)
	// keep the outcome of each save
	const call = inspectionAttempt.run({ durable: true, metrics, rates: {}, deadline: Infinity }, () =>
		withInspectionCalls(
			"gateway",
			modelRole,
			() => inspectionFetch("fixture", "high", send, "inspection")("https://fixture.invalid/"),
			async (attempt) => {
				savedAttempts.push({ ...attempt })
			},
		),
	)
	return { call, send, savedAttempts, metrics }
}

test("an adapter gateway timeout cannot repeat a customer call", async () => {
	// Preserve the hold when the adapter lost its upstream response.
	const savedAttempts: InspectionModelAttempt[] = []
	spyOn(execution, "loadInspectionExecution").mockResolvedValue({
		grant: customerGrant,
		inspectionModel: "anthropicStandard",
		inspectionKind: "performance",
	})
	spyOn(execution, "inspectionGrant").mockResolvedValue(customerGrant)
	spyOn(modelCallRows, "saveInspectionAttempt").mockImplementation(async (attempt) => {
		savedAttempts.push(attempt)
	})
	// Simulate an ambiguous response from the connected provider.
	const invoke = spyOn(adapter, "invokeInspectionAdapter").mockRejectedValue(new adapter.InspectionProviderError(504))
	spyOn(Bun, "sleep").mockResolvedValue(undefined)
	try {
		const call = inspectionAttempt.run({ durable: true, metrics: {}, rates: {}, deadline: Infinity }, () =>
			withInspectionCalls("customer", "finder", () =>
				inspectionFetch("customer", "high", fetch, "inspection")("https://fixture.invalid/", { body: "{}" }),
			),
		)
		await expect(call).rejects.toThrow("unconfirmed")
		expect(invoke).toHaveBeenCalledTimes(1)
		expect(savedAttempts.at(-1)).toMatchObject({ status: "pending", costDollars: null })
	} finally {
		mock.restore()
	}
})

test("a gateway error with reported usage keeps its invoice and halts retries", async () => {
	// A transient error cannot justify repeating an already billed request.
	const savedAttempts: InspectionModelAttempt[] = []
	const send = mock(async () =>
		Response.json({ id: "paid", usage: { prompt_tokens: 5, completion_tokens: 2 } }, { status: 503 }),
	)
	spyOn(modelPrices, "readLiteLLMModelPrices").mockResolvedValue(FABLE_PRICES)
	spyOn(Bun, "sleep").mockResolvedValue(undefined)
	try {
		const call = inspectionAttempt.run({ durable: true, metrics: {}, rates: {}, deadline: Infinity }, () =>
			withInspectionCalls(
				"gateway",
				"finder",
				() => inspectionFetch("fixture", "high", send, "inspection")("https://fixture.invalid/"),
				async (attempt) => {
					savedAttempts.push(attempt)
				},
			),
		)
		await expect(call).rejects.toThrow()
		expect(send).toHaveBeenCalledTimes(1)
		expect(savedAttempts.at(-1)?.costDollars).toBeGreaterThan(0)
	} finally {
		mock.restore()
	}
})

test("free key rejections retry before a permitted platform route completes the turn", async () => {
	const aliases: string[] = []
	const attempts: InspectionModelAttempt[] = []
	spyOn(modelPrices, "readLiteLLMModelPrices").mockResolvedValue(FABLE_PRICES)
	spyOn(Bun, "sleep").mockResolvedValue(undefined)
	// Reject the primary alias until the retry policy switches routes.
	const send = inspectionFetch(
		"health-inspection-performance-full",
		"high",
		async (_, init) => inspectionFallbackResponse(aliases, init),
		"fullRead",
	)
	try {
		// Check the body and the paid receipt independently.
		const providerResponse = await inspectionAttempt.run(
			{ durable: true, deadline: Infinity, rates: {}, metrics: {} },
			() =>
				withInspectionCalls(
					"platform",
					"finder",
					() =>
						send("http://litellm.test", {
							body: JSON.stringify({ model: "health-inspection-performance-full", max_tokens: 100 }),
						}),
					async (modelAttempt) => {
						attempts.push(modelAttempt)
					},
					{ inspectionKind: "performance", inspectionModel: "anthropicPremium" },
				),
		)
		expect(providerResponse.ok).toBeTrue()
		expect(aliases.length).toBeGreaterThan(2)
		expect(attempts.at(-1)).toMatchObject({ alias: "health-inspection-standard-full", status: "succeeded" })
	} finally {
		mock.restore()
	}
})

test("a rejected own key never leaves its provider when all verified models fail", async () => {
	spyOn(execution, "loadInspectionExecution").mockResolvedValue({
		grant: customerGrant,
		inspectionModel: "anthropicStandard",
		inspectionKind: "quality",
	})
	spyOn(execution, "inspectionGrant").mockResolvedValue(customerGrant)
	spyOn(inspectionBillingPin, "customerInspectionGrant").mockResolvedValue({ ...customerGrant, modelId: "gpt-6.1" })
	spyOn(modelCallRows, "saveInspectionAttempt").mockResolvedValue(undefined)
	// Reject each route without spending or exposing the request.
	const pause = spyOn(execution, "pauseInspectionProvider").mockResolvedValue(undefined)
	const providerCalls = spyOn(adapter, "invokeInspectionAdapter").mockRejectedValue(
		new adapter.InspectionProviderError(401),
	)
	spyOn(Bun, "sleep").mockResolvedValue(undefined)
	const platform = mock(async () => new Response("wrong payer"))
	try {
		const providerResponse = inspectionAttempt.run({ durable: true, deadline: Infinity, metrics: {}, rates: {} }, () =>
			withInspectionCalls("customer", "finder", () =>
				inspectionFetch("customer", "high", platform, "fullRead")("http://litellm.test", { body: "{}" }),
			),
		)
		await expect(providerResponse).rejects.toThrow("provider paused")
		// Require both the account boundary and the alternate before pausing.
		expect(new Set(providerCalls.mock.calls.map(([providerRequest]) => providerRequest.credential.provider))).toEqual(
			new Set(["openai"]),
		)
		expect(new Set(providerCalls.mock.calls.map(([providerRequest]) => providerRequest.modelId))).toEqual(
			new Set([customerGrant.modelId, "gpt-6.1"]),
		)
		expect(platform).not.toHaveBeenCalled()
		expect(pause).toHaveBeenCalledTimes(1)
	} finally {
		mock.restore()
	}
})

test.each(["openaiStandard", "openaiPremium"] as const)(
	"keep %s platform fallback within OpenAI",
	async (inspectionModel) => {
		const primary = inspectionModel === "openaiPremium" ? "premium" : "standard"
		const alternate = primary === "premium" ? "standard" : "premium"
		const providerRequest = mock(async (_alias: string) => new Response(""))
		await withInspectionCalls(
			"platform",
			"finder",
			() =>
				retryAlternateInspectionRoute(
					{ freeRejection: true },
					"fullRead",
					`health-inspection-openai-${primary}-full`,
					providerRequest,
				),
			async () => {},
			{ inspectionKind: "performance", inspectionModel },
		)
		expect(providerRequest).toHaveBeenCalledWith(`health-inspection-openai-${alternate}-full`)
	},
)

test("reserve a known zero price and hold back an unpriced verification", async () => {
	const verificationBudget = { remainingDollars: 1 }
	const settleFree = await reserveVerificationCost(verificationBudget, 0)
	settleFree(0)
	expect(verificationBudget.remainingDollars).toBe(1)
	await expect(reserveVerificationCost(verificationBudget)).rejects.toThrow("Missing inspection verification price")
	await expect(reserveVerificationCost(verificationBudget, 101)).rejects.toThrow("allowance exhausted")
})

test("wait for a concurrent verification to return its unused allowance", async () => {
	// Two maximums exceed the allowance but the settled calls fit.
	const budget = { remainingDollars: 1 }
	const first = await reserveVerificationCost(budget, 80)
	const waiting = reserveVerificationCost(budget, 70)
	first(0.2)
	const next = await waiting
	expect(budget.remainingDollars).toBeCloseTo(0.1)
	// An unknown charge still counts against every later request.
	const blocked = reserveVerificationCost(budget, 20)
	next(null)
	await expect(blocked).rejects.toThrow("allowance exhausted")
})

test("eight checks at a time never spend more than their limit", async () => {
	// $3 are left for 60 checks. each holds $1.30 before it is sent and costs six cents
	const budget = { remainingDollars: 3 }
	let mostHeldDollars = 0
	let paidCheckCount = 0
	const runCheck = async (): Promise<void> => {
		// hold the highest price, and return the rest once the check is paid for
		const settleCheck = await reserveVerificationCost(budget, 130)
		mostHeldDollars = Math.max(mostHeldDollars, 3 - budget.remainingDollars)
		await Bun.sleep(0)
		paidCheckCount++
		settleCheck(0.06)
	}

	// leave out the checks whose hold no longer fits
	const checks = Array.from({ length: 60 }, () => runCheck)
	let refusedCheckCount = 0
	await runWithConcurrency(checks, 8, (run) =>
		run().catch(() => {
			refusedCheckCount++
		}),
	)
	expect(paidCheckCount).toBe(29)
	expect(refusedCheckCount).toBe(31)
	expect(mostHeldDollars).toBeLessThanOrEqual(3)
	expect(budget.remainingDollars).toBeCloseTo(3 - 29 * 0.06)
})

test.each(["guidance", "recheck"] as const)(
	"persist a customer access pause for %s without requesting an alternate",
	async (role) => {
		const pause = spyOn(execution, "pauseInspectionProvider").mockResolvedValue(undefined)
		const alternate = mock(async () => new Response("wrong model"))
		const refusal = Object.assign(new Error("denied"), { status: 401, freeRejection: true })
		spyOn(execution, "loadInspectionExecution").mockResolvedValue({
			grant: customerGrant,
			inspectionModel: "anthropicStandard",
			inspectionKind: "quality",
		})
		try {
			// Use the route handler after the primary credential has exhausted its retries.
			const rejected = withInspectionCalls("customer", role, () =>
				retryAlternateInspectionRoute(refusal, "inspection", "primary", alternate),
			)
			await expect(rejected).rejects.toThrow("provider paused")
			expect(pause).toHaveBeenCalledTimes(1)
			expect(alternate).not.toHaveBeenCalled()
		} finally {
			mock.restore()
		}
	},
)
