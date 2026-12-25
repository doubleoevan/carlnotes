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
	readModelIdentity,
	toCallTokenPrices,
	toServedAlias,
} from "./litellmProxy"
import { ASTRA_PRICES, FABLE_PRICES } from "./modelPriceTestFixtures"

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
		expect(prices).toEqual(FABLE_PRICES)

		// the one request went to the proxy's model info on the master key
		expect(fetchSpy).toHaveBeenCalledTimes(1)
		expect(String(fetchSpy.mock.calls[0]?.[0])).toBe("http://litellm.test/model/info")
		expect(new Headers(fetchSpy.mock.calls[0]?.[1]?.headers).get("authorization")).toBe("Bearer master")
	} finally {
		fetchSpy.mockRestore()
	}
})

test("a refreshed route without a model ID cannot reuse the previous deployment identity", async () => {
	// Let the first snapshot expire with a complete deployment identity.
	const clockSpy = spyOn(Date, "now").mockReturnValue(1)
	const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json(MODEL_INFO))
	const inspectionAlias = "health-inspection-performance"
	try {
		expect(await readModelIdentity(inspectionAlias)).toHaveLength(64)
		clockSpy.mockReturnValue(600_000)
		// Keep rates available without attaching the earlier deployment to them.
		const routeWithoutModel = { model_name: inspectionAlias, model_info: MODEL_INFO.data[0]?.model_info }
		fetchSpy.mockResolvedValueOnce(Response.json({ data: [routeWithoutModel] }))
		expect(await readLiteLLMModelPrices(inspectionAlias)).toEqual(FABLE_PRICES)
		await expect(readModelIdentity(inspectionAlias)).rejects.toThrow("Inspection model identity unavailable")
	} finally {
		// Restore the clock and network for the next test.
		fetchSpy.mockRestore()
		clockSpy.mockRestore()
	}
})

test("an OpenAI route's long-context prices are read at the threshold its numeric keys name", async () => {
	// the four standard keys at 272K, beside a null threshold and the priority and batch prices LiteLLM adds
	const openaiModelInfo = {
		data: [
			{
				model_name: "health-inspection-openai-premium",
				litellm_params: { model: "openai/gpt-6.2-astra" },
				model_info: {
					input_cost_per_token: 0.000008,
					cache_read_input_token_cost: 0.0000004,
					cache_creation_input_token_cost: 0.00001,
					output_cost_per_token: 0.00004,
					input_cost_per_token_above_200k_tokens: null,
					input_cost_per_token_above_272k_tokens_priority: 0.000032,
					input_cost_per_token_above_272k_tokens: 0.000016,
					cache_read_input_token_cost_above_272k_tokens: 0.0000008,
					cache_creation_input_token_cost_above_272k_tokens: 0.00002,
					output_cost_per_token_above_272k_tokens: 0.00006,
				},
			},
		],
	}
	const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(Response.json(openaiModelInfo))
	try {
		expect(await readLiteLLMModelPrices("health-inspection-openai-premium")).toEqual(ASTRA_PRICES)
	} finally {
		fetchSpy.mockRestore()
	}
})

test("a call pays the long-context prices only once its prompt passes the threshold", () => {
	// 272,000 prompt tokens keep the short-context prices, and one more takes the long-context ones
	const { longContext: _longContext, ...shortContext } = ASTRA_PRICES
	const { promptTokenThreshold: _promptTokenThreshold, ...longContext } = ASTRA_PRICES.longContext
	expect(toCallTokenPrices(ASTRA_PRICES, 272_000)).toEqual(shortContext)
	expect(toCallTokenPrices(ASTRA_PRICES, 272_001)).toEqual(longContext)

	// a route with no long-context prices charges its one set at any size
	expect(toCallTokenPrices(FABLE_PRICES, 900_000)).toEqual(FABLE_PRICES)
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

test("bulk spend leaves out a key that the proxy no longer lists", async () => {
	// the proxy lists one of the two keys
	const token = createHash("sha256").update("listed").digest("hex")
	const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ info: [{ token, spend: 2 }] }))
	try {
		expect(await readLiteLLMSpends(["listed", "deleted"])).toEqual(new Map([["listed", 2]]))
	} finally {
		fetchSpy.mockRestore()
	}
})

test("bulk spend follows key identity across reordering and is null for missing identifiers", async () => {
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

test("the open source proxy keeps accounting without messages or requester addresses for 90 days", async () => {
	const liteLLMConfig = Bun.YAML.parse(await Bun.file("litellm-config.yaml").text()) as Record<
		string,
		Record<string, unknown>
	>
	expect(liteLLMConfig.general_settings).toMatchObject({
		database_url: "os.environ/DATABASE_URL",
		store_prompts_in_spend_logs: false,
		disable_requester_ip_address_logging: true,
		maximum_spend_logs_retention_period: "90d",
	})
	expect(liteLLMConfig.general_settings?.disable_spend_logs).not.toBe(true)
	expect(liteLLMConfig.litellm_settings?.turn_off_message_logging).toBe(true)
})

test.each([true, false])(
	"refuse ambiguous inspection targets even with a malformed deployment first=%s",
	async (isUnpricedRouteFirst) => {
		// Simulate a hidden target with incomplete pricing on the same alias.
		const pricedRoute = MODEL_INFO.data[0]
		const unpricedRoute = { ...pricedRoute, model_info: {} }
		const negativePriceRoute = {
			...pricedRoute,
			model_name: "health-inspection-invalid",
			model_info: { ...pricedRoute?.model_info, input_cost_per_token: -1 },
		}
		const modelInfoSpy = spyOn(globalThis, "fetch").mockResolvedValue(
			Response.json({
				data: [
					...(isUnpricedRouteFirst ? [unpricedRoute, pricedRoute] : [pricedRoute, unpricedRoute]),
					negativePriceRoute,
				],
			}),
		)
		try {
			await expect(readLiteLLMModelPrices("health-inspection-performance")).rejects.toThrow()
			await expect(readLiteLLMModelPrices("health-inspection-invalid")).rejects.toThrow()
		} finally {
			modelInfoSpy.mockRestore()
		}
	},
)
