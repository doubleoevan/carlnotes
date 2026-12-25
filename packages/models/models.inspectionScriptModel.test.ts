// the inspection podcast episode script's model: the script alias with its fallback, the kind's default model on a
// platform-paid Inspection whatever model the Topic chose, and the customer's model at the grant's rates on an own key
import { expect, spyOn, test } from "bun:test"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import * as execution from "@carlnotes/db/inspectionExecution"
import * as modelCallRows from "@carlnotes/db/inspectionModelCalls"
import * as inspectionProviderProbe from "@carlnotes/server/inspectionProviderProbe"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { generateText } from "ai"
import { toChatCompletionResponse } from "./chatCompletionTestFixtures"
import { inspectionScriptCharge, withInspectionCalls } from "./inspectionModelCalls"
import { retryAlternateInspectionRoute } from "./inspectionModelRouting"
import { forgetLiteLLMModelPrices } from "./litellmProxy"
import { ASTRA_PRICES, toModelInfoEntry } from "./modelPriceTestFixtures"
import { inspectionScriptModel } from "./models"

test("an explicit Fable script uses its dedicated alias and fallback", async () => {
	// Leave the route change to the recording workflow after its retries.
	const proxyConfig = Bun.YAML.parse(await Bun.file("litellm-config.yaml").text()) as {
		router_settings: { fallbacks?: unknown[] }
	}
	expect(proxyConfig.router_settings.fallbacks ?? []).not.toContainEqual(
		expect.objectContaining({ "code-inspection-model": expect.anything() }),
	)
	const restoreEnvSettings = saveEnvSettings(["DEFAULT_INSPECTION_MODEL", "LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])
	Bun.env.DEFAULT_INSPECTION_MODEL = "anthropicPremium"
	Bun.env.LITELLM_BASE_URL = "http://litellm.test"
	Bun.env.LITELLM_MASTER_KEY = "master"
	try {
		// Check both model aliases before the explicit retry.
		const { aiModel, aiModelAlias, fallbackAiModelAlias } = inspectionScriptModel("sk-user")
		expect(aiModelAlias).toBe("code-inspection-model")
		expect(fallbackAiModelAlias).toBe("code-inspection-model-fallback")
		expect(typeof aiModel === "string" ? aiModel : aiModel.modelId).toBe("code-inspection-model")
	} finally {
		restoreEnvSettings()
	}
})

test("retry a free script rejection within the activity only for pre-patch recordings", async () => {
	// Record only the alternate requests sent after a free refusal.
	const freeRejection = Object.assign(new Error("unavailable"), { freeRejection: true })
	const requestedAliases: string[] = []
	const sendScriptRequest = async (scriptAlias: string): Promise<Response> => {
		requestedAliases.push(scriptAlias)
		return Response.json({})
	}
	// Keep the new workflow in charge of its explicit fallback.
	await withInspectionCalls(
		"fixture",
		"outline",
		async () => {
			const aiModelAlias = "code-inspection-model"
			const fallbackAiModelAlias = "code-inspection-model-fallback"
			await expect(
				retryAlternateInspectionRoute(freeRejection, "script", aiModelAlias, sendScriptRequest),
			).rejects.toThrow("unavailable")
			await retryAlternateInspectionRoute(freeRejection, "script", aiModelAlias, sendScriptRequest, {
				fallbackAiModelAlias,
			})
			expect(requestedAliases).toEqual(["code-inspection-model-fallback"])
			// Stop when a legacy writer has no alternate on its own provider.
			await expect(
				retryAlternateInspectionRoute(freeRejection, "script", aiModelAlias, sendScriptRequest, {}),
			).rejects.toThrow("unavailable")
			expect(requestedAliases).toHaveLength(1)
		},
		async () => {},
		{ inspectionKind: "performance", inspectionModel: "anthropicPremium" },
	)
})

test("keep the explicit fallback on the script provider and Security on Opus", async () => {
	// Resolve each script route without dispatching a model call.
	const restoreEnvSettings = saveEnvSettings(["DEFAULT_INSPECTION_MODEL", "LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])
	Bun.env.LITELLM_BASE_URL = "http://litellm.test"
	Bun.env.LITELLM_MASTER_KEY = "master"
	try {
		await withInspectionCalls(
			"fixture",
			"outline",
			async () => {
				// Choose the alternate from the script default even when the read used a different model.
				for (const [inspectionModel, expected] of [
					["anthropicStandard", "code-inspection-model"],
					["openaiStandard", "health-inspection-openai-premium-full"],
					["openaiPremium", "health-inspection-openai-standard-full"],
				] as const) {
					// Preserve pre-patch calls and select the named fallback only on the explicit retry.
					Bun.env.DEFAULT_INSPECTION_MODEL = inspectionModel
					expect(inspectionScriptModel().fallbackAiModelAlias).toBeUndefined()
					expect(inspectionScriptModel(undefined, false).fallbackAiModelAlias).toBe(expected)
					expect(inspectionScriptModel(undefined, true).aiModelAlias).toBe(expected)
				}
			},
			async () => {},
			{ inspectionKind: "performance", inspectionModel: "openaiPremium" },
		)
		// Reject alternate models on a Security Inspection even with another platform default.
		await withInspectionCalls(
			"fixture",
			"outline",
			async () => {
				// Check both the advertised route and the actual retry.
				expect(inspectionScriptModel(undefined, false).fallbackAiModelAlias).toBeUndefined()
				expect(() => inspectionScriptModel(undefined, true)).toThrow("No Inspection script fallback configured")
			},
			async () => {},
			{ inspectionKind: "security", inspectionModel: "anthropicStandard" },
		)
	} finally {
		restoreEnvSettings()
	}
})

// an own key's rates per token
const OWN_KEY_RATES = {
	inputCostPerToken: 0.000002,
	outputCostPerToken: 0.00001,
	cacheReadInputTokenCost: 0.0000002,
	cacheCreationInputTokenCost: 0.0000025,
}

test("an Inspection the platform pays for on GPT-6.2 Astra writes its script on the kind's default model", async () => {
	// the proxy lists the script alias on Claude Opus 5.6 and the premium OpenAI route on GPT-6.2 Astra
	const opusTokenPrices = {
		inputCostPerToken: 0.000004,
		cacheReadInputTokenCost: 0.0000002,
		cacheCreationInputTokenCost: 0.000005,
		outputCostPerToken: 0.00002,
	}
	const restoreEnvSettings = saveEnvSettings(["DEFAULT_INSPECTION_MODEL", "LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])
	delete Bun.env.DEFAULT_INSPECTION_MODEL
	Bun.env.LITELLM_BASE_URL = "http://litellm.test"
	Bun.env.LITELLM_MASTER_KEY = "master"
	forgetLiteLLMModelPrices()
	const requestedAliases: string[] = []
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (
		input: RequestInfo | URL,
		init?: RequestInit,
	) => {
		// the price read, then the script call, whose body names the alias it asks for
		if (String(input).endsWith("/model/info")) {
			return Response.json({
				data: [
					toModelInfoEntry({
						alias: "health-inspection-standard-full",
						prices: opusTokenPrices,
						model: "anthropic/claude-opus-5-6",
					}),
					toModelInfoEntry({
						alias: "health-inspection-openai-premium-full",
						prices: ASTRA_PRICES,
						model: "openai/gpt-6.2-astra",
					}),
				],
			})
		}
		requestedAliases.push((JSON.parse(String(init?.body)) as { model: string }).model)
		return toChatCompletionResponse("outline")
	}) as typeof fetch)
	const attemptRows: InspectionModelAttempt[] = []
	try {
		await withInspectionCalls(
			"fixture",
			"outline",
			async () => {
				const script = inspectionScriptModel()
				expect(script.aiModelAlias).toBe("health-inspection-standard-full")
				await generateText({ model: script.aiModel, prompt: "outline" })
			},
			async (attemptRow) => {
				attemptRows.push(attemptRow)
			},
			{ inspectionKind: "performance", inspectionModel: "openaiPremium" },
		)

		// the one call asks for the script alias, and its spend row holds Opus’s prices and the cost at them
		expect(requestedAliases).toEqual(["health-inspection-standard-full"])
		expect(attemptRows.at(-1)).toMatchObject({
			alias: "health-inspection-standard-full",
			payer: "platform",
			status: "succeeded",
			modelId: "claude-opus-5-6",
		})
		expect(attemptRows.at(-1)?.costDollars).toBeCloseTo(
			120 * opusTokenPrices.inputCostPerToken + 6 * opusTokenPrices.outputCostPerToken,
			12,
		)
	} finally {
		// the fetch, the prices, and the env put back
		fetchSpy.mockRestore()
		forgetLiteLLMModelPrices()
		restoreEnvSettings()
	}
})

test("an own-key OpenAI Inspection writes its script on the customer's model at the grant's rates", async () => {
	// a customer-paid Quality Inspection whose grant names GPT-6.2 Astra on the owner's OpenAI key
	const restoreEnvSettings = saveEnvSettings(["LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])
	Bun.env.LITELLM_BASE_URL = "http://litellm.test"
	Bun.env.LITELLM_MASTER_KEY = "master"
	const openaiGrant = {
		ownerId: "owner",
		version: 1,
		credential: { provider: "openai" as const, apiKey: "fixture" },
		modelId: "gpt-6.2-astra",
		efforts: ["high" as const],
		rates: OWN_KEY_RATES,
		monthlyLimitCents: 1000,
	}
	const loadExecutionSpy = spyOn(execution, "loadInspectionExecution").mockResolvedValue({
		grant: openaiGrant,
		inspectionModel: "anthropicPremium",
		inspectionKind: "quality",
	})
	const grantSpy = spyOn(execution, "inspectionGrant").mockResolvedValue(openaiGrant)

	// the saved rows
	const attemptRows: InspectionModelAttempt[] = []
	const saveSpy = spyOn(modelCallRows, "saveInspectionAttempt").mockImplementation(async (attemptRow) => {
		attemptRows.push(attemptRow)
	})

	// the adapter's invocations, and a proxy that no script call reaches
	const invokedModelIds: string[] = []
	const adapterSpy = spyOn(inspectionProviderProbe, "invokeInspectionAdapter").mockImplementation(
		async (invocation) => {
			invokedModelIds.push(`${invocation.credential.provider}/${invocation.modelId}`)
			return toChatCompletionResponse("chapter")
		},
	)
	const fetchSpy = spyOn(globalThis, "fetch").mockRejectedValue(new Error("the proxy was called"))
	try {
		await withInspectionCalls("inspection", "chapter", async () => {
			await generateText({ model: inspectionScriptModel().aiModel, prompt: "chapter" })

			// the script costs the platform nothing on a customer key
			expect(inspectionScriptCharge(1.5)).toBe(0)
		})

		// the call went to the customer's model, and its spend row holds the grant's rates and the cost at them
		expect(invokedModelIds).toEqual(["openai/gpt-6.2-astra"])
		expect(fetchSpy).not.toHaveBeenCalled()
		expect(attemptRows.at(-1)).toMatchObject({ alias: "customer-openai", payer: "customer", rates: OWN_KEY_RATES })
		expect(attemptRows.at(-1)?.costDollars).toBeCloseTo(
			120 * OWN_KEY_RATES.inputCostPerToken + 6 * OWN_KEY_RATES.outputCostPerToken,
			12,
		)
	} finally {
		// the spies and the env put back
		loadExecutionSpy.mockRestore()
		grantSpy.mockRestore()
		saveSpy.mockRestore()
		adapterSpy.mockRestore()
		fetchSpy.mockRestore()
		restoreEnvSettings()
	}
})
