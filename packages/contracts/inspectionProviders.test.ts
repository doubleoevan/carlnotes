import { expect, test } from "bun:test"
import {
	type ExecutionEvidence,
	evaluationVersion,
	inspectionEffort,
	inspectionProviderPause,
	inspectionRoles,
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
	expect(supportsInspectionExecution(model, evidence, "anthropic", "direct")).toBe(true)
	expect(supportsInspectionExecution(model, evidence, "openai", "direct")).toBe(false)
	expect(supportsInspectionExecution(model, { ...evidence, version: "old" }, "anthropic", "direct")).toBe(false)
	expect(supportsInspectionExecution({ ...model, id: "other" }, evidence, "anthropic", "direct")).toBe(false)
	expect(supportsInspectionExecution({ ...model, efforts: ["high"] }, evidence, "anthropic", "direct")).toBe(false)
	expect(inspectionEffort("incrementalRead", ["high"])).toBe("high")
	expect(inspectionEffort("script", ["high", "xhigh"])).toBe("high")
	expect(inspectionEffort("inspection", ["high", "xhigh"])).toBe("xhigh")
	expect(() => inspectionEffort("fullRead", [])).toThrow()
})
test("credentials reject custom endpoints, unsafe regions and author-supplied routing overrides", () => {
	const invalid = { provider: "openai", apiKey: "invalid-example", baseURL: "https://example.org" }
	expect(providerCredential.safeParse(invalid).success).toBe(false)
	expect(providerCredential.safeParse({ ...invalid, provider: "bedrock", region: "bad.example.org" }).success).toBe(
		false,
	)
	expect(
		providerCredential.safeParse({ provider: "anthropic", apiKey: "invalid-example", effort: "low" }).success,
	).toBe(false)
})
