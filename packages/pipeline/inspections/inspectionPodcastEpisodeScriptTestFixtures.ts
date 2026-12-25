import { spyOn } from "bun:test"
import { forgetLiteLLMModelPrices } from "@carlnotes/models/litellmProxy"
import { FABLE_PRICES, toModelInfoEntry } from "@carlnotes/models/modelPriceTestFixtures"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import type { InspectionScriptInput } from "./inspectionPodcastEpisodeScript"

// an Inspection of one reopened finding, after the Topic's first inspection podcast episode, with one dismissed mention
export const SCRIPT_INPUT: InspectionScriptInput = {
	inspectionKind: "performance",
	repositoryName: "acme/shop",
	architecture: {
		components: [{ name: "Order API", role: "serves orders", filePaths: ["src/orders.ts"] }],
		edges: [],
		groups: [{ name: "Backend", componentNames: ["Order API"] }],
		riskPlaces: [{ path: "src/cart.ts", description: "the cart reads every row" }],
	},
	plan: {
		chapters: [
			{ chapterKind: "finding", minutes: 5, inspectionFindingId: "finding-1" },
			{ chapterKind: "finding", minutes: 3, inspectionFindingId: "finding-3" },
		],
		counts: { newCount: 0, fixedCount: 2, stillOpenCount: 0, reopenedCount: 1 },
		leftOutModulePaths: ["apps/admin"],
		riskPlaces: [{ path: "src/cart.ts", description: "the cart reads every row" }],
		dismissedMentionFindingIds: ["finding-2"],
		leftOutFindingCount: 4,
	},
	inspectionFindings: [
		{
			inspectionFindingId: "finding-1",
			findingType: "nPlusOneQuery",
			filePath: "src/orders.ts",
			symbolName: "listOrders",
			mechanism: "Reads each order's customer in its own query.",
			fix: "Read the customers in one query.",
			impact: "high",
			status: "reopened",
			note: "fixed at abc1234, back at def5678",
			isNew: false,
		},
		{
			inspectionFindingId: "finding-3",
			findingType: "unboundedFanOut",
			filePath: "src/search.ts",
			symbolName: "searchOrders",
			mechanism: "Sorts every order on each search.",
			fix: "Sort in the query.",
			impact: "medium",
			status: "open",
			note: null,
			isNew: true,
		},
		{
			inspectionFindingId: "finding-2",
			findingType: "unboundedQuery",
			filePath: "src/cart.ts",
			symbolName: "loadCart",
			mechanism: "Loads every cart row.",
			fix: "Page the rows.",
			impact: "low",
			status: "dismissed",
			note: null,
			isNew: false,
		},
	],
	fieldNotes: ["Order lists are read in src/orders.ts through one query per page."],
}

// the outline the chapter prompts read
export const OUTLINE = {
	title: "The orders loop is back",
	description: "Carl and Vienna talk about the orders loop.",
	chapterTitles: ["The orders loop", "Every search sorts everything"],
}

// Use Opus prices for the default writer and Fable’s backup route.
const SCRIPT_MODEL_INFO = {
	data: [
		toModelInfoEntry({ alias: "code-inspection-model", prices: FABLE_PRICES }),
		...["health-inspection-standard-full", "code-inspection-model-fallback"].map((aiModelAlias) =>
			toModelInfoEntry({
				alias: aiModelAlias,
				prices: {
					inputCostPerToken: 0.000004,
					cacheReadInputTokenCost: 0.0000002,
					cacheCreationInputTokenCost: 0.000005,
					outputCostPerToken: 0.00002,
				},
			}),
		),
	],
}

// the proxy's reply of 1,000 input and 1,000 output tokens with the draft, served by the alias the header names
export function toScriptReply(servedAlias: string, scriptDraft: unknown): Response {
	const completion = {
		// Give each physical request its own receipt for settlement.
		id: `chatcmpl-${crypto.randomUUID()}`,
		object: "chat.completion",
		created: 0,
		model: "claude",
		choices: [
			{ index: 0, message: { role: "assistant", content: JSON.stringify(scriptDraft) }, finish_reason: "stop" },
		],
		usage: { prompt_tokens: 1000, completion_tokens: 1000, total_tokens: 2000 },
	}
	return Response.json(completion, { headers: { "x-litellm-model-group": servedAlias } })
}

// each chat request body a script call sent
export const sentChatRequestBodies: Record<string, unknown>[] = []

// a script call made against the proxy, which replies with the draft from the alias it names
export async function sendStubbedScriptCall<Result>(
	servedAlias: string,
	scriptDraft: unknown,
	sendScriptCall: () => Promise<Result>,
	transientFailures = 0,
): Promise<Result> {
	// the proxy's url and key, and a fresh price read
	const restoreEnvSettings = saveEnvSettings(["LITELLM_BASE_URL", "LITELLM_MASTER_KEY", "DEFAULT_INSPECTION_MODEL"])
	// Exercise both the Fable override and the production default.
	if (servedAlias.startsWith("code-inspection-model")) {
		Bun.env.DEFAULT_INSPECTION_MODEL = "anthropicPremium"
	} else {
		delete Bun.env.DEFAULT_INSPECTION_MODEL
	}
	Bun.env.LITELLM_BASE_URL = "http://litellm.test"
	Bun.env.LITELLM_MASTER_KEY = "master"
	forgetLiteLLMModelPrices()

	// the proxy's prices and draft reply, and every other request to the real fetch
	const realFetch = globalThis.fetch
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (
		input: RequestInfo | URL,
		init?: RequestInit,
	) => {
		// the prices by their path, the draft reply, or the real fetch
		const url = input instanceof Request ? input.url : String(input)
		if (url.endsWith("/model/info")) {
			return Response.json(SCRIPT_MODEL_INFO)
		}
		if (!url.endsWith("/chat/completions")) {
			return realFetch(input, init)
		}

		// the request body kept, then the draft reply
		sentChatRequestBodies.push(JSON.parse(String(init?.body)))
		if (transientFailures > 0) {
			transientFailures--
			return new Response("Unavailable", { status: 503 })
		}
		return toScriptReply(servedAlias, scriptDraft)
	}) as unknown as typeof fetch)
	try {
		// the call's result
		return await sendScriptCall()
	} finally {
		// the fetch, the prices, and the env put back
		fetchSpy.mockRestore()
		forgetLiteLLMModelPrices()
		restoreEnvSettings()
	}
}
