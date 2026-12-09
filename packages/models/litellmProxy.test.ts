// an alias's prices read from the proxy's model info: the four costs that litellm-config.yaml sets, kept for minutes,
// and an alias with no full price refused by name

import { afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import { createHash } from "node:crypto"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import {
	configuredModelId,
	forgetLiteLLMModelPrices,
	readLiteLLMModelPrices,
	readLiteLLMSpends,
	toServedAlias,
} from "./litellmProxy"

// the proxy's model info: one inspection alias with its four costs, and one alias with no cache write cost
const MODEL_INFO = {
	data: [
		{
			model_name: "health-inspection-performance",
			litellm_params: { model: "anthropic/claude-fable-5-2" },
			model_info: {
				input_cost_per_token: 0.000008,
				cache_read_input_token_cost: 0.0000002,
				cache_creation_input_token_cost: 0.00001,
				output_cost_per_token: 0.00004,
			},
		},
		{
			model_name: "chat-model",
			model_info: {
				input_cost_per_token: 0.000003,
				cache_read_input_token_cost: 0.0000003,
				cache_creation_input_token_cost: null,
				output_cost_per_token: 0.000015,
			},
		},
	],
}

// the proxy's url and key, and a fresh read for each test
let restoreEnv: () => void
beforeEach(() => {
	restoreEnv = saveEnvSettings(["LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])
	Bun.env.LITELLM_BASE_URL = "http://litellm.test"
	Bun.env.LITELLM_MASTER_KEY = "master"
	forgetLiteLLMModelPrices()
})

// the env and the read put back after each test
afterEach(() => {
	restoreEnv()
	forgetLiteLLMModelPrices()
})

test("an alias's prices are the four costs the proxy lists, read once for many calls", async () => {
	// every read answered from the one model info request
	const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(Response.json(MODEL_INFO))
	try {
		const prices = await readLiteLLMModelPrices("health-inspection-performance")
		expect(configuredModelId(prices)).toBe("anthropic/claude-fable-5-2")
		await readLiteLLMModelPrices("health-inspection-performance")
		expect(prices).toEqual({
			inputCostPerToken: 0.000008,
			cacheReadInputTokenCost: 0.0000002,
			cacheCreationInputTokenCost: 0.00001,
			outputCostPerToken: 0.00004,
		})

		// the one request went to the proxy's model info on the master key
		expect(fetchSpy).toHaveBeenCalledTimes(1)
		expect(String(fetchSpy.mock.calls[0]?.[0])).toBe("http://litellm.test/model/info")
		expect(new Headers(fetchSpy.mock.calls[0]?.[1]?.headers).get("authorization")).toBe("Bearer master")
	} finally {
		fetchSpy.mockRestore()
	}
})

test("an alias the proxy lists with fewer than four costs, or not at all, is refused by name", async () => {
	// neither alias can be charged, so neither call may start
	const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(Response.json(MODEL_INFO))
	try {
		await expect(readLiteLLMModelPrices("chat-model")).rejects.toThrow(
			"LiteLLM lists no input, cache read, cache write",
		)
		await expect(readLiteLLMModelPrices("code-inspection-model")).rejects.toThrow("code-inspection-model")
	} finally {
		fetchSpy.mockRestore()
	}
})

test("a failed read is not kept, so the next call reads again", async () => {
	// the first request fails and the second answers
	const fetchSpy = spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(new Response("down", { status: 503 }))
		.mockResolvedValue(Response.json(MODEL_INFO))
	try {
		await expect(readLiteLLMModelPrices("health-inspection-performance")).rejects.toThrow(
			"litellm model/info failed: 503",
		)
		expect((await readLiteLLMModelPrices("health-inspection-performance")).outputCostPerToken).toBe(0.00004)
		expect(fetchSpy).toHaveBeenCalledTimes(2)
	} finally {
		fetchSpy.mockRestore()
	}
})

test("a call is priced at the alias the proxy says served it, or at the alias it named without the header", () => {
	// a fallback names its own alias, and a response with no header keeps the named alias
	expect(toServedAlias({ "x-litellm-model-group": "code-inspection-model-fallback" }, "code-inspection-model")).toBe(
		"code-inspection-model-fallback",
	)
	expect(toServedAlias({}, "code-inspection-model")).toBe("code-inspection-model")
	expect(toServedAlias(undefined, "code-inspection-model")).toBe("code-inspection-model")
})

test("bulk spend follows key identity across reordering and falls back for missing identifiers", async () => {
	// Simulate the two proxy response formats without contacting the service.
	const hash = (key: string): string => createHash("sha256").update(key).digest("hex")
	const fetchSpy = spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(
			Response.json({
				info: [
					{ token: hash("second"), spend: 3 },
					{ key_hash: hash("first"), spend: 2 },
				],
			}),
		)
		.mockResolvedValueOnce(
			Response.json({
				info: [
					{ user_id: "first", spend: 2 },
					{ user_id: "second", spend: 3 },
				],
			}),
		)
	try {
		const keys = ["first", "second"]
		expect(await readLiteLLMSpends(keys)).toEqual(
			new Map([
				["first", 2],
				["second", 3],
			]),
		)
		expect(await readLiteLLMSpends(keys)).toBeNull()
	} finally {
		fetchSpy.mockRestore()
	}
})
