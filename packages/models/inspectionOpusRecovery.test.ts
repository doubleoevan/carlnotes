import { expect, mock, spyOn, test } from "bun:test"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { inspectionModelNote } from "@carlnotes/contracts/inspectionReportCards"
import * as inspectionBillingPin from "@carlnotes/db/inspectionBillingPin"
import * as execution from "@carlnotes/db/inspectionExecution"
import * as rows from "@carlnotes/db/inspectionModelCalls"
import * as adapter from "@carlnotes/server/inspectionProviderProbe"
import { customerGrant } from "./inspectionGrantTestFixtures"
import { completedInspectionCostDollars, inspectionFetch, withInspectionCalls } from "./inspectionModelCalls"
import * as prices from "./litellmProxy"
import { FABLE_PRICES } from "./modelPriceTestFixtures"

const primaryOpusModelId = "claude-opus-5-6"
const fallbackOpusModelId = "claude-opus-5-5"
const schemaStop = "schema_enforcement_failed"
const primaryAiModelAlias = "health-inspection-security-full"
const fallbackAiModelAlias = "inspection-opus-5-5-high"
const inspectionRequest = {
	model: primaryAiModelAlias,
	messages: [],
	max_tokens: 100,
	output_config: { format: { type: "json_schema" } },
}

// emulate a billable stop with tempting but unusable output
function reply(modelId: string, stopReason = "end_turn", category?: string): Response {
	return Response.json({
		id: crypto.randomUUID(),
		model: modelId,
		stop_reason: stopReason,
		stop_details: { category },
		content: [{ type: "text", text: stopReason === "end_turn" ? "verified" : "discard" }],
		usage: { input_tokens: 100, output_tokens: 50 },
	})
}

async function runOpusCall(
	responses: Response[],
	kind: "security" | "performance" = "security",
): Promise<{
	response: Response
	dollars: number
	requestedAliases: string[]
	savedAttempts: InspectionModelAttempt[]
}> {
	const savedAttempts: InspectionModelAttempt[] = []
	const requestedAliases: string[] = []
	const fallbackRates = { ...FABLE_PRICES }
	// simulate a proxy price snapshot with a different deployment per alias
	spyOn(prices, "readLiteLLMModelPrices").mockImplementation(async (alias) =>
		alias === fallbackAiModelAlias ? fallbackRates : FABLE_PRICES,
	)
	spyOn(prices, "configuredModelId").mockImplementation((rates) =>
		rates === fallbackRates ? fallbackOpusModelId : primaryOpusModelId,
	)
	const send = inspectionFetch(
		primaryAiModelAlias,
		"high",
		async (_, init) => {
			const requestFields = await new Response(init?.body).json()
			requestedAliases.push(requestFields.model)
			expect({ ...requestFields, model: primaryAiModelAlias }).toEqual(inspectionRequest)
			return responses.shift() ?? new Response("", { status: 404 })
		},
		"fullRead",
	)
	try {
		// run the actual retry, pricing and settlement boundary
		const callResult = await withInspectionCalls(
			"sample",
			"finder",
			async () => {
				const response = await send("http://fixture.invalid", { body: JSON.stringify(inspectionRequest) })
				return { response, dollars: completedInspectionCostDollars(0) }
			},
			async (attempt) => {
				if (attempt.durationMs !== null) {
					savedAttempts.push(attempt)
				}
			},
			{ inspectionKind: kind, inspectionModel: "anthropicStandard" },
		)
		return { ...callResult, requestedAliases, savedAttempts }
	} finally {
		mock.restore()
	}
}

test("price every Opus deployment at the release rates and preserve effort on 5.5", async () => {
	const config = Bun.YAML.parse(await Bun.file("litellm-config.yaml").text()) as {
		model_list: { model_name: string; litellm_params: Record<string, unknown> }[]
	}
	const opus = config.model_list.filter((row) => String(row.litellm_params.model).includes("claude-opus-"))
	expect(opus.length).toBeGreaterThanOrEqual(11)
	for (const { model_name, litellm_params: params } of opus) {
		const isFallbackAlias = model_name.startsWith("inspection-opus-5-5-")
		expect(params).toMatchObject({
			model: `anthropic/${isFallbackAlias ? fallbackOpusModelId : primaryOpusModelId}`,
			input_cost_per_token: 0.000004,
			output_cost_per_token: 0.00002,
			cache_read_input_token_cost: 0.0000002,
			cache_creation_input_token_cost: 0.000005,
		})
		if (isFallbackAlias) {
			expect(model_name).toBe(`inspection-opus-5-5-${params.reasoning_effort}`)
		}
	}
})

test("retry a billable schema stop once, then settle each attempt and deliver only 5.5's answer", async () => {
	const run = await runOpusCall([
		reply(primaryOpusModelId, schemaStop),
		reply(primaryOpusModelId, schemaStop),
		reply(fallbackOpusModelId),
	])
	expect(run.requestedAliases).toEqual([primaryAiModelAlias, primaryAiModelAlias, fallbackAiModelAlias])
	expect((await run.response.json()).content[0].text).toBe("verified")
	expect(run.savedAttempts.map((row) => row.status)).toEqual(["failed", "failed", "succeeded"])
	expect(run.savedAttempts.map((row) => row.modelId)).toEqual([
		primaryOpusModelId,
		primaryOpusModelId,
		fallbackOpusModelId,
	])
	// reconcile one logical request with three distinct receipts
	expect(new Set(run.savedAttempts.map((row) => row.logicalCallId)).size).toBe(1)
	expect(new Set(run.savedAttempts.map((row) => row.receipt)).size).toBe(3)
	expect(run.savedAttempts[2]?.opusFallback).toBe(schemaStop)
	expect(run.dollars).toBeCloseTo(
		run.savedAttempts.reduce((sum, row) => sum + (row.costDollars ?? 0), 0),
		8,
	)
})

test("a schema stop without usage keeps its original reservation and never dispatches again", async () => {
	const responses = [Response.json({ model: primaryOpusModelId, stop_reason: schemaStop }), reply(primaryOpusModelId)]
	await expect(runOpusCall(responses)).rejects.toThrow("outcome unconfirmed")
	expect(responses).toHaveLength(1)
})

test("a successful retry stays on 5.6 and unrelated request errors stay terminal", async () => {
	const run = await runOpusCall([reply(primaryOpusModelId, schemaStop), reply(primaryOpusModelId)])
	expect(run.requestedAliases).toEqual([primaryAiModelAlias, primaryAiModelAlias])
	const invalidSchemaCall = await runOpusCall([
		Response.json({ error: { message: "invalid schema" } }, { status: 400 }),
	])
	expect(invalidSchemaCall.requestedAliases).toEqual([primaryAiModelAlias])
	expect(invalidSchemaCall.response.status).toBe(400)
})

test("a second model cannot hand invalid JSON to a verifier", async () => {
	const run = await runOpusCall([
		reply(primaryOpusModelId, schemaStop),
		reply(primaryOpusModelId, schemaStop),
		reply(fallbackOpusModelId, schemaStop),
	])
	expect(run.requestedAliases).toHaveLength(3)
	expect(run.response.status).toBe(400)
	expect(await run.response.text()).not.toContain("discard")
})

test("a Security refusal and a cyber refusal on another kind repeat only that call", async () => {
	for (const kind of ["security", "performance"] as const) {
		const run = await runOpusCall(
			[reply(primaryOpusModelId, "refusal", kind === "performance" ? "cyber" : undefined), reply(fallbackOpusModelId)],
			kind,
		)
		expect(run.requestedAliases).toEqual([primaryAiModelAlias, fallbackAiModelAlias])
		expect(run.savedAttempts[1]).toMatchObject({
			modelSource: "provider",
			modelId: fallbackOpusModelId,
			opusFallback: "cyber_refusal",
		})
	}
	// leave unrelated safeguards and the second model's refusals intact
	expect((await runOpusCall([reply(primaryOpusModelId, "refusal", "general_harms")])).requestedAliases).toEqual([
		primaryAiModelAlias,
	])
	expect((await runOpusCall([reply(primaryOpusModelId, "refusal")], "performance")).requestedAliases).toEqual([
		primaryAiModelAlias,
	])
	expect(
		(await runOpusCall([reply(primaryOpusModelId, "refusal"), reply(fallbackOpusModelId, "refusal")])).requestedAliases,
	).toEqual([primaryAiModelAlias, fallbackAiModelAlias])
})

const customerInspectionGrant = {
	...customerGrant,
	credential: { provider: "anthropic" as const, apiKey: "fixture" },
	modelId: primaryOpusModelId,
}

async function runCustomerCalls(
	reason: "data_retention" | "schema_enforcement_failed" | 400 | 422,
	availableModelId = fallbackOpusModelId,
	shouldRejectFallback = false,
): Promise<{ requestedModelIds: string[]; savedAttempts: InspectionModelAttempt[]; hasRetentionPin: boolean }> {
	const savedAttempts: InspectionModelAttempt[] = []
	const requestedModelIds: string[] = []
	let hasRetentionPin = false
	// reload the original selection and durable receipt flag for each new activity
	spyOn(execution, "loadInspectionExecution").mockResolvedValue({
		grant: customerInspectionGrant,
		inspectionKind: "security",
		inspectionModel: "anthropicStandard",
	})
	spyOn(execution, "inspectionGrant").mockImplementation(async () => ({
		...customerInspectionGrant,
		requiresOpus55: hasRetentionPin,
	}))
	spyOn(inspectionBillingPin, "customerInspectionGrant").mockResolvedValue({
		...customerInspectionGrant,
		modelId: availableModelId,
	})
	spyOn(execution, "pauseInspectionProvider").mockResolvedValue(undefined)
	// apply the saved retention flag to the next simulated activity
	spyOn(rows, "saveInspectionAttempt").mockImplementation(async (attempt) => {
		if (attempt.stopReason === "data_retention") {
			hasRetentionPin = true
		}
		if (attempt.durationMs !== null) {
			savedAttempts.push(attempt)
		}
	})
	// Simulate a primary rejection and the optional refusal on the fallback.
	spyOn(adapter, "invokeInspectionAdapter").mockImplementation(async (invocation) => {
		requestedModelIds.push(invocation.modelId)
		if (
			(invocation.modelId === primaryOpusModelId && savedAttempts.length < 2) ||
			(shouldRejectFallback && invocation.modelId === fallbackOpusModelId)
		) {
			// Distinguish a plain invalid request from an authenticated recovery signal.
			throw typeof reason === "number"
				? new adapter.InspectionProviderError(reason)
				: new adapter.InspectionProviderError(400, reason)
		}
		return reply(invocation.modelId)
	})
	try {
		// start a new activity to prove the retention pin survives
		for (let step = 0; step < 2; step++) {
			await withInspectionCalls("one", "guidance", () =>
				inspectionFetch(
					primaryAiModelAlias,
					"high",
					async () => {
						throw Error("wrong payer")
					},
					"inspection",
				)("http://fixture.invalid", { body: JSON.stringify(inspectionRequest) }),
			)
		}
		return { requestedModelIds, savedAttempts, hasRetentionPin }
	} finally {
		mock.restore()
	}
}

test.each([400, 422] as const)(
	"a definite customer %i ends the call without another charge or route",
	async (status) => {
		const run = await runCustomerCalls(status)
		expect(run.requestedModelIds).toEqual([primaryOpusModelId, primaryOpusModelId])
		expect(run.savedAttempts.map((row) => row.costDollars)).toEqual([0, 0])
		expect(run.savedAttempts.every((row) => row.status === "failed" && !row.opusFallback)).toBe(true)
	},
)

test("adapter schema errors are free and the next customer activity returns to 5.6", async () => {
	const run = await runCustomerCalls("schema_enforcement_failed")
	expect(run.requestedModelIds).toEqual([
		primaryOpusModelId,
		primaryOpusModelId,
		fallbackOpusModelId,
		primaryOpusModelId,
	])
	expect(run.savedAttempts.map((row) => row.costDollars).slice(0, 2)).toEqual([0, 0])
})

test("a retention denial on the verified backup pauses the Inspection instead of publishing a gap", async () => {
	await expect(runCustomerCalls("data_retention", fallbackOpusModelId, true)).rejects.toThrow(
		"Inspection provider paused",
	)
})

test("a rejected schema on the customer backup settles free and leaves the next call on the primary", async () => {
	const run = await runCustomerCalls("schema_enforcement_failed", fallbackOpusModelId, true)
	expect(run.requestedModelIds).toEqual([
		primaryOpusModelId,
		primaryOpusModelId,
		fallbackOpusModelId,
		primaryOpusModelId,
	])
	expect(run.savedAttempts[2]).toMatchObject({ status: "failed", costDollars: 0, stopReason: schemaStop })
	expect(run.savedAttempts[3]?.status).toBe("succeeded")
})

test("a retention refusal keeps only this Inspection on verified 5.5 and explains it", async () => {
	const run = await runCustomerCalls("data_retention")
	expect(run.requestedModelIds).toEqual([primaryOpusModelId, fallbackOpusModelId, fallbackOpusModelId])
	expect(run.savedAttempts.every((row) => row.payer === "customer")).toBe(true)
	expect(run.savedAttempts[0]).toMatchObject({
		costDollars: 0,
		modelId: primaryOpusModelId,
		stopReason: "data_retention",
	})
	expect(inspectionModelNote({ opusRetentionFallback: Number(run.hasRetentionPin) })).toContain("data retention")
	await expect(runCustomerCalls("data_retention", "claude-opus-4-8")).rejects.toThrow("paused")
})

test("match only the Bedrock enforcement error and charge the actual serving reply", async () => {
	const bedrock = (): Response =>
		Response.json({ error: { message: "The response could not be completed to match the schema." } }, { status: 400 })
	const run = await runOpusCall([bedrock(), bedrock(), reply(fallbackOpusModelId)])
	expect(run.requestedAliases).toEqual([primaryAiModelAlias, primaryAiModelAlias, fallbackAiModelAlias])
	expect(run.savedAttempts.map((row) => row.costDollars).slice(0, 2)).toEqual([0, 0])
	expect(run.dollars).toBeCloseTo(run.savedAttempts[2]?.costDollars ?? 0, 8)
})

test("the backup cannot substitute another Opus release or send a refused tool result to verification", async () => {
	const run = await runOpusCall([reply(primaryOpusModelId, "refusal"), reply("claude-opus-4-8")])
	expect(run.requestedAliases).toEqual([primaryAiModelAlias, fallbackAiModelAlias])
	expect(run.savedAttempts[1]).toMatchObject({ modelId: "claude-opus-4-8", status: "failed" })
	expect(run.response.ok).toBe(false)
	expect(await run.response.text()).not.toContain("verified")
})
