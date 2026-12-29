// the inspection aliases: every Security role and script alias runs Claude Opus in the proxy's config, the OpenAI
// routes name their long-context prices, and a Security inspection bound to another model throws before a call
import { expect, spyOn, test } from "bun:test"
import { OPENAI_SHORT_PROMPT_TOKEN_LIMIT } from "@carlnotes/contracts/inspectionEstimates"
import * as execution from "@carlnotes/db/inspectionExecution"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import {
	hasSharedReadDeployments,
	SECURITY_INSPECTION_ALIASES,
	toInspectionModelAliases,
} from "./inspectionModelAliases"
import { currentInspectionModel, withInspectionCalls } from "./inspectionModelCalls"
import * as proxy from "./litellmProxy"
import { inspectionScriptModel, inspectModel } from "./models"

test("require the proved reader and analyzer versions even when the aliases still match", async () => {
	const model = "anthropicStandard"
	const current = "anthropic/claude-opus-5-6"
	const previous = "anthropic/claude-opus-5-5"
	const deployments = spyOn(proxy, "configuredModelId")
	const prices = spyOn(proxy, "readLiteLLMModelPrices").mockResolvedValue(
		{} as Awaited<ReturnType<typeof proxy.readLiteLLMModelPrices>>,
	)
	try {
		// Refuse either older deployment before looking up a saved note.
		deployments.mockReturnValueOnce(current).mockReturnValueOnce(previous)
		expect(await hasSharedReadDeployments("security", model)).toBeFalse()
		deployments.mockReturnValueOnce(previous)
		expect(await hasSharedReadDeployments("performance", model)).toBeFalse()
		deployments.mockReturnValue(current)
		expect(await hasSharedReadDeployments("quality", model)).toBeTrue()
		// Unavailable routes and unrelated models retain normal planning.
		prices.mockRejectedValueOnce(Error("missing route"))
		expect(await hasSharedReadDeployments("performance", model)).toBeFalse()
		expect(await hasSharedReadDeployments("performance", "openaiStandard")).toBeFalse()
	} finally {
		deployments.mockRestore()
		prices.mockRestore()
	}
})

test("every Security role, the script included, resolves to a Security alias that the proxy runs on Claude Opus", async () => {
	// a platform-paid Security inspection bound to Claude Opus
	const restoreEnv = saveEnvSettings(["LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])
	Bun.env.LITELLM_BASE_URL = "http://litellm.test"
	Bun.env.LITELLM_MASTER_KEY = "master"
	const loadExecutionSpy = spyOn(execution, "loadInspectionExecution").mockResolvedValue({
		grant: null,
		inspectionModel: "anthropicStandard",
		inspectionKind: "security",
	})
	const litellmConfig = Bun.YAML.parse(await Bun.file("litellm-config.yaml").text()) as {
		model_list: { model_name: string; litellm_params: { model: string } }[]
	}
	try {
		await withInspectionCalls("security", "finder", async () => {
			// each role and the script name a Security alias, never the shared Haiku titles or a Fable route
			const roleAliases = (["fullRead", "incrementalRead", "inspection", "inspectionFindingTitles"] as const).map(
				(inspectionCallRole) => inspectModel("security", undefined, inspectionCallRole).aiModelAlias,
			)
			expect(roleAliases).toEqual([
				"health-inspection-security-full",
				"health-inspection-security-incremental",
				"health-inspection-security",
				"health-inspection-security-titles",
			])
			const scriptModel = inspectionScriptModel()
			expect(scriptModel.aiModelAlias).toBe("health-inspection-standard-full")
			expect(scriptModel.fallbackAiModelAlias).toBeUndefined()

			// the proxy's config runs every one of those aliases on Claude Opus
			for (const aiModelAlias of [...roleAliases, scriptModel.aiModelAlias]) {
				expect(SECURITY_INSPECTION_ALIASES).toContain(aiModelAlias)
				const configuredModel = litellmConfig.model_list.find((modelEntry) => modelEntry.model_name === aiModelAlias)
					?.litellm_params.model
				expect(configuredModel).toStartWith("anthropic/claude-opus-")
			}
		})
	} finally {
		// the loader and the env settings put back
		loadExecutionSpy.mockRestore()
		restoreEnv()
	}
})

test("every OpenAI inspection route names its four long-context prices at the threshold the estimate uses", async () => {
	// the inspection routes on an OpenAI model, with their anchors merged
	const litellmConfig = Bun.YAML.parse(await Bun.file("litellm-config.yaml").text()) as {
		model_list: { model_name: string; litellm_params: Record<string, unknown> }[]
	}
	const openaiRoutes = litellmConfig.model_list.filter(
		(modelEntry) =>
			modelEntry.model_name.startsWith("health-inspection-") &&
			String(modelEntry.litellm_params.model).startsWith("openai/"),
	)
	expect(openaiRoutes.length).toBe(6)

	// Check the three roles of each platform slot against its public ID and both price tiers.
	const longContextSuffix = `_above_${OPENAI_SHORT_PROMPT_TOKEN_LIMIT / 1000}k_tokens`
	const tokenPriceKeys = [
		"input_cost_per_token",
		"cache_read_input_token_cost",
		"cache_creation_input_token_cost",
		"output_cost_per_token",
	]
	for (const [openaiTier, providerModelId, shortContextPrices, longContextPrices] of [
		["premium", "openai/gpt-6.2-astra", [8, 0.4, 10, 40], [16, 0.8, 20, 60]],
		["standard", "openai/gpt-6.2-sol", [2, 0.1, 2.5, 10], [4, 0.2, 5, 15]],
	] as const) {
		// Match by alias so a duplicated entry cannot hide a missing role.
		for (const [roleSuffix, reasoningEffort] of [
			["", "xhigh"],
			["-titles", "low"],
			["-full", "high"],
		] as const) {
			const aiModelAlias = `health-inspection-openai-${openaiTier}${roleSuffix}`
			const routeSettings = openaiRoutes.find((modelRoute) => modelRoute.model_name === aiModelAlias)?.litellm_params
			expect(routeSettings).toMatchObject({ model: providerModelId, reasoning_effort: reasoningEffort })
			// Match all four components on each side of the boundary.
			for (const [priceIndex, tokenPriceKey] of tokenPriceKeys.entries()) {
				expect(routeSettings?.[tokenPriceKey]).toBeCloseTo(Number(shortContextPrices[priceIndex]) / 1e6, 14)
				expect(routeSettings?.[tokenPriceKey + longContextSuffix]).toBeCloseTo(
					Number(longContextPrices[priceIndex]) / 1e6,
					14,
				)
			}
		}
	}
})

test("every Security alias in the proxy's config names Claude Opus", async () => {
	// an alias that drifts to another model fails here before it serves a call
	const litellmConfig = Bun.YAML.parse(await Bun.file("litellm-config.yaml").text()) as {
		model_list: { model_name: string; litellm_params: { model: string } }[]
	}
	const securityEntries = litellmConfig.model_list.filter((modelEntry) =>
		modelEntry.model_name.startsWith("health-inspection-security"),
	)
	expect(securityEntries.map((modelEntry) => modelEntry.model_name).sort()).toEqual(
		SECURITY_INSPECTION_ALIASES.filter((aiModelAlias) => aiModelAlias.startsWith("health-inspection-security")).sort(),
	)
	for (const modelEntry of securityEntries) {
		expect(modelEntry.litellm_params.model).toStartWith("anthropic/claude-opus-")
	}
})

test("a Security call with no bound model, as a smoke or an eval makes, runs on Claude Opus", () => {
	// Use the same default deployment through kind-specific aliases.
	expect(currentInspectionModel("security")).toBe("anthropicStandard")
	expect(currentInspectionModel("performance")).toBe("anthropicStandard")
	expect(toInspectionModelAliases("security")).toEqual(toInspectionModelAliases("security", "anthropicStandard"))
})

test("an unbound call runs the environment's default model, which writes every script, and a bound Fable reads on Fable", async () => {
	// development's default, Claude Opus
	const restoreEnv = saveEnvSettings(["DEFAULT_INSPECTION_MODEL", "LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])
	Bun.env.DEFAULT_INSPECTION_MODEL = "anthropicStandard"
	Bun.env.LITELLM_BASE_URL = "http://litellm.test"
	Bun.env.LITELLM_MASTER_KEY = "master"
	try {
		// a call that no Inspection bound reads on Claude Opus's aliases
		expect(currentInspectionModel("performance")).toBe("anthropicStandard")
		expect(toInspectionModelAliases("quality")).toEqual(toInspectionModelAliases("quality", "anthropicStandard"))

		// a Topic that chose Claude Fable reads on Fable, while the default model writes its script without a fallback
		await withInspectionCalls(
			"fixture",
			"finder",
			async () => {
				expect(inspectModel("performance", undefined, "fullRead").aiModelAlias).toBe(
					"health-inspection-performance-full",
				)
				const scriptModel = inspectionScriptModel()
				expect(scriptModel.aiModelAlias).toBe("health-inspection-standard-full")
				expect(scriptModel.fallbackAiModelAlias).toBeUndefined()
			},
			async () => {},
			{ inspectionKind: "performance", inspectionModel: "anthropicPremium" },
		)
	} finally {
		restoreEnv()
	}
})

test("a Security inspection bound to any model but Claude Opus throws before a call", async () => {
	// each other platform model, on reads and on the script
	const restoreEnv = saveEnvSettings(["LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])
	Bun.env.LITELLM_BASE_URL = "http://litellm.test"
	Bun.env.LITELLM_MASTER_KEY = "master"
	try {
		for (const inspectionModel of ["anthropicPremium", "openaiPremium", "openaiStandard"] as const) {
			expect(() => toInspectionModelAliases("security", inspectionModel)).toThrow("Claude Opus alone")
			await withInspectionCalls(
				"fixture",
				"finder",
				async () => {
					expect(() => inspectModel("security", undefined, "fullRead")).toThrow("Claude Opus alone")
					expect(() => inspectionScriptModel()).toThrow("Claude Opus alone")
				},
				async () => {},
				{ inspectionKind: "security", inspectionModel },
			)
		}
	} finally {
		restoreEnv()
	}
})
