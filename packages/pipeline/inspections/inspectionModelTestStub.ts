// the stubbed inspection model the inspection tests share: a turn's usage, a turn that ends with text, a lost response,
// and the spies that send each request to the test's own function and price it at Claude Fable 5.2's rates
import { spyOn } from "bun:test"
import type { InspectionModelRole } from "@carlnotes/models/inspectionModelAliases"
import * as models from "@carlnotes/models/models"

// Claude Fable 5.2's four prices per token, as the proxy lists them for the health-inspection-performance aliases
const STUB_PRICES = {
	inputCostPerToken: 0.000008,
	cacheReadInputTokenCost: 0.0000002,
	cacheCreationInputTokenCost: 0.00001,
	outputCostPerToken: 0.00004,
}

// the performance kind's alias for each role, as inspectionModelAliases.ts maps them
const STUB_ALIASES: Record<InspectionModelRole, string> = {
	fullRead: "health-inspection-performance-full",
	incrementalRead: "health-inspection-performance-incremental",
	inspection: "health-inspection-performance",
	inspectionFindingTitles: "health-inspection-finding-titles",
}

/**
 * Returns a turn's usage, where 25,000 output tokens cost a dollar at the stubbed prices.
 */
export function toStubUsage(outputTokens = 10): models.Anthropic.Beta.BetaUsage {
	const usage = { input_tokens: 100, output_tokens: outputTokens, cache_read_input_tokens: 50 }
	return { ...usage, cache_creation_input_tokens: 0 } as models.Anthropic.Beta.BetaUsage
}

/**
 * Returns a turn that ends with text, or a refusal.
 */
export function toStubTextTurn(text: string, stopReason = "end_turn"): Partial<models.Anthropic.Beta.BetaMessage> {
	return { stop_reason: stopReason, content: [{ type: "text", text }], usage: toStubUsage() } as never
}

/**
 * Returns the error that the model client throws for a lost response.
 */
export function toLostResponseError(): Error {
	return new Error("Connection error.", { cause: new Error("Inspection response lost") })
}

/**
 * Stubs the inspection model so each request goes to the function, which returns the turn, on the role's alias and at
 * the stubbed prices.
 */
export function stubInspectModel(
	create: (request: Record<string, unknown>) => Promise<unknown>,
	isUsingAnthropicOptions = true,
): void {
	const client = { beta: { messages: { create } } } as unknown as models.Anthropic
	spyOn(models, "inspectModel").mockImplementation((_inspectionKind, _litellmApiKey, role = "inspection") => ({
		client,
		aiModelAlias: STUB_ALIASES[role],
		isUsingAnthropicOptions,
	}))
	spyOn(models, "readInspectionModelPrices").mockResolvedValue(STUB_PRICES)
}
