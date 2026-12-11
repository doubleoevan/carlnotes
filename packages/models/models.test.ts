// budget-rejection tests: the shapes LiteLLM's rejection arrives in, and what must not be read as a rejection.
import { expect, spyOn, test } from "bun:test"
import * as execution from "@carlnotes/db/inspectionExecution"
import { EMBED_DIMENSIONS } from "@carlnotes/db/schema/scans"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { generateText, streamText } from "ai"
import { toChatCompletionResponse } from "./chatCompletionTestFixtures"
import { currentInspectionModel, withInspectionCalls, withInspectionStep } from "./inspectionModelCalls"
import {
	chatModel,
	cheapModel,
	embedPrivateVectors,
	embedVector,
	embedVectors,
	inspectionScriptModel,
	inspectModel,
	isBudgetRejection,
	SECURITY_CHAT_ALIAS,
	SECURITY_INSPECTION_ALIASES,
	scoreModel,
	toInspectionKeyResponse,
	toInspectionModelAliases,
} from "./models"

// the body LiteLLM answers a spent key with, as the AI sdk hands it over
const BUDGET_BODY = JSON.stringify({
	error: {
		message: "Budget has been exceeded! Key=user:reader@example.com Current cost: 3.008, Max budget: 3.0",
		type: "budget_exceeded",
		code: "429",
	},
})

// the proxy's own rejection names the budget in its body on either status it sends for spent keys
test("a spent budget is read as a budget rejection", () => {
	expect(isBudgetRejection({ statusCode: 429, responseBody: BUDGET_BODY })).toBe(true)
	expect(isBudgetRejection({ statusCode: 422, responseBody: BUDGET_BODY })).toBe(true)
})

// the AI sdk retries a 429. the rejection reaches the caller wrapped in a retry error that includes each attempt
test("a rejection wrapped by the retry error is still found", () => {
	const retryError = {
		reason: "maxRetriesExceeded",
		errors: [
			{ statusCode: 429, responseBody: BUDGET_BODY },
			{ statusCode: 429, responseBody: BUDGET_BODY },
		],
	}
	expect(isBudgetRejection(retryError)).toBe(true)
	// and nested one level deeper, the way a cause chain arrives
	expect(isBudgetRejection({ cause: retryError })).toBe(true)
})

// only a budget rejection posts the spent-budget message. every other failure reports itself
test("other failures are not budget rejections", () => {
	// a rate limit is also a 429, and it says nothing about a budget
	expect(isBudgetRejection({ statusCode: 429, responseBody: '{"error":{"type":"rate_limit_exceeded"}}' })).toBe(false)
	expect(isBudgetRejection({ statusCode: 422, responseBody: '{"error":{"type":"validation_error"}}' })).toBe(false)
	// the budget wording on any other status is not the proxy turning the call down for spend
	expect(isBudgetRejection({ statusCode: 500, responseBody: BUDGET_BODY })).toBe(false)
	// the shapes with no status at all
	expect(isBudgetRejection(new Error("Budget has been exceeded!"))).toBe(false)
	expect(isBudgetRejection(null)).toBe(false)
	expect(isBudgetRejection(undefined)).toBe(false)
	expect(isBudgetRejection("Budget has been exceeded!")).toBe(false)
})

// an error whose cause points back at itself must not spin the chain walk
test("a self-referencing cause terminates", () => {
	const circular: { statusCode: number; cause?: unknown } = { statusCode: 500 }
	circular.cause = circular
	expect(isBudgetRejection(circular)).toBe(false)
})

test("SDK generation, streaming, and embeddings send LiteLLM redaction on the wire", async () => {
	// run each SDK transport on the user's key and capture the real HTTP request headers
	const restoreEnv = saveEnvSettings(["LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])
	Bun.env.LITELLM_BASE_URL = "http://litellm.test/v1"
	Bun.env.LITELLM_MASTER_KEY = "master"
	const requests: { aiModel: string; headers: Headers }[] = []
	const stubFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
		// record the sent model and return a response in its endpoint's format
		const { model: aiModel, stream, input } = JSON.parse(String(init?.body))
		requests.push({ aiModel, headers: new Headers(init?.headers) })
		if (stream) {
			const chunk = {
				id: "chatcmpl-1",
				model: aiModel,
				choices: [{ index: 0, delta: { content: "hello" }, finish_reason: "stop" }],
			}
			return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
				headers: { "Content-Type": "text/event-stream" },
			})
		}
		if (aiModel === "embed-model") {
			return Response.json({
				data: input.map((_text: string, index: number) => ({ index, embedding: Array(EMBED_DIMENSIONS).fill(1) })),
				usage: { prompt_tokens: 1, total_tokens: 1 },
			})
		}
		return toChatCompletionResponse("hello")
	}) as typeof fetch
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(stubFetch)
	try {
		// cover both generation tiers, streaming, single and batched embeddings, and private embeddings
		const litellmApiKey = "sk-user"
		await generateText({
			model: cheapModel(litellmApiKey),
			prompt: "hello",
			headers: { "X-LiteLLM-Enable-Message-Redaction": "false", "litellm-disable-message-redaction": "true" },
		})
		await generateText({ model: scoreModel(litellmApiKey), prompt: "hello" })
		expect(await streamText({ model: chatModel({ litellmApiKey }), prompt: "hello" }).text).toBe("hello")
		await embedVector("hello", { litellmApiKey })
		await embedVectors(["hello", "hi"], { litellmApiKey })
		await embedPrivateVectors(["hello"], { litellmApiKey })

		// verify redaction wins over caller headers and the user's key is preserved
		expect(requests.map(({ aiModel }) => aiModel)).toEqual([
			"cheap-model",
			"score-model",
			"chat-model",
			"embed-model",
			"embed-model",
			"embed-model",
		])
		// every request asked for redaction on the user's key
		for (const { headers } of requests) {
			expect(headers.get("x-litellm-enable-message-redaction")).toBe("true")
			expect(headers.has("litellm-disable-message-redaction")).toBe(false)
			expect(headers.get("authorization")).toBe("Bearer sk-user")
		}
	} finally {
		// the fetch and the env put back
		fetchSpy.mockRestore()
		restoreEnv()
	}
})

test("inspectModel calls the kind's role alias at the proxy's Anthropic Messages route on the user's key, with redaction", async () => {
	// capture the real request the Anthropic SDK sends through the module's LiteLLM fetch
	const restoreEnv = saveEnvSettings(["LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])
	Bun.env.LITELLM_BASE_URL = "http://litellm.test"
	Bun.env.LITELLM_MASTER_KEY = "master"
	const requests: { url: string; aiModel: string; headers: Headers }[] = []
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (
		url: RequestInfo | URL,
		init?: RequestInit,
	) => {
		requests.push({
			url: String(url),
			aiModel: JSON.parse(String(init?.body)).model,
			headers: new Headers(init?.headers),
		})
		return Response.json({
			id: "msg_1",
			type: "message",
			role: "assistant",
			model: "claude-fable-5-2",
			content: [{ type: "text", text: "hello" }],
			stop_reason: "end_turn",
			usage: { input_tokens: 1, output_tokens: 1 },
		})
	}) as typeof fetch)
	try {
		// one call on the performance kind's alias, and its full read's alias apart from it
		const { client, aiModelAlias } = inspectModel("performance", "sk-user")
		expect(aiModelAlias).toBe("health-inspection-performance")
		expect(inspectModel("performance", "sk-user", "fullRead").aiModelAlias).toBe("health-inspection-performance-full")
		await client.messages.create({
			model: aiModelAlias,
			max_tokens: 16,
			messages: [{ role: "user", content: "hello" }],
		})

		// the call reached the proxy's /v1/messages on the user's key, never Anthropic, and asked for redaction
		expect(requests).toHaveLength(1)
		expect(requests[0]?.url).toBe("http://litellm.test/v1/messages")
		expect(requests[0]?.aiModel).toBe("health-inspection-performance")
		expect(requests[0]?.headers.get("authorization")).toBe("Bearer sk-user")
		expect(requests[0]?.headers.get("x-api-key")).toBeNull()
		expect(requests[0]?.headers.get("x-litellm-enable-message-redaction")).toBe("true")
	} finally {
		// the fetch and the env put back
		fetchSpy.mockRestore()
		restoreEnv()
	}
})

test("every inspection kind's podcast episode script is written by the script alias, with its fallback named", () => {
	// the script calls code-inspection-model, which the proxy's config maps to a model and falls back from
	const restoreEnv = saveEnvSettings(["LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])
	Bun.env.LITELLM_BASE_URL = "http://litellm.test"
	Bun.env.LITELLM_MASTER_KEY = "master"
	try {
		// the script model names the script alias, and the fallback alias is the one the config routes it to
		const { aiModel, aiModelAlias, fallbackAiModelAlias } = inspectionScriptModel("sk-user")
		expect(aiModelAlias).toBe("code-inspection-model")
		expect(fallbackAiModelAlias).toBe("code-inspection-model-fallback")
		expect(typeof aiModel === "string" ? aiModel : aiModel.modelId).toBe("code-inspection-model")
	} finally {
		restoreEnv()
	}
})

test("concurrent inspection activities keep the selected model for reads, nested calls and scripts", async () => {
	// simulate two Topics reaching the same worker together
	const restoreEnv = saveEnvSettings(["LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])
	Bun.env.LITELLM_BASE_URL = "http://litellm.test"
	Bun.env.LITELLM_MASTER_KEY = "master"
	const load = spyOn(execution, "loadInspectionExecution").mockImplementation(async (id) => ({
		grant: null,
		inspectionModel: id === "one" ? "anthropicStandard" : "openaiStandard",
		inspectionKind: "performance",
	}))
	try {
		await Promise.all(
			["one", "two"].map((id) =>
				withInspectionCalls(id, "finder", async () => {
					// all three kinds share the model choice. full reads have a separate effort
					const aiModelAlias = id === "one" ? "health-inspection-standard" : "health-inspection-openai-standard"
					await Promise.resolve()
					expect(inspectModel("performance", undefined, "fullRead").aiModelAlias).toBe(`${aiModelAlias}-full`)
					expect(inspectModel("quality", undefined, "incrementalRead").aiModelAlias).toBe(aiModelAlias)

					// the script runs on the model's full-read alias with no fallback
					const script = inspectionScriptModel()
					expect(script.aiModelAlias).toBe(`${aiModelAlias}-full`)
					expect(script.fallbackAiModelAlias).toBeUndefined()

					// a nested step keeps the activity's model
					await withInspectionStep("architecture", async () => {
						const inspectionModelClient = inspectModel("upgrades")
						expect(inspectionModelClient.aiModelAlias).toBe(aiModelAlias)
						expect(inspectionModelClient.isUsingAnthropicOptions).toBe(id === "one")
					})
				}),
			),
		)
		expect(inspectModel("quality").aiModelAlias).toBe("health-inspection-quality")
	} finally {
		load.mockRestore()
		restoreEnv()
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

test("a Security Topic's chat calls name the Security chat alias, which the proxy runs on Claude Opus", async () => {
	// the alias's entry in the proxy's config
	const litellmConfig = Bun.YAML.parse(await Bun.file("litellm-config.yaml").text()) as {
		model_list: { model_name: string; litellm_params: { model: string } }[]
	}
	const securityChatEntry = litellmConfig.model_list.find((modelEntry) => modelEntry.model_name === SECURITY_CHAT_ALIAS)
	expect(securityChatEntry?.litellm_params.model).toStartWith("anthropic/claude-opus-")

	// a Security Topic's reply names the alias
	const restoreEnv = saveEnvSettings(["LITELLM_BASE_URL", "LITELLM_MASTER_KEY"])
	Bun.env.LITELLM_BASE_URL = "http://litellm.test"
	Bun.env.LITELLM_MASTER_KEY = "master"
	try {
		expect(chatModel({ litellmApiKey: "key", inspectionKind: "security" })).toMatchObject({
			modelId: SECURITY_CHAT_ALIAS,
		})

		// a Performance or Code Quality Topic and a scan Topic keep chat-model
		expect(chatModel({ litellmApiKey: "key", inspectionKind: "performance" })).toMatchObject({ modelId: "chat-model" })
		expect(chatModel({ litellmApiKey: "key", inspectionKind: "quality" })).toMatchObject({ modelId: "chat-model" })
		expect(chatModel({ litellmApiKey: "key" })).toMatchObject({ modelId: "chat-model" })
	} finally {
		// the env settings put back
		restoreEnv()
	}
})

test("a Security call with no bound model, as a smoke or an eval makes, runs on Claude Opus", () => {
	// the kind's default model, Claude Opus, where any other kind gets the premium model
	expect(currentInspectionModel("security")).toBe("anthropicStandard")
	expect(currentInspectionModel("performance")).toBe("anthropicPremium")
	expect(toInspectionModelAliases("security")).toEqual(toInspectionModelAliases("security", "anthropicStandard"))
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

test("only an OpenAI provider failure points to the OpenAI inspection key", async () => {
	// A virtual key error belongs to the proxy and should pass through unchanged.
	const failure = new Response("invalid_api_key", { status: 401 })
	expect(await toInspectionKeyResponse(failure)).toBe(failure)
	const upstream = new Response("OpenAIException: invalid_api_key", { status: 401 })
	expect(await (await toInspectionKeyResponse(upstream)).text()).toContain("INSPECTION_OPENAI_API_KEY")
})

test("a proxy with no Anthropic key for an inspection alias fails naming INSPECTION_ANTHROPIC_API_KEY", async () => {
	// the proxy's own words for a missing key, Anthropic's relayed words for a rejected one, and a virtual key's rejection
	const missingKeyBody = JSON.stringify({
		error: { type: "authentication_error", message: "litellm.AuthenticationError: Missing Anthropic API Key - ..." },
	})
	const rejectedKeyBody = JSON.stringify({
		error: { message: 'litellm.AuthenticationError: AnthropicException - {"message":"invalid x-api-key"}' },
	})
	const missingKeyResponse = await toInspectionKeyResponse(new Response(missingKeyBody, { status: 401 }))
	const rejectedKeyResponse = await toInspectionKeyResponse(new Response(rejectedKeyBody, { status: 401 }))
	const virtualKeyResponse = await toInspectionKeyResponse(
		new Response('{"error":"Invalid proxy key"}', { status: 401 }),
	)

	// the first two name the key in Anthropic's error shape, and the virtual key's rejection is left as it came
	expect((await missingKeyResponse.json()).error.message).toStartWith("INSPECTION_ANTHROPIC_API_KEY is not set")
	expect((await rejectedKeyResponse.json()).error.message).toStartWith(
		"Anthropic rejected the INSPECTION_ANTHROPIC_API_KEY",
	)
	expect(missingKeyResponse.status).toBe(401)
	expect(await virtualKeyResponse.text()).toBe('{"error":"Invalid proxy key"}')
})
