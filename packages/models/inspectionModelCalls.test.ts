import { expect, mock, spyOn, test } from "bun:test"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import * as execution from "@carlnotes/db/inspectionExecution"
import * as modelCallRows from "@carlnotes/db/inspectionModelCalls"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import {
	applyInspectionReceipt,
	inspectionFetch,
	isUsingAnthropicInspectionOptions,
	withInspectionCalls,
	withInspectionStep,
} from "./inspectionModelCalls"
import { forgetLiteLLMModelPrices } from "./litellmProxy"

function receipt(): InspectionModelAttempt {
	return {
		id: "attempt",
		inspectionId: "inspection",
		logicalCallId: "call",
		attempt: 1,
		role: "finder",
		payer: "platform",
		step: 1,
		subject: "databaseQueries",
		status: "pending",
		requestedLifetime: "5m",
		effectiveLifetime: null,
		alias: "health-inspection-performance-full",
		effort: "high",
		startedAt: 0,
		durationMs: null,
		rates: {
			inputCostPerToken: 0.000008,
			outputCostPerToken: 0.00004,
			cacheCreationInputTokenCost: 0.00001,
			cacheReadInputTokenCost: 0.0000002,
		},
		tokens: null,
		receipt: null,
		costDollars: null,
		tools: [],
	}
}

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
			rates: receipt().rates,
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

test("the first baseline receipt keeps the measured five-minute writes separate from ordinary input", async () => {
	const row = receipt()
	const response = Response.json({
		id: "private-id",
		model: "claude-fable-5-2",
		usage: {
			input_tokens: 4,
			cache_creation_input_tokens: 3270,
			cache_read_input_tokens: 0,
			output_tokens: 47,
			cache_creation: { ephemeral_5m_input_tokens: 3270, ephemeral_1h_input_tokens: 0 },
		},
		content: "private-content",
	})
	await applyInspectionReceipt(row, response)

	// the row keeps the provider's model, the cost, and the five-minute lifetime
	expect(row.modelId).toBe("claude-fable-5-2")
	expect(row.modelSource).toBe("provider")
	expect(row.costDollars).toBeCloseTo(0.034612, 8)
	expect(row.effectiveLifetime).toBe("5m")
	expect(row.tokens).toMatchObject({ input: 4, cacheWrite: 3270, output: 47 })

	// no private text reaches the row, and the response body still reads
	expect(JSON.stringify(row)).not.toContain("private-")
	expect((await response.json()).id).toBe("private-id")
})
test("unsupported counters are unknown, an inclusive prompt counts cached input once", async () => {
	const row = receipt()
	await applyInspectionReceipt(
		row,
		Response.json({
			usage: { prompt_tokens: 900, completion_tokens: 80, prompt_tokens_details: { cached_tokens: 700 } },
		}),
	)
	expect(row.tokens).toEqual({
		input: 200,
		output: 80,
		cacheRead: 700,
		cacheWrite: null,
		fiveMinuteWrites: null,
		hourWrites: null,
	})
	expect(row.effectiveLifetime).toBeNull()
})
test("HTTP failure keeps billed usage, and a missing receipt is never charged as zero", async () => {
	const failure = receipt()
	await applyInspectionReceipt(
		failure,
		Response.json({ usage: { input_tokens: 25, output_tokens: 0 }, error: "secret" }, { status: 500 }),
	)

	// a failed response keeps the cost of its billed usage
	expect(failure.status).toBe("failed")
	expect(failure.costDollars).toBeCloseTo(0.0002, 8)

	// a response with no usage stays unpriced
	const unknown = receipt()
	await applyInspectionReceipt(unknown, new Response("not JSON", { status: 429 }))
	expect(unknown.status).toBe("failed")
	expect(unknown.costDollars).toBeNull()
	expect(unknown.tokens).toBeNull()
})
test("an alias, arbitrary response text or a private model path never becomes the model ID", async () => {
	for (const model of [
		"code-inspection-model",
		"https://example.com/secret",
		"projects/123/models/private",
		"claude-foo with prose",
	]) {
		const row = receipt()
		await applyInspectionReceipt(row, Response.json({ model }))
		expect(row.modelId).toBeUndefined()
	}
})

test("the configured model follows the served fallback and survives later alias changes", async () => {
	// Simulate a proxy that returns only its alias in the model field.
	const restore = saveEnvSettings(["LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])
	Bun.env.LITELLM_BASE_URL = "http://litellm.test"
	Bun.env.LITELLM_MASTER_KEY = "test"
	forgetLiteLLMModelPrices()

	// the fallback alias's model info names Claude Opus
	const alias = "code-inspection-model-fallback"
	const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
		Response.json({
			data: [
				{
					model_name: alias,
					litellm_params: { model: "anthropic/claude-opus-5-5" },
					model_info: {
						input_cost_per_token: 0.000004,
						output_cost_per_token: 0.00002,
						cache_read_input_token_cost: 0.0000002,
						cache_creation_input_token_cost: 0.000005,
					},
				},
			],
		}),
	)
	try {
		const row = receipt()
		await applyInspectionReceipt(
			row,
			Response.json({ model: "code-inspection-model" }, { headers: { "x-litellm-model-group": alias } }),
			alias,
		)

		// the row keeps the configured model after the prices are forgotten
		forgetLiteLLMModelPrices()
		expect(row).toMatchObject({ modelId: "claude-opus-5-5", modelSource: "configured", alias })
	} finally {
		fetchSpy.mockRestore()
		forgetLiteLLMModelPrices()
		restore()
	}
})

test("mixed lifetime counts survive multiple provider iterations", async () => {
	const row = receipt()
	const iterations = [5, 0].map((n) => ({
		input_tokens: 1,
		output_tokens: 2,
		cache_creation_input_tokens: 5,
		cache_read_input_tokens: 12,
		cache_creation: { ephemeral_5m_input_tokens: n, ephemeral_1h_input_tokens: 5 - n },
	}))
	await applyInspectionReceipt(row, Response.json({ usage: { iterations } }))
	expect(row.tokens).toEqual({ input: 2, output: 4, cacheWrite: 10, cacheRead: 24, hourWrites: 5, fiveMinuteWrites: 5 })
	expect(row.effectiveLifetime).toBe("mixed")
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
			forgetLiteLLMModelPrices()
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
		forgetLiteLLMModelPrices()
		restore()
	}
})

test("a Security call on an own key refuses an OpenAI grant before any request or row", async () => {
	// a customer-paid Security inspection whose grant names an OpenAI model
	const securityGrant = {
		ownerId: "owner",
		version: 1,
		credential: { provider: "openai" as const, apiKey: "fixture" },
		modelId: "gpt-6.2-astra",
		efforts: ["high" as const],
		rates: receipt().rates,
		monthlyLimitCents: 1000,
	}
	const loadExecutionSpy = spyOn(execution, "loadInspectionExecution").mockResolvedValue({
		grant: securityGrant,
		inspectionModel: "anthropicStandard",
		inspectionKind: "security",
	})
	const grantSpy = spyOn(execution, "inspectionGrant").mockResolvedValue(securityGrant)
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
