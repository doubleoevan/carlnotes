import type { ModelTokenPrices } from "@carlnotes/contracts/inspectionModelCalls"
import { SECURITY_INSPECTION_MODEL } from "@carlnotes/contracts/inspectionProviders"
import { toInspectionModelAliases } from "./inspectionModelAliases"
import { toInspectionTokenCounts, toTokenCostDollars } from "./inspectionModelCallUsage"
import { configuredModelId, matchesProxyDeployment, readLiteLLMModelPrices } from "./litellmProxy"
import { fetchLiteLLMModel } from "./models"
import { fetchPromptTemplate } from "./prompts/fetch"
import { writePrompt } from "./prompts/write"

const skillWriterAlias = toInspectionModelAliases("security", SECURITY_INSPECTION_MODEL).fullRead
const requiredWriter = "anthropic/claude-opus-5-6"

// Reserve the most expensive input form including framing and the full completion.
export function skillWriterHold(bytes: number, output: number, prices: ModelTokenPrices) {
	const inputPrice = Math.max(
		prices.inputCostPerToken,
		prices.cacheCreationInputTokenCost,
		prices.cacheReadInputTokenCost,
	)
	if (
		!(prices.outputCostPerToken > 0 && inputPrice > 0 && bytes > 0 && bytes <= 36000 && output > 0 && output <= 13000)
	) {
		throw Error("Unknown or excessive Skill writer cost")
	}
	// Round the worst-case token cost up to the next microdollar.
	const cost = (bytes * 2 + 4096) * inputPrice + output * prices.outputCostPerToken
	return Math.ceil(cost * 1e6) / 1e6
}

/** Bind the exact bytes and price snapshot to the hold before sending a single Messages request. */
export async function prepareSkillWriter(evidence: unknown, repair: unknown, kinds: readonly string[]) {
	const prices = await readLiteLLMModelPrices(skillWriterAlias)
	if (configuredModelId(prices) !== requiredWriter) {
		throw Error("Skill writer requires Opus 5.6")
	}
	// Keep every source and observation inside its own randomly delimited field.
	const { template } = await fetchPromptTemplate("extract-skill-entries")
	const prompt = writePrompt(
		template,
		{ evidence: JSON.stringify(evidence), repair: JSON.stringify(repair ?? null) },
		{ inspectionKinds: kinds.join(", ") },
	)
	const maxTokens = repair ? 3000 : 13000
	const body = JSON.stringify({
		model: skillWriterAlias,
		max_tokens: maxTokens,
		messages: [{ role: "user", content: prompt }],
	})
	const hold = skillWriterHold(Buffer.byteLength(body), maxTokens, prices)
	return { hold, send: (signal: AbortSignal, apiKey?: string) => sendSkillRequest(body, prices, signal, apiKey) }
}

async function sendSkillRequest(body: string, prices: ModelTokenPrices, signal: AbortSignal, apiKey?: string) {
	const key = apiKey ?? Bun.env.LITELLM_MASTER_KEY
	const base = Bun.env.LITELLM_BASE_URL
	if (!base || !key) {
		throw Error("Missing Skill writer route")
	}
	// Use the same Messages endpoint as Inspections without provider or model fallback.
	const response = await fetchLiteLLMModel(new URL("/v1/messages", base), {
		method: "POST",
		redirect: "error",
		body,
		signal: AbortSignal.any([signal, AbortSignal.timeout(180000)]),
		headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "anthropic-version": "2023-06-01" },
	})
	if (!response.ok) {
		throw Error(`Skill writer HTTP ${response.status}`)
	}
	// Reject another deployment or an unmetered response before accepting any advice.
	const answer = await response.json()
	const counts = answer.usage && toInspectionTokenCounts(answer.usage)
	if (!counts || !matchesProxyDeployment(prices, response)) {
		throw Error("Unverified Skill writer receipt")
	}
	// Compare deployment usage with the reported proxy charge.
	const measured = toTokenCostDollars(counts, prices)
	const reported = Number(response.headers.get("x-litellm-response-cost"))
	const cost = Math.ceil((reported > 0 ? reported : measured) * 1e6) / 1e6
	if (!Number.isSafeInteger(Math.round(cost * 1e6)) || cost <= 0) {
		throw Error("Unknown Skill writer spend")
	}
	// Read only text blocks from the verified answer.
	const text =
		answer.content
			?.filter((part: { type: string }) => part.type === "text")
			.map((part: { text: string }) => part.text)
			.join("") ?? ""
	return { text, cost, truncated: answer.stop_reason === "max_tokens" }
}
