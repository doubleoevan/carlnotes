import { expect, mock, spyOn, test } from "bun:test"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import * as execution from "@carlnotes/db/inspectionExecution"
import * as modelCallRows from "@carlnotes/db/inspectionModelCalls"
import * as adapter from "@carlnotes/server/inspectionProviderProbe"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import {
	inspectionFetch,
	isUsingAnthropicInspectionOptions,
	withInspectionCalls,
	withInspectionResult,
	withInspectionStep,
} from "./inspectionModelCalls"
import * as modelPrices from "./litellmProxy"
import { FABLE_PRICES } from "./modelPriceTestFixtures"

test("customer calls use the connected provider for Claude options even with the default platform model", async () => {
	// Customer grants carry a placeholder platform choice regardless of the connected provider.
	const load = spyOn(execution, "loadInspectionExecution").mockImplementation(async (inspectionId) => ({
		inspectionModel: "anthropicPremium",
		inspectionKind: "performance",
		grant: {
			ownerId: "owner",
			version: 1,
			credential: { provider: inspectionId === "claude" ? "anthropic" : "openai", apiKey: "fixture" },
			modelId: inspectionId,
			efforts: ["high"],
			rates: FABLE_PRICES,
			monthlyLimitCents: 1000,
		},
	}))
	try {
		// An OpenAI grant and its nested step get no Claude options.
		await withInspectionCalls("gpt", "finder", async () => {
			expect(isUsingAnthropicInspectionOptions()).toBe(false)
			await withInspectionStep("finder", async () => {
				expect(isUsingAnthropicInspectionOptions()).toBe(false)
			})
		})

		// A Claude grant gets them.
		await withInspectionCalls("claude", "finder", async () => {
			expect(isUsingAnthropicInspectionOptions()).toBe(true)
		})
	} finally {
		load.mockRestore()
	}
})

// a proxy whose model info names one alias's model, at Opus prices
function proxyModelInfo(aiModelAlias: string, litellmModel: string): Response {
	return Response.json({
		data: [
			{
				model_name: aiModelAlias,
				litellm_params: { model: litellmModel },
				model_info: {
					input_cost_per_token: 0.000004,
					output_cost_per_token: 0.00002,
					cache_read_input_token_cost: 0.0000002,
					cache_creation_input_token_cost: 0.000005,
				},
			},
		],
	})
}

test("a Security call refuses an alias the proxy reports as another model before any request or row", async () => {
	// the Security alias reported as Fable, then as Opus
	const restore = saveEnvSettings(["LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])
	Bun.env.LITELLM_BASE_URL = "http://litellm.test"
	Bun.env.LITELLM_MASTER_KEY = "test"

	// the Security alias, a mock send, the saved rows, and the Security fixture
	const aiModelAlias = "health-inspection-security"
	const sendMock = mock(async () => Response.json({}))
	const attemptRows: InspectionModelAttempt[] = []
	const securityFixture = { inspectionKind: "security", inspectionModel: "anthropicStandard" } as const
	try {
		for (const [litellmModel, isAllowed] of [
			["anthropic/claude-fable-5-2", false],
			["anthropic/claude-opus-5-5", true],
		] as const) {
			// each model's proxy read, then one call through the Security alias
			modelPrices.forgetLiteLLMModelPrices()
			const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(proxyModelInfo(aiModelAlias, litellmModel))
			const inspectionCall = withInspectionCalls(
				"fixture",
				"finder",
				() => inspectionFetch(aiModelAlias, "xhigh", sendMock, "inspection")("http://litellm.test/v1/messages"),
				async (attemptRow) => {
					attemptRows.push(attemptRow)
				},
				securityFixture,
			)
			await (isAllowed
				? expect(inspectionCall).resolves.toBeInstanceOf(Response)
				: expect(inspectionCall).rejects.toThrow("Claude Opus"))
			fetchSpy.mockRestore()

			// an allowed call sends once and saves its row twice, and a refused one does neither
			expect(sendMock).toHaveBeenCalledTimes(isAllowed ? 1 : 0)
			expect(attemptRows.length).toBe(isAllowed ? 2 : 0)
		}
	} finally {
		modelPrices.forgetLiteLLMModelPrices()
		restore()
	}
})

// exercise retries and Security validation against the same customer grant
const customerGrant = {
	ownerId: "owner",
	version: 1,
	credential: { provider: "openai" as const, apiKey: "fixture" },
	modelId: "gpt-6.2-astra",
	efforts: ["high" as const],
	rates: FABLE_PRICES,
	monthlyLimitCents: 1000,
}

test("a Security call on an own key refuses an OpenAI grant before any request or row", async () => {
	const loadExecutionSpy = spyOn(execution, "loadInspectionExecution").mockResolvedValue({
		grant: customerGrant,
		inspectionModel: "anthropicStandard",
		inspectionKind: "security",
	})
	const grantSpy = spyOn(execution, "inspectionGrant").mockResolvedValue(customerGrant)
	const saveSpy = spyOn(modelCallRows, "saveInspectionAttempt").mockResolvedValue(undefined)
	const sendMock = mock(async () => Response.json({}))
	try {
		const inspectionCall = withInspectionCalls("security", "finder", () =>
			inspectionFetch("customer", "xhigh", sendMock, "inspection")("http://litellm.test/v1/messages"),
		)
		await expect(inspectionCall).rejects.toThrow("Claude Opus")

		// no request is sent and no row is saved
		expect(sendMock).not.toHaveBeenCalled()
		expect(saveSpy).not.toHaveBeenCalled()
	} finally {
		loadExecutionSpy.mockRestore()
		grantSpy.mockRestore()
		saveSpy.mockRestore()
	}
})

for (const rejection of ["connection refused", "HTTP 408"] as const) {
	test(`a customer ${rejection} retries without pausing or holding cost`, async () => {
		// Simulate two explicit rejections before a billable response.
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
		const pause = spyOn(execution, "pauseInspectionProvider").mockResolvedValue(undefined)
		spyOn(Bun, "sleep").mockResolvedValue(undefined)
		// succeed only after two transient network errors
		const refused =
			rejection === "HTTP 408"
				? new adapter.InspectionProviderError(408)
				: Object.assign(new Error("refused"), { code: "ECONNREFUSED" })
		const invoke = spyOn(adapter, "invokeInspectionAdapter")
			.mockRejectedValueOnce(refused)
			.mockRejectedValueOnce(refused)
			.mockResolvedValue(Response.json({ id: "receipt", usage: { prompt_tokens: 2, completion_tokens: 3 } }))
		// Retry the rejection on the connected account.
		try {
			await inspectionAttempt.run({ durable: true, deadline: Infinity, metrics: {}, rates: {} }, () =>
				withInspectionCalls("customer", "finder", () =>
					inspectionFetch(
						"customer",
						"high",
						async () => {
							throw new Error("wrong payer")
						},
						"inspection",
					)("http://litellm.test/v1/messages", { body: "{}" }),
				),
			)
			// verify the only unresolved attempt is the successful turn awaiting its step commit
			expect(invoke).toHaveBeenCalledTimes(3)
			expect(
				savedAttempts.filter((attempt) => attempt.status === "failed").map((attempt) => attempt.costDollars),
			).toEqual([0, 0])
			expect(pause).not.toHaveBeenCalled()
		} finally {
			mock.restore()
		}
	})
}

test("a lost receipt write after a successful model call cannot repeat the request", async () => {
	// Return a billable response and fail only the final database write.
	spyOn(execution, "loadInspectionExecution").mockResolvedValue({
		grant: customerGrant,
		inspectionModel: "anthropicStandard",
		inspectionKind: "performance",
	})
	spyOn(execution, "inspectionGrant").mockResolvedValue(customerGrant)
	const invoke = spyOn(adapter, "invokeInspectionAdapter").mockImplementation(async () =>
		Response.json({ id: "receipt", usage: { prompt_tokens: 2, completion_tokens: 3 } }),
	)
	// Exhaust the database's own retries after dispatch.
	spyOn(Bun, "sleep").mockResolvedValue(undefined)
	spyOn(modelCallRows, "saveInspectionAttempt").mockImplementation(async (attempt) => {
		if (attempt.durationMs !== null) {
			throw Object.assign(new Error("connection lost"), { code: "ECONNRESET" })
		}
	})
	// count dispatches across the failed settlement
	try {
		const call = inspectionAttempt.run({ durable: true, deadline: Infinity, metrics: {}, rates: {} }, () =>
			withInspectionCalls("customer", "outline", () =>
				inspectionFetch("customer", "high", fetch, "inspection")("http://litellm.test/v1/messages", { body: "{}" }),
			),
		)
		// Allow recovery to reconcile the original reservation.
		await expect(call).rejects.toThrow()
		expect(invoke).toHaveBeenCalledTimes(1)
	} finally {
		mock.restore()
	}
})

test("a parser throwing after a paid result saves the receipt without caching invalid output", async () => {
	// Send a successful response through the adapter and fail before returning a validated result.
	const savedAttempts: InspectionModelAttempt[] = []
	spyOn(execution, "loadInspectionExecution").mockResolvedValue({
		grant: customerGrant,
		inspectionModel: "anthropicStandard",
		inspectionKind: "performance",
	})
	spyOn(execution, "inspectionGrant").mockResolvedValue(customerGrant)
	spyOn(modelCallRows, "readInspectionResult").mockResolvedValue(undefined)
	spyOn(modelCallRows, "saveInspectionAttempt").mockImplementation(async (attempt) => {
		savedAttempts.push(attempt)
	})
	const output = spyOn(modelCallRows, "saveInspectionResult").mockResolvedValue(undefined)
	spyOn(adapter, "invokeInspectionAdapter").mockResolvedValue(
		Response.json({ id: "paid", usage: { prompt_tokens: 20, completion_tokens: 5 } }),
	)
	try {
		const modelCallResult = inspectionAttempt.run({ durable: true, deadline: Infinity, rates: {}, metrics: {} }, () =>
			withInspectionCalls("customer", "recheck", () =>
				withInspectionResult({}, async () => {
					await inspectionFetch(
						"customer",
						"high",
						fetch,
						"inspection",
					)("http://litellm.test/v1/messages", { body: "{}" })
					throw new Error("parse failed")
				}),
			),
		)
		await expect(modelCallResult).rejects.toThrow("parse failed")
		// Retain both sides of the dispatch and do not publish a parser error as evidence.
		expect(savedAttempts.map((attempt) => attempt.status)).toEqual(["pending", "succeeded"])
		expect(savedAttempts[1]?.costDollars).toBeGreaterThan(0)
		expect(output).not.toHaveBeenCalled()
	} finally {
		mock.restore()
	}
})

test("a reservation ending at the dispatch deadline releases its hold without a request", async () => {
	const deadline = Date.now() + 1000
	spyOn(execution, "loadInspectionExecution").mockResolvedValue({
		grant: customerGrant,
		inspectionModel: "anthropicStandard",
		inspectionKind: "performance",
	})
	spyOn(execution, "inspectionGrant").mockResolvedValue(customerGrant)
	const invoke = spyOn(adapter, "invokeInspectionAdapter").mockResolvedValue(Response.json({}))
	// Advance the clock as the reservation returns.
	const savedAttempts: InspectionModelAttempt[] = []
	spyOn(modelCallRows, "saveInspectionAttempt").mockImplementation(async (attempt) => {
		savedAttempts.push(attempt)
		spyOn(Date, "now").mockReturnValue(deadline)
	})
	try {
		// Let the reservation consume all remaining time before sending.
		const modelCallResult = inspectionAttempt.run({ durable: true, deadline, metrics: {}, rates: {} }, () =>
			withInspectionCalls("customer", "finder", () =>
				inspectionFetch("customer", "high", fetch, "inspection")("http://litellm.test/v1/messages", { body: "{}" }),
			),
		)
		await expect(modelCallResult).rejects.toThrow("deadline")
		expect(invoke).not.toHaveBeenCalled()
		expect(savedAttempts.at(-1)).toMatchObject({ status: "failed", costDollars: 0 })
	} finally {
		mock.restore()
	}
})

test("a legacy platform Inspection holds an unconfirmed dispatch without sending it again", async () => {
	// Lose the response after the proxy could have accepted the request.
	const savedAttempts: InspectionModelAttempt[] = []
	const send = mock(async () => {
		throw Object.assign(new Error("dropped"), { code: "ECONNRESET" })
	})
	spyOn(modelPrices, "readLiteLLMModelPrices").mockResolvedValue(FABLE_PRICES)
	spyOn(Bun, "sleep").mockResolvedValue(undefined)
	try {
		// Keep the receipt pending even for an activity started before durable progress.
		const call = inspectionAttempt.run({ metrics: {}, rates: {}, deadline: Infinity }, () =>
			withInspectionCalls(
				"legacy",
				"finder",
				() => inspectionFetch("fixture", "high", send, "inspection")("https://fixture.invalid/"),
				async (attempt) => {
					savedAttempts.push(attempt)
				},
			),
		)
		await expect(call).rejects.toThrow("unconfirmed")
		expect(send).toHaveBeenCalledTimes(1)
		expect(savedAttempts.at(-1)).toMatchObject({ status: "pending", costDollars: null })
	} finally {
		mock.restore()
	}
})

test.each([502, 504])("a gateway %i cannot prove a platform call was free", async (status) => {
	// Lose the upstream result after the gateway accepted the call.
	const savedAttempts: InspectionModelAttempt[] = []
	const send = mock(async () => new Response("", { status }))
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
		await expect(call).rejects.toThrow("unconfirmed")
		expect(send).toHaveBeenCalledTimes(1)
		expect(savedAttempts.at(-1)).toMatchObject({ status: "pending", costDollars: null })
	} finally {
		mock.restore()
	}
})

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
	// force an ambiguous outcome on the connected provider.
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
