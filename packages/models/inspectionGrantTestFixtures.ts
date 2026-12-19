import { FABLE_PRICES } from "./modelPriceTestFixtures"

// Share one connected account across retries and Security tests.
export const customerGrant = {
	ownerId: "owner",
	version: 1,
	credential: { provider: "openai" as const, apiKey: "fixture" },
	modelId: "gpt-6.2-astra",
	efforts: ["high" as const],
	rates: FABLE_PRICES,
	monthlyLimitCents: 1000,
}
