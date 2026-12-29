import { expect, spyOn, test } from "bun:test"
import { inspectionEvalModels, inspectionModels } from "@carlnotes/contracts/enums"
import { toDefaultInspectionEstimateCents } from "@carlnotes/contracts/inspectionEstimates"
import { isInspectionModelAllowed } from "@carlnotes/contracts/inspectionProviders"
import { inspectionModelNote } from "@carlnotes/contracts/inspectionReportCards"
import { inspectionPreviewPayload } from "@carlnotes/contracts/inspections"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { findingDecisionModel } from "./inspectionDecisionModel"
import { toInspectionModelAliases } from "./inspectionModelAliases"
import { withInspectionCalls } from "./inspectionModelCalls"
import { toInspectionModelId, toInspectionTokenCounts, toTokenCostDollars } from "./inspectionModelCallUsage"
import { toFallbackInspectionModel } from "./inspectionModelRouting"
import { forgetLiteLLMModelPrices, readLiteLLMModelPrices } from "./litellmProxy"
import { inspectModel, toInspectionKeyResponse } from "./models"

const inspectionModelCandidates = [
	["gemini4Carbon", "gemini/gemini-4-carbon", "GEMINI_API_KEY", [4, 0.2, 5, 20], 3219],
	["grok4_7", "xai/grok-4.7", "INSPECTION_XAI_API_KEY", [2, 0.5, 2, 6], 2081],
	["grok4_6", "xai/grok-4.6", "INSPECTION_XAI_API_KEY", [2, 0.5, 2, 6], 2081],
	["glm5_3", "fireworks_ai/accounts/fireworks/models/glm-5p3", "FIREWORKS_API_KEY", [1.4, 0.26, 1.4, 4.4], 1396],
] as const
const tokenPriceKeys = [
	"input_cost_per_token",
	"cache_read_input_token_cost",
	"cache_creation_input_token_cost",
	"output_cost_per_token",
]
const { model_list: modelRoutes } = Bun.YAML.parse(
	await Bun.file("evals/inspection-findings/inspectionModelCandidates.yaml").text(),
) as {
	model_list: { model_name: string; litellm_params: Record<string, unknown> }[]
}

function checkTokenPrices(
	routeSettings: Record<string, unknown> | undefined,
	pricesPerMillionTokens: readonly number[],
	isGrokModel: boolean,
): void {
	for (const [priceIndex, tokenPriceKey] of tokenPriceKeys.entries()) {
		expect(routeSettings?.[tokenPriceKey]).toBeCloseTo(Number(pricesPerMillionTokens[priceIndex]) / 1e6, 14)
		expect(routeSettings?.[`${tokenPriceKey}_above_200k_tokens`]).toBe(
			isGrokModel ? (Number(pricesPerMillionTokens[priceIndex]) * 2) / 1e6 : undefined,
		)
	}
}

test.each(inspectionModelCandidates)(
	"%s keeps the same provider on each role",
	async (inspectionModel, providerModelId, apiKeySetting, pricesPerMillionTokens, expectedEstimateCents) => {
		const restoreEnvSettings = saveEnvSettings(["LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])
		Bun.env.LITELLM_BASE_URL = "http://litellm.test"
		Bun.env.LITELLM_MASTER_KEY = "fixture"
		try {
			// Compare every role against the effective proxy configuration.
			const isGrokModel = providerModelId.startsWith("xai/")
			for (const inspectionKind of ["performance", "quality", "upgrades"] as const) {
				const aliasesByRole = toInspectionModelAliases(inspectionKind, inspectionModel)
				expect(findingDecisionModel(inspectionKind)).toBe("anthropicPremium")
				for (const [inspectionRole, aiModelAlias] of Object.entries(aliasesByRole)) {
					const routeSettings = modelRoutes.find((modelRoute) => modelRoute.model_name === aiModelAlias)?.litellm_params
					// check the effort for each role against the provider's limits
					const titleEffort = inspectionModel === "glm5_3" ? "high" : "low"
					const readEffort = inspectionRole === "fullRead" || !isGrokModel ? "high" : "xhigh"
					const expectedEffort = inspectionRole === "inspectionFindingTitles" ? titleEffort : readEffort
					expect(routeSettings).toMatchObject({
						model: providerModelId,
						api_key: `os.environ/${apiKeySetting}`,
						reasoning_effort: expectedEffort,
					})
					checkTokenPrices(routeSettings, pricesPerMillionTokens, isGrokModel)
				}
			}
			// check the public model ID and estimate without sending a request
			expect(toInspectionModelId(providerModelId)).toBe(providerModelId.split("/").at(-1))
			expect(
				toDefaultInspectionEstimateCents({
					inspectionKind: "performance",
					inspectionModel,
					defaultInspectionModel: "anthropicStandard",
					inspectableBytes: 1_000_000,
				}),
			).toBe(expectedEstimateCents)
			// Exclude Claude compaction from these fixture calls.
			await withInspectionCalls(
				"fixture",
				"finder",
				async () => {
					expect(inspectModel("performance").isUsingAnthropicOptions).toBe(false)
				},
				async () => {},
				{ inspectionKind: "performance", inspectionModel },
			)
		} finally {
			restoreEnvSettings()
		}
	},
)

test("unqualified models cannot enter the picker, request or fallback", () => {
	for (const [inspectionModel] of inspectionModelCandidates) {
		expect(isInspectionModelAllowed("security", inspectionModel)).toBe(false)
		expect(() => toInspectionModelAliases("security", inspectionModel)).toThrow()
		expect(toFallbackInspectionModel(inspectionModel)).toBeUndefined()
		expect(
			inspectionPreviewPayload.safeParse({
				inspectionKind: "performance",
				repositoryUrl: "https://github.com/example/repo",
				inspectionModel,
			}).success,
		).toBe(false)
	}
	// Permit a fallback only within a released pair.
	expect(toFallbackInspectionModel("grok4_7", ["grok4_7"])).toBeUndefined()
	expect(toFallbackInspectionModel("grok4_7", inspectionEvalModels)).toBe("grok4_6")
	expect(toFallbackInspectionModel("grok4_6", inspectionEvalModels)).toBe("grok4_7")
	expect(inspectionModels.map((inspectionModel) => toFallbackInspectionModel(inspectionModel))).toEqual([
		"anthropicPremium",
		"anthropicStandard",
		"openaiStandard",
		"openaiPremium",
	])
})

test("a public fallback id excludes private deployments and credentials", () => {
	expect(toInspectionModelId("openai/gpt-6.3-astra")).toBe("gpt-6.3-astra")
	expect(toInspectionModelId("gpt-6.2-astra")).toBe("gpt-6.2-astra")
	expect(inspectionModelNote({ "fallbackModel_grok-4.6": 1 })).toContain("grok-4.6")
	// Reject an alias or private tenant even when the last component is public.
	for (const invalidModelId of [
		"accounts/private/models/glm-5p3",
		"gemini-4-carbon?key=private",
		"https://api.x.ai/grok-4.6",
		"health-inspection-grok-4-7",
		"grok-4.7-private",
		"gpt-6.3-astra-private-team",
		"claude-fable-5-2-internal",
	]) {
		expect(toInspectionModelId(invalidModelId)).toBeUndefined()
		expect(inspectionModelNote({ [`fallbackModel_${invalidModelId}`]: 1 })).toBeUndefined()
	}
})

test("Grok prices the entire prompt and output from exactly 200,000 tokens", async () => {
	const restoreEnvSettings = saveEnvSettings(["LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])
	Bun.env.LITELLM_BASE_URL = "http://litellm.test"
	Bun.env.LITELLM_MASTER_KEY = "fixture"
	// Read the actual route through the proxy price parser.
	const modelEntries = modelRoutes.map((modelRoute) => ({ ...modelRoute, model_info: modelRoute.litellm_params }))
	const modelInfoSpy = spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ data: modelEntries }))
	forgetLiteLLMModelPrices()
	try {
		const grokTokenPrices = await readLiteLLMModelPrices(toInspectionModelAliases("performance", "grok4_7").fullRead)
		for (const [inputTokens, expectedCostDollars] of [
			[199999, 0.405998],
			[200000, 0.812],
		] as const) {
			const tokenCounts = toInspectionTokenCounts({ input_tokens: inputTokens, output_tokens: 1000 })
			expect(tokenCounts && toTokenCostDollars(tokenCounts, grokTokenPrices)).toBeCloseTo(expectedCostDollars, 8)
		}
		// Count cached prompt tokens exactly once for either usage format.
		for (const reportedUsage of [
			{ input_tokens: 0, cache_read_input_tokens: 200000, output_tokens: 1000 },
			{ prompt_tokens: 200000, prompt_tokens_details: { cached_tokens: 200000 }, completion_tokens: 1000 },
		]) {
			const tokenCounts = toInspectionTokenCounts(reportedUsage)
			expect(tokenCounts && toTokenCostDollars(tokenCounts, grokTokenPrices)).toBeCloseTo(0.212, 8)
		}
		const mixedTokenCounts = toInspectionTokenCounts({
			input_tokens: 100000,
			cache_read_input_tokens: 50000,
			cache_creation_input_tokens: 50000,
			output_tokens: 1000,
		})
		expect(mixedTokenCounts && toTokenCostDollars(mixedTokenCounts, grokTokenPrices)).toBeCloseTo(0.662, 8)
	} finally {
		modelInfoSpy.mockRestore()
		forgetLiteLLMModelPrices()
		restoreEnvSettings()
	}
})

test("provider authentication failures identify only the setting", async () => {
	for (const [providerError, apiKeySetting] of [
		["Missing xAI API Key", "INSPECTION_XAI_API_KEY"],
		["XAIException invalid_api_key", "INSPECTION_XAI_API_KEY"],
		["GeminiException API_KEY_INVALID", "GEMINI_API_KEY"],
		["FireworksAIException Invalid API key", "FIREWORKS_API_KEY"],
	] as const) {
		const keyErrorResponse = await toInspectionKeyResponse(new Response(`${providerError} sensitive`, { status: 401 }))
		expect(await keyErrorResponse.clone().text()).toContain(`Check ${apiKeySetting} on the LiteLLM service.`)
		expect(await keyErrorResponse.text()).not.toContain("sensitive")
	}
	const virtualKeyResponse = new Response("virtual key rejected", { status: 401 })
	expect(await toInspectionKeyResponse(virtualKeyResponse)).toBe(virtualKeyResponse)
})

test("bind Sonnet and Haiku only to offline non-Security discovery", () => {
	for (const reader of ["sonnet5_6", "haiku5_5"] as const) {
		const aliases = toInspectionModelAliases("quality", reader)
		const route = modelRoutes.find((row) => row.model_name === aliases.fullRead)
		expect(route?.litellm_params.reasoning_effort).toBe("high")
		expect(route?.litellm_params.model).toBe(
			reader === "sonnet5_6" ? "anthropic/claude-sonnet-5-6" : "anthropic/claude-haiku-5-5",
		)
		expect(modelRoutes.some((row) => row.model_name === aliases.inspection)).toBe(false)
		expect(() => toInspectionModelAliases("security", reader)).toThrow()
	}
})
