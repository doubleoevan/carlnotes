import { describe, expect, test } from "bun:test"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { cheapModelCost, premiumModelCost } from "./budget"
import { writingCost, writingModel } from "./writingModels"

type Settings = {
	model_list: {
		model_name: string
		litellm_params: {
			model: string
			input_cost_per_token: number
			cache_read_input_token_cost: number
			output_cost_per_token: number
			service_tier?: string
		}
	}[]
}
const settings = Bun.YAML.parse(
	await Bun.file(new URL("../../litellm-config.yaml", import.meta.url)).text(),
) as Settings
// Reject a missing or ambiguous alias before checking a price.
const deployment = (name: string): Settings["model_list"][number]["litellm_params"] => {
	const result = settings.model_list.filter((row) => row.model_name === name)
	expect(result).toHaveLength(1)
	// Narrow the parsed settings before reading a rate.
	const [route] = result
	if (!route) {
		throw Error("Missing alias")
	}
	return route.litellm_params
}

const roles = {
	finding: "glm-5p4",
	teamChat: "kimi-k3p1-pro",
	newTopicChat: "kimi-k3p1-pro",
	topicPostChat: "kimi-k3p1-pro",
	topicChat: "chat-model",
	personalScore: "minimax-m4",
	memoryReplacement: "minimax-m4",
	personalContext: "glm-5p3-flash",
	imageNotes: "kimi-k3p1-pro",
	suggestedReply: "minimax-m4",
} as const

// Use unequal counts so a swapped price or a second charge for cache reads fails.
function verifyRate(alias: string, cost: (usage: Parameters<typeof cheapModelCost>[0]) => number): void {
	const deploymentSettings = deployment(alias)
	const bill = cost({ inputTokens: 5300, outputTokens: 1100, inputTokenDetails: { cacheReadTokens: 4000 } })
	expect(deploymentSettings.service_tier ?? "standard").toBe("standard")
	expect(bill).toBeCloseTo(
		1300 * deploymentSettings.input_cost_per_token +
			4000 * deploymentSettings.cache_read_input_token_cost +
			1100 * deploymentSettings.output_cost_per_token,
		12,
	)
}

describe("Standard writer routes", () => {
	test("charge each writer at the alias it sends", () => {
		const restore = saveEnvSettings(["LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])
		Bun.env.LITELLM_BASE_URL = "http://127.0.0.1:1"
		try {
			// Construct the real SDK models without dispatching a request.
			for (const task of Object.keys(roles) as (keyof typeof roles)[]) {
				const expected = roles[task]
				const alias = String((writingModel(task, "fixture") as { modelId: string }).modelId)
				expect(alias).toBe(expected)
				// Check the charged amount against the served alias.
				verifyRate(alias, (usage) => writingCost(task, usage))
			}
		} finally {
			restore()
		}
	})
	// Check the unchanged platform routes alongside the individual tasks.
	test("keep general rates, the embedding model and the removal of obsolete routes", async () => {
		verifyRate("cheap-model", cheapModelCost)
		verifyRate("score-model", premiumModelCost)
		expect(deployment("embed-model").model).toEndWith("/qwen3-embedding-8b")
		// Keep only the deployed agent integrations in OpenCode.
		const legacy = ["plan-model", "apply-model", "aside-model"]
		const config = await Bun.file(new URL("../../opencode.json", import.meta.url)).text()
		for (const alias of legacy) {
			expect(settings.model_list.some((row) => row.model_name === alias)).toBeFalse()
			expect(config).not.toContain(alias)
		}
	})
})
