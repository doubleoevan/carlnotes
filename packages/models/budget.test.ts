// what the paid calls cost at their rates
import { describe, expect, test } from "bun:test"
import {
	aliasModelCost,
	cheapModelCost,
	inspectModelCost,
	maxChatCallDollars,
	premiumModelCost,
	speechCost,
	toSecurityChatSpend,
	transcriptionCost,
} from "./budget"
import { ASTRA_PRICES, FABLE_PRICES } from "./modelPriceTestFixtures"

test("premium scoring prices input and output at the configured model rates", () => {
	expect(premiumModelCost({ inputTokens: 7500, outputTokens: 8192 })).toBeCloseTo(0.0465448, 7)
	expect(premiumModelCost({ inputTokens: 30_000, outputTokens: 8192 })).toBeGreaterThan(0.046544)
	expect(premiumModelCost({ totalTokens: 15692 })).toBeCloseTo(0.0690448, 7)
})

test("price all input, cached input and output tokens against each deployed alias", async () => {
	const config = Bun.YAML.parse(await Bun.file(new URL("../../litellm-config.yaml", import.meta.url)).text()) as {
		model_list: Array<{
			model_name: string
			litellm_params: {
				input_cost_per_token: number
				cache_read_input_token_cost: number
				output_cost_per_token: number
			}
		}>
	}
	for (const [alias, price] of [
		["cheap-model", cheapModelCost],
		["score-model", premiumModelCost],
	] as const) {
		// Read the deployed rates independently of the app estimate.
		const route = config.model_list.find((row) => row.model_name === alias)?.litellm_params
		if (!route) {
			throw Error("Missing model")
		}
		const usage = {
			inputTokens: 1000,
			inputTokenDetails: { cacheReadTokens: 600 },
			outputTokens: 200,
			outputTokenDetails: { reasoningTokens: 150 },
		}
		const expected =
			400 * route.input_cost_per_token + 600 * route.cache_read_input_token_cost + 200 * route.output_cost_per_token
		expect(price(usage)).toBeCloseTo(expected, 12)
		expect(price({ totalTokens: 1200 })).toBeCloseTo(1200 * route.output_cost_per_token, 12)
	}
})

describe("a speech call's cost", () => {
	// a million text input tokens and a million audio output tokens, to read the rates off the result
	const speechUsage = { inputTokens: 1_000_000, audioTokens: 1_000_000 }

	test("uses the 2026 rates through the end of 2026, and flex halves the text input alone", () => {
		// price a call from the last second of 2026 on each tier
		const recordedAt = new Date("2026-12-31T23:59:59Z")
		expect(speechCost({ speechTier: "standard", ...speechUsage, recordedAt })).toBeCloseTo(9.5)
		expect(speechCost({ speechTier: "flex", ...speechUsage, recordedAt })).toBeCloseTo(9.25)
	})

	test("doubles both tiers from January 1, 2027 UTC", () => {
		// price a call from the first second of 2027 on each tier
		const recordedAt = new Date("2027-01-01T00:00:00Z")
		expect(speechCost({ speechTier: "standard", ...speechUsage, recordedAt })).toBeCloseTo(19)
		expect(speechCost({ speechTier: "flex", ...speechUsage, recordedAt })).toBeCloseTo(18.5)
	})
})

describe("a transcription call's cost", () => {
	test("prices the audio input at $2 a million tokens and the transcript output at $12", () => {
		// a million audio input tokens and a million transcript output tokens, to read the rates off the result
		expect(transcriptionCost({ inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBeCloseTo(14)

		// a minute of speech at about 32 tokens a second and a sentence of about 20 tokens cost under a cent
		expect(transcriptionCost({ inputTokens: 1_920, outputTokens: 20 })).toBeCloseTo(0.00408)
	})
})

describe("an inspection alias's Anthropic call", () => {
	test("prices a cache read and a cache write apart from the uncached input, at the alias's prices", () => {
		// a million tokens of each kind at $8 input, $0.20 cache read, $10 cache write, and $40 output
		const usage = {
			input_tokens: 1_000_000,
			cache_read_input_tokens: 1_000_000,
			cache_creation_input_tokens: 1_000_000,
			output_tokens: 1_000_000,
		}
		expect(inspectModelCost(usage, FABLE_PRICES)).toBeCloseTo(58.2, 6)
		expect(
			inspectModelCost({ input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 1_000_000 }, FABLE_PRICES),
		).toBeCloseTo(0.2, 6)
		expect(
			inspectModelCost({ input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 1_000_000 }, FABLE_PRICES),
		).toBeCloseTo(10, 6)

		// the same usage on an alias moved to Claude Opus 5.5 is priced at that model's rates
		const opusPrices = { ...FABLE_PRICES, inputCostPerToken: 0.000004, cacheCreationInputTokenCost: 0.000005 }
		expect(inspectModelCost(usage, { ...opusPrices, outputCostPerToken: 0.00002 })).toBeCloseTo(29.2, 6)
	})

	test("prices each sampling pass of a call that compacted, the compaction among them", () => {
		// the compaction pass and the message pass are both charged, whatever the top-level fields say
		const usage = {
			input_tokens: 10,
			output_tokens: 10,
			iterations: [
				{ input_tokens: 0, cache_read_input_tokens: 300_000, output_tokens: 5_000 },
				{ input_tokens: 20_000, cache_creation_input_tokens: 20_000, output_tokens: 1_000 },
			],
		}
		expect(inspectModelCost(usage, FABLE_PRICES)).toBeCloseTo(0.06 + 0.2 + 0.16 + 0.2 + 0.04, 6)
	})
})

describe("an OpenAI inspection alias's call past 272K prompt tokens", () => {
	test("prices every token at the long-context prices", () => {
		// 300,000 prompt tokens: 20,000 uncached and 280,000 cache reads, $0.664 where short prices would charge $0.352
		const usage = { input_tokens: 20_000, cache_read_input_tokens: 280_000, output_tokens: 2_000 }
		expect(inspectModelCost(usage, ASTRA_PRICES)).toBeCloseTo(0.32 + 0.224 + 0.12, 6)

		// the same call through the AI SDK's usage
		const aiSdkUsage = {
			inputTokens: 300_000,
			inputTokenDetails: { noCacheTokens: 20_000, cacheReadTokens: 280_000, cacheWriteTokens: 0 },
			outputTokens: 2_000,
			outputTokenDetails: { textTokens: undefined, reasoningTokens: undefined },
			totalTokens: 302_000,
		}
		expect(aliasModelCost(aiSdkUsage, ASTRA_PRICES)).toBeCloseTo(0.664, 6)
	})

	test("keeps the short-context prices at 272,000 prompt tokens, and a Claude alias's one set at any size", () => {
		// 272,000 prompt tokens are short context
		const usage = { input_tokens: 2_000, cache_read_input_tokens: 270_000, output_tokens: 1_000 }
		expect(inspectModelCost(usage, ASTRA_PRICES)).toBeCloseTo(0.016 + 0.108 + 0.04, 6)

		// Claude Fable 5.2 lists no long-context prices, so 900,000 prompt tokens pay its one set
		const longUsage = { input_tokens: 900_000, output_tokens: 0 }
		expect(inspectModelCost(longUsage, FABLE_PRICES)).toBeCloseTo(7.2, 6)
	})
})

describe("an alias's AI SDK call", () => {
	test("prices its uncached input, cache reads, cache writes, and output at the alias's prices", () => {
		// Claude Sonnet 5.5 at $2 input, $0.10 cache read, $2.50 cache write, and $10 output a million tokens
		const sonnetPrices = {
			inputCostPerToken: 0.000002,
			cacheReadInputTokenCost: 0.0000001,
			cacheCreationInputTokenCost: 0.0000025,
			outputCostPerToken: 0.00001,
		}
		const usage = {
			inputTokens: 3_000_000,
			inputTokenDetails: { noCacheTokens: 1_000_000, cacheReadTokens: 1_000_000, cacheWriteTokens: 1_000_000 },
			outputTokens: 1_000_000,
			outputTokenDetails: { textTokens: undefined, reasoningTokens: undefined },
			totalTokens: 4_000_000,
		}
		expect(aliasModelCost(usage, sonnetPrices)).toBeCloseTo(2 + 0.1 + 2.5 + 10, 6)

		// a usage with no breakdown prices all its input as uncached
		const plainUsage = {
			...usage,
			inputTokenDetails: { noCacheTokens: undefined, cacheReadTokens: undefined, cacheWriteTokens: undefined },
		}
		expect(aliasModelCost(plainUsage, sonnetPrices)).toBeCloseTo(6 + 10, 6)
	})
})

describe("a chat call", () => {
	// Claude Opus 5.5 at $4 input, $0.20 cache read, $5 cache write, and $20 output a million tokens
	const securityChatPrices = {
		inputCostPerToken: 0.000004,
		cacheReadInputTokenCost: 0.0000002,
		cacheCreationInputTokenCost: 0.000005,
		outputCostPerToken: 0.00002,
	}

	test("reserves its tokens at the chat rate, or on a Security Topic at the Security chat alias's prices", () => {
		// a million tokens in and out at the $4 chat rate
		expect(maxChatCallDollars({ inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBeCloseTo(18, 6)

		// the same tokens with each input token at the cache write price, the higher input price
		expect(maxChatCallDollars({ inputTokens: 1_000_000, outputTokens: 1_000_000, securityChatPrices })).toBeCloseTo(
			5 + 20,
			6,
		)
	})

	test("spends its tokens at the Security chat alias's prices, or nothing apart from the chat rate", () => {
		// one Security call of two million cached reads and a million of output
		const usage = {
			inputTokens: 2_000_000,
			inputTokenDetails: { noCacheTokens: 0, cacheReadTokens: 2_000_000, cacheWriteTokens: 0 },
			outputTokens: 1_000_000,
			outputTokenDetails: { textTokens: undefined, reasoningTokens: undefined },
			totalTokens: 3_000_000,
		}
		const securityChatSpend = toSecurityChatSpend(usage, securityChatPrices)
		expect(securityChatSpend?.totalTokens).toBe(3_000_000)
		expect(securityChatSpend?.costDollars).toBeCloseTo(0.4 + 20, 6)

		// a call with no Security chat prices has no Security spend
		expect(toSecurityChatSpend(usage, null)).toBeUndefined()
	})
})
