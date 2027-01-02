import type { ModelTokenPrices } from "@carlnotes/contracts/inspectionModelCalls"
import { SECURITY_INSPECTION_MODEL } from "@carlnotes/contracts/inspectionProviders"
import type { SkillRegistry } from "@carlnotes/contracts/packageSkills"
import { toInspectionModelAliases } from "./inspectionModelAliases"
import { toInspectionTokenCounts, toTokenCostDollars } from "./inspectionModelCallUsage"
import { configuredModelId, matchesProxyDeployment, readLiteLLMModelPrices } from "./litellmProxy"
import { fetchLiteLLMModel } from "./models"
import { FALLBACK_PROMPT_TEMPLATES, fetchPromptTemplate } from "./prompts/fetch"
import { stripFrontmatter, writePrompt } from "./prompts/write"

export const skillWriterTimeoutMs = 180_000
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

type WriterEvidence = Record<string, unknown> & {
	registry: SkillRegistry
	focus?: { pass: 1 | 2 | 3; sections: string[]; covered: string[] }
	// whether the text holds only fixes. the writer lists a fix without an entry
	fixesOnly?: boolean
}

// Shorten repeated hints only. Preserve the full source, fences and byte limit on every pass.
export function fitSkillWriterBody(evidence: WriterEvidence, encode: (source: WriterEvidence) => string) {
	const body = encode(evidence)
	const { focus } = evidence
	if (!focus || Buffer.byteLength(body) <= 36000) {
		return body
	}
	// Keep the start of each target paragraph in guide order while it fits.
	for (const length of [100, 48, 24]) {
		const sections = focus.sections.map((section) => section.slice(0, length))
		const covered = focus.covered.slice(0, Math.floor(length / 6))
		const compact = encode({ ...evidence, focus: { ...focus, sections, covered } })
		if (Buffer.byteLength(compact) <= 36000) {
			return compact
		}
	}
	// Retain the pass number for a source that fills the prompt on its own.
	return encode({ ...evidence, focus: { ...focus, sections: [], covered: [] } })
}

// Name the registries that read each instruction block. Every other registry reads the prompt without the block.
const REGISTRIES_BY_INSTRUCTION_BLOCK: Record<string, SkillRegistry[]> = {
	"part-checks": ["go", "pypi", "rubygems", "cargo", "nuget"],
	"go-checks": ["go"],
	"rust-checks": ["cargo"],
	"swift-checks": ["swift"],
}

/**
 * Returns the prompt with the instructions of the package's language alone. Call it before the untrusted text goes in.
 */
export function skillWriterTemplate(template: string, registry: SkillRegistry): string {
	return Object.entries(REGISTRIES_BY_INSTRUCTION_BLOCK).reduce(
		(remainingTemplate, [instructionBlock, blockRegistries]) =>
			blockRegistries.includes(registry)
				? remainingTemplate
				: remainingTemplate.replace(
						new RegExp(`<!-- ${instructionBlock} -->[\\s\\S]*?<!-- /${instructionBlock} -->\\r?\\n\\r?\\n`),
						"",
					),
		template,
	)
}

/** Bind the exact bytes and price snapshot to the hold before sending a single Messages request. */
export async function prepareSkillWriter(evidence: WriterEvidence, repair: unknown, kinds: readonly string[]) {
	const prices = await readLiteLLMModelPrices(skillWriterAlias)
	if (configuredModelId(prices) !== requiredWriter) {
		throw Error("Skill writer requires Opus 5.6")
	}
	// Keep every source and observation inside its own randomly delimited field.
	const { template: active } = await fetchPromptTemplate("extract-skill-entries")
	// Keep a rolling deployment on the rules included in its durable writer key.
	const bundled = FALLBACK_PROMPT_TEMPLATES["extract-skill-entries"]
	const template = stripFrontmatter(active).trim() === stripFrontmatter(bundled).trim() ? active : bundled
	const maxTokens = repair || evidence.fixesOnly ? 6000 : 13000
	const body = fitSkillWriterBody(evidence, (source) => {
		const prompt = writePrompt(
			skillWriterTemplate(template, evidence.registry),
			{ evidence: JSON.stringify(source), repair: JSON.stringify(repair ?? null) },
			{ inspectionKinds: kinds.join(", ") },
		)
		// Cache the instructions, because every request of a registry starts with the same instructions.
		const evidenceStartIndex = prompt.indexOf("\nEvidence\n")
		const promptBlocks = [
			{ type: "text", text: prompt.slice(0, evidenceStartIndex), cache_control: { type: "ephemeral" } },
			{ type: "text", text: prompt.slice(evidenceStartIndex) },
		]
		// Include framing and escaping when measuring the request.
		return JSON.stringify({
			model: skillWriterAlias,
			max_tokens: maxTokens,
			messages: [{ role: "user", content: promptBlocks }],
		})
	})
	// Refuse oversized repairs before reserving their cost.
	const requestBytes = Buffer.byteLength(body)
	if (repair && requestBytes > 36000) {
		return
	}
	const hold = skillWriterHold(requestBytes, maxTokens, prices)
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
		signal: AbortSignal.any([signal, AbortSignal.timeout(skillWriterTimeoutMs)]),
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
