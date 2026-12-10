import { expect, spyOn, test } from "bun:test"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import * as execution from "@carlnotes/db/inspectionExecution"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import {
	applyInspectionReceipt,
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
		await withInspectionCalls("gpt", "finder", async () => {
			expect(isUsingAnthropicInspectionOptions()).toBe(false)
			await withInspectionStep("finder", async () => {
				expect(isUsingAnthropicInspectionOptions()).toBe(false)
			})
		})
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
	expect(row.modelId).toBe("claude-fable-5-2")
	expect(row.modelSource).toBe("provider")
	expect(row.costDollars).toBeCloseTo(0.034612, 8)
	expect(row.effectiveLifetime).toBe("5m")
	expect(row.tokens).toMatchObject({ input: 4, cacheWrite: 3270, output: 47 })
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
	expect(failure.status).toBe("failed")
	expect(failure.costDollars).toBeCloseTo(0.0002, 8)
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
