import { expect, mock, spyOn, test } from "bun:test"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import * as execution from "@carlnotes/db/inspectionExecution"
import * as modelCallRows from "@carlnotes/db/inspectionModelCalls"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import {
	inspectionFetch,
	isUsingAnthropicInspectionOptions,
	withInspectionCalls,
	withInspectionStep,
} from "./inspectionModelCalls"
import { forgetLiteLLMModelPrices } from "./litellmProxy"
import { FABLE_PRICES } from "./modelPriceTestFixtures"

test("customer calls use the connected provider for Claude options even with the default platform model", async () => {
	// Customer grants carry a placeholder platform choice regardless of the connected provider.
	const load = spyOn(execution, "loadInspectionExecution").mockImplementation(async (inspectionId) => ({
		inspectionModel: "anthropicPremium",
		inspectionKind: "performance",
		grant: {
			ownerId: "owner",
			version: 1,
			credential: { provider: inspectionId === "claude" ? "anthropic" : "openai", apiKey: "fixture" },
			modelId: inspectionId,
			efforts: ["high"],
			rates: FABLE_PRICES,
			monthlyLimitCents: 1000,
		},
	}))
	try {
		// An OpenAI grant and its nested step get no Claude options.
		await withInspectionCalls("gpt", "finder", async () => {
			expect(isUsingAnthropicInspectionOptions()).toBe(false)
			await withInspectionStep("finder", async () => {
				expect(isUsingAnthropicInspectionOptions()).toBe(false)
			})
		})

		// A Claude grant gets them.
		await withInspectionCalls("claude", "finder", async () => {
			expect(isUsingAnthropicInspectionOptions()).toBe(true)
		})
	} finally {
		load.mockRestore()
	}
})

// a proxy whose model info names one alias's model, at Opus prices
function proxyModelInfo(aiModelAlias: string, litellmModel: string): Response {
	return Response.json({
		data: [
			{
				model_name: aiModelAlias,
				litellm_params: { model: litellmModel },
				model_info: {
					input_cost_per_token: 0.000004,
					output_cost_per_token: 0.00002,
					cache_read_input_token_cost: 0.0000002,
					cache_creation_input_token_cost: 0.000005,
				},
			},
		],
	})
}

test("a Security call refuses an alias the proxy reports as another model before any request or row", async () => {
	// the Security alias reported as Fable, then as Opus
	const restore = saveEnvSettings(["LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])
	Bun.env.LITELLM_BASE_URL = "http://litellm.test"
	Bun.env.LITELLM_MASTER_KEY = "test"

	// the Security alias, a mock send, the saved rows, and the Security fixture
	const aiModelAlias = "health-inspection-security"
	const sendMock = mock(async () => Response.json({}))
	const attemptRows: InspectionModelAttempt[] = []
	const securityFixture = { inspectionKind: "security", inspectionModel: "anthropicStandard" } as const
	try {
		for (const [litellmModel, isAllowed] of [
			["anthropic/claude-fable-5-2", false],
			["anthropic/claude-opus-5-5", true],
		] as const) {
			// each model's proxy read, then one call through the Security alias
			forgetLiteLLMModelPrices()
			const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(proxyModelInfo(aiModelAlias, litellmModel))
			const inspectionCall = withInspectionCalls(
				"fixture",
				"finder",
				() => inspectionFetch(aiModelAlias, "xhigh", sendMock, "inspection")("http://litellm.test/v1/messages"),
				async (attemptRow) => {
					attemptRows.push(attemptRow)
				},
				securityFixture,
			)
			await (isAllowed
				? expect(inspectionCall).resolves.toBeInstanceOf(Response)
				: expect(inspectionCall).rejects.toThrow("Claude Opus"))
			fetchSpy.mockRestore()

			// an allowed call sends once and saves its row twice, and a refused one does neither
			expect(sendMock).toHaveBeenCalledTimes(isAllowed ? 1 : 0)
			expect(attemptRows.length).toBe(isAllowed ? 2 : 0)
		}
	} finally {
		forgetLiteLLMModelPrices()
		restore()
	}
})

test("a Security call on an own key refuses an OpenAI grant before any request or row", async () => {
	// a customer-paid Security inspection whose grant names an OpenAI model
	const securityGrant = {
		ownerId: "owner",
		version: 1,
		credential: { provider: "openai" as const, apiKey: "fixture" },
		modelId: "gpt-6.2-astra",
		efforts: ["high" as const],
		rates: FABLE_PRICES,
		monthlyLimitCents: 1000,
	}
	const loadExecutionSpy = spyOn(execution, "loadInspectionExecution").mockResolvedValue({
		grant: securityGrant,
		inspectionModel: "anthropicStandard",
		inspectionKind: "security",
	})
	const grantSpy = spyOn(execution, "inspectionGrant").mockResolvedValue(securityGrant)
	const saveSpy = spyOn(modelCallRows, "saveInspectionAttempt").mockResolvedValue(undefined)
	const sendMock = mock(async () => Response.json({}))
	try {
		const inspectionCall = withInspectionCalls("security", "finder", () =>
			inspectionFetch("customer", "xhigh", sendMock, "inspection")("http://litellm.test/v1/messages"),
		)
		await expect(inspectionCall).rejects.toThrow("Claude Opus")

		// no request is sent and no row is saved
		expect(sendMock).not.toHaveBeenCalled()
		expect(saveSpy).not.toHaveBeenCalled()
	} finally {
		loadExecutionSpy.mockRestore()
		grantSpy.mockRestore()
		saveSpy.mockRestore()
	}
})
