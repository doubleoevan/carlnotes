// the model price test fixtures: Claude Fable 5.2's and GPT-6.2 Astra's prices per token, and the proxy's model info
// entry that lists an alias at a model's prices
import type { CallTokenPrices, ModelTokenPrices } from "@carlnotes/contracts/inspectionModelCalls"

// Claude Fable 5.2's prices per token: $8 input, $0.20 cache read, $10 cache write, and $40 output a million
export const FABLE_PRICES: CallTokenPrices = {
	inputCostPerToken: 0.000008,
	cacheReadInputTokenCost: 0.0000002,
	cacheCreationInputTokenCost: 0.00001,
	outputCostPerToken: 0.00004,
}

// GPT-6.2 Astra's prices per token: $8, $0.40, $10, and $40 a million, and $16, $0.80, $20, and $60 past 272K
export const ASTRA_PRICES = {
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
} satisfies ModelTokenPrices

/**
 * Returns the proxy's /model/info entry for an alias at a model's short-context prices, with the deployment's model id
 * if one is named.
 */
export function toModelInfoEntry({
	alias,
	prices,
	model,
}: {
	alias: string
	prices: CallTokenPrices
	model?: string
}): Record<string, unknown> {
	return {
		model_name: alias,
		...(model ? { litellm_params: { model } } : {}),
		model_info: {
			input_cost_per_token: prices.inputCostPerToken,
			cache_read_input_token_cost: prices.cacheReadInputTokenCost,
			cache_creation_input_token_cost: prices.cacheCreationInputTokenCost,
			output_cost_per_token: prices.outputCostPerToken,
		},
	}
}
/**
 * Rejects the primary route until a permitted alternate completes the fixture.
 */
export function inspectionFallbackResponse(aliases: string[], requestOptions?: RequestInit): Response {
	const { model } = JSON.parse(String(requestOptions?.body))
	aliases.push(model)
	return model === "health-inspection-standard-full"
		? Response.json({ id: "receipt", model: "claude-opus-4", usage: { input_tokens: 10, output_tokens: 5 } })
		: Response.json({}, { status: 401 })
}
