import { expect, test } from "bun:test"
import {
	type ExecutionEvidence,
	evaluationVersion,
	inspectionEffort,
	inspectionProviderPause,
	inspectionRoles,
	isCustomerInspectionModelAllowed,
	isInspectionModelAllowed,
	isSecurityInspectionModelId,
	providerCredential,
	supportsInspectionExecution,
} from "./inspectionProviders"

test("provider errors expose only a safe reason and retain unknown charges", () => {
	expect([401, 402, 403, 404, 429, 502, undefined].map(inspectionProviderPause)).toEqual([
		"access",
		"credit",
		"entitlement",
		"entitlement",
		"rate",
		"unconfirmed",
		"unconfirmed",
	])
})
test("unsupported effort, other providers, removed versions and old evaluations cannot unlock execution", () => {
	const evidence: ExecutionEvidence = {
		provider: "anthropic",
		modelId: "candidate",
		context: "direct",
		version: evaluationVersion,
		passed: true,
		recommended: true,
		roles: [...inspectionRoles],
		efforts: ["high", "xhigh"],
	}
	const model = { id: evidence.modelId, efforts: null }

	// execution needs the evaluated model, provider, version, and efforts
	expect(supportsInspectionExecution(model, evidence, "anthropic", "direct")).toBe(true)
	expect(supportsInspectionExecution(model, evidence, "openai", "direct")).toBe(false)
	expect(supportsInspectionExecution(model, { ...evidence, version: "old" }, "anthropic", "direct")).toBe(false)
	expect(supportsInspectionExecution({ ...model, id: "other" }, evidence, "anthropic", "direct")).toBe(false)
	expect(supportsInspectionExecution({ ...model, efforts: ["high"] }, evidence, "anthropic", "direct")).toBe(false)

	// each role picks its effort from the evaluated efforts, and an empty list throws
	expect(inspectionEffort("incrementalRead", ["high"])).toBe("high")
	expect(inspectionEffort("script", ["high", "xhigh"])).toBe("high")
	expect(inspectionEffort("inspection", ["high", "xhigh"])).toBe("xhigh")
	expect(() => inspectionEffort("fullRead", [])).toThrow()
})
test("credentials reject custom endpoints, unsafe regions and author-supplied routing overrides", () => {
	// a custom endpoint, an unsafe region, and a routing override are each invalid
	const invalid = { provider: "openai", apiKey: "invalid-example", baseURL: "https://example.org" }
	expect(providerCredential.safeParse(invalid).success).toBe(false)
	expect(providerCredential.safeParse({ ...invalid, provider: "bedrock", region: "bad.example.org" }).success).toBe(
		false,
	)
	expect(
		providerCredential.safeParse({ provider: "anthropic", apiKey: "invalid-example", effort: "low" }).success,
	).toBe(false)
})

test("the Security allowlist accepts Claude Opus in each provider's ID form and refuses every other model", () => {
	// Opus with provider prefixes, region prefixes and version suffixes
	for (const modelId of [
		"claude-opus-5-5",
		"anthropic.claude-opus-5-5-v1:0",
		"us.anthropic.claude-opus-5-5-v1:0",
		"claude-opus-5-5@20261001",
		"anthropic/claude-opus-5-5",
	]) {
		expect(isSecurityInspectionModelId(modelId)).toBe(true)
	}

	// Fable, Sonnet, Haiku and OpenAI models, and a name that only mentions Opus
	for (const modelId of [
		"claude-fable-5-2",
		"anthropic.claude-sonnet-5-5-v1:0",
		"claude-haiku-5-5@20261001",
		"gpt-6.2-astra",
		"o9-opus-mini",
		"my-claude-opus-proxy-to-gpt",
	]) {
		expect(isSecurityInspectionModelId(modelId)).toBe(false)
	}
})

test("Security allows the platform's Opus model and Opus on Anthropic, Bedrock and Vertex keys alone", () => {
	// the platform models
	expect(isInspectionModelAllowed("security", "anthropicStandard")).toBe(true)
	for (const inspectionModel of ["anthropicPremium", "openaiPremium", "openaiStandard"] as const) {
		expect(isInspectionModelAllowed("security", inspectionModel)).toBe(false)
		expect(isInspectionModelAllowed("performance", inspectionModel)).toBe(true)
	}

	// the own-key providers, where OpenAI never serves Security
	for (const inspectionProvider of ["anthropic", "bedrock", "vertex"] as const) {
		expect(isCustomerInspectionModelAllowed("security", inspectionProvider, "claude-opus-5-5")).toBe(true)
		expect(isCustomerInspectionModelAllowed("security", inspectionProvider, "claude-fable-5-2")).toBe(false)
	}
	expect(isCustomerInspectionModelAllowed("security", "openai", "claude-opus-5-5")).toBe(false)
	expect(isCustomerInspectionModelAllowed("quality", "openai", "gpt-6.2-astra")).toBe(true)
})
