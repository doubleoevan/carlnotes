import { expect, spyOn, test } from "bun:test"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { applyInspectionReceipt, toTokenCostDollars } from "./inspectionModelCallUsage"
import { forgetLiteLLMModelPrices } from "./litellmProxy"

// a pending attempt at Claude Fable 5.2's prices, before its response arrives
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

test("a recorded call past 272K prompt tokens costs the long-context prices its rates include", () => {
	// GPT-6.2 Astra's rates, and a call of 20,000 uncached, 280,000 cache read, and 2,000 output tokens
	const rates = {
		inputCostPerToken: 0.000008,
		cacheReadInputTokenCost: 0.0000004,
		cacheCreationInputTokenCost: 0.00001,
		outputCostPerToken: 0.00004,
		longContext: {
			inputCostPerToken: 0.000016,
			cacheReadInputTokenCost: 0.0000008,
			cacheCreationInputTokenCost: 0.00002,
			outputCostPerToken: 0.00006,
			promptTokenThreshold: 272_000,
		},
	}
	const tokens = { input: 20_000, output: 2_000, cacheRead: 280_000, cacheWrite: 0, fiveMinuteWrites: 0, hourWrites: 0 }
	expect(toTokenCostDollars(tokens, rates)).toBeCloseTo(0.664, 6)

	// 8,000 fewer cache reads leave the prompt at 272,000 tokens, which pays the short-context prices
	expect(toTokenCostDollars({ ...tokens, cacheRead: 252_000 }, rates)).toBeCloseTo(0.16 + 0.1008 + 0.08, 6)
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
					litellm_params: { model: "anthropic/claude-opus-5-6" },
					model_info: {
						id: "deployment-one",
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
		row.modelId = "claude-fable-5-2"
		await applyInspectionReceipt(
			row,
			Response.json({ model: "code-inspection-model" }, { headers: { "x-litellm-model-group": alias } }),
			alias,
		)

		// the row keeps the configured model after the prices are forgotten
		forgetLiteLLMModelPrices()
		expect(row).toMatchObject({ modelId: "claude-opus-5-6", modelSource: "configured", alias })
		// Confirm the model only for a response bearing the expected deployment identifier.
		for (const id of ["deployment-one", "other"]) {
			await applyInspectionReceipt(row, Response.json({ model: alias }, { headers: { "x-litellm-model-id": id } }))
			expect(row.modelSource).toBe(id === "deployment-one" ? "proxyReceipt" : "configured")
			expect(JSON.stringify(row)).not.toContain("deployment-one")
		}
	} finally {
		// Restore the test environment and forget the simulated deployment.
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
