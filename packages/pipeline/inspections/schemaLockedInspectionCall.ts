// one schema-locked call on an inspection kind's model with no tools, which the architecture read, each recheck, the
// field notes, the ranks, and the finding titles make: the output is locked to a zod schema's JSON Schema, rewritten
// into what structured outputs accept, and a refusal or a result that the zod schema does not parse returns null. the
// finding titles' call names its own role's alias
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { inspectModelCost } from "@carlnotes/models/budget"
import { DECISION_MODEL_UNAVAILABLE, isUnexpectedDecisionModel } from "@carlnotes/models/inspectionDecisionModel"
import type { InspectionModelRole } from "@carlnotes/models/inspectionModelAliases"
import { completedInspectionCostDollars, withInspectionResult } from "@carlnotes/models/inspectionModelCalls"
import { VERIFICATION_ALLOWANCE_EXHAUSTED } from "@carlnotes/models/inspectionModelRouting"
import {
	type Anthropic,
	INSPECTION_OUTPUT_TOKENS,
	inspectModel,
	readInspectionModelPrices,
	toStructuredOutputSchema,
} from "@carlnotes/models/models"
import { toStablePromptIdentity } from "@carlnotes/models/prompts/write"
import { isTransientDependency } from "@carlnotes/server/inspectionRetry"
import { reportErrorName } from "@carlnotes/server/monitoring"
import type { z } from "zod"
import { InspectionOutage, sendAgainAfterLostResponse } from "./inspectionPassEnding"
import { loadServerPlaceholderExplanation } from "./serverPlaceholderPrompt"
import { toJsonSchema } from "./snapshotReadTools"

// the call's kind, role, key, prompt with the system prompt before it if it has one, and output schema
export type SchemaLockedInspectionCallOptions<Output> = {
	signal?: AbortSignal
	canSkipFailedInspectionRequest?: boolean
	pauseOnOutage?: boolean
	inspectionKind: InspectionKind
	role?: InspectionModelRole
	litellmApiKey?: string
	// what the call sends and the shape its output is locked to
	system?: string
	prompt: string
	outputSchema: z.ZodType<Output>
}

// what the call returns: the parsed output or null with the schema's issues if the result did not parse, its stop
// reason, and its cost
export type SchemaLockedInspectionCallResult<Output> = {
	output: Output | null
	outputIssues: { path: PropertyKey[]; message: string }[]
	stopReason: Anthropic.Beta.BetaMessage["stop_reason"]
	unavailableReason?: string
	providerFailed?: boolean
	// whether the call was never sent, because its allowance could no longer pay for it
	isAllowanceExhausted?: boolean
	dollars: number
}

// Match an error that the dispatcher threw, directly or as the cause of the provider wrapper's error.
function hasDispatchError(error: unknown, message: string): boolean {
	return (
		error instanceof Error && [error, error.cause].some((cause) => cause instanceof Error && cause.message === message)
	)
}

// Pause durable checks only after the model dispatcher has exhausted the allowed routes.
function isUnavailableProvider(error: unknown): boolean {
	const failure = error as { status?: number; freeRejection?: boolean; cause?: unknown }
	// Read the cause too, because the provider's client wraps what the dispatcher threw.
	const failureMessage = String(error) + String(failure?.cause)
	if (/outcome unconfirmed|receipt write unconfirmed/i.test(failureMessage)) {
		return false
	}
	// Keep a denied provider eligible for a later retry with refreshed access.
	return (
		!!failure?.freeRejection ||
		[401, 402, 403, 404].includes(failure?.status ?? 0) ||
		isTransientDependency(error, "model") ||
		isTransientDependency(failure?.cause, "model") ||
		/provider (paused|unavailable)|payer unavailable|route rejected/i.test(failureMessage)
	)
}

/**
 * Skip a rejected input or server error after the SDK's retries. Keep cancellation, account failures,
 * unconfirmed charges and errors outside the model request on the normal activity retry path.
 */
export function skipFailedInspectionRequest(error: unknown, signal?: AbortSignal): null {
	signal?.throwIfAborted()
	if (!(error instanceof Error) || !("status" in error) || typeof error.status !== "number") {
		throw error
	}

	// distinguish a single overlong prompt from an invalid model configuration
	const isPromptTooLong =
		error.status === 413 ||
		(error.status === 400 && /prompt is too long|context length exceeded|context_length_exceeded/i.test(error.message))
	if (!isPromptTooLong && (error.status < 500 || error.status >= 600)) {
		throw error
	}

	// report the skipped request by its status, and skip it
	reportErrorName(error, "inspection", { read: "modelRequest", status: String(error.status) })
	return null
}

/**
 * Makes one call with no tools and the output locked to the schema, and returns the parsed output with its cost. A
 * refusal, or a result the schema does not parse, returns a null output, and the latter returns the schema's issues.
 */
export async function sendSchemaLockedInspectionCall<Output>(
	options: SchemaLockedInspectionCallOptions<Output>,
): Promise<SchemaLockedInspectionCallResult<Output>> {
	// reuse validated results across interrupted attempts with identical inputs.
	options.signal?.throwIfAborted()
	const { inspectionKind, role, prompt, outputSchema } = options
	const schema = toStructuredOutputSchema(toJsonSchema(outputSchema))
	// explain the placeholders of private package servers if the call's text holds one. a call without one keeps its
	// identity
	const placeholderExplanation = await loadServerPlaceholderExplanation([prompt])
	const system = [options.system, placeholderExplanation].filter(Boolean).join("\n\n") || undefined
	// compare stable identities and send the original randomly fenced request
	const requestIdentity = {
		inspectionKind,
		role,
		system: system && toStablePromptIdentity(system),
		prompt: toStablePromptIdentity(prompt),
		schema,
	}
	return withInspectionResult(requestIdentity, () => requestStructuredOutput({ ...options, system }, schema))
}

async function requestStructuredOutput<Output>(
	{
		inspectionKind,
		role = "inspection",
		litellmApiKey,
		system,
		prompt,
		outputSchema,
		signal,
		canSkipFailedInspectionRequest,
		pauseOnOutage,
	}: SchemaLockedInspectionCallOptions<Output>,
	schema: ReturnType<typeof toStructuredOutputSchema>,
): Promise<SchemaLockedInspectionCallResult<Output>> {
	// the role's prices, then the call, with the schema as its output format
	signal?.throwIfAborted()
	const prices = await readInspectionModelPrices(inspectionKind, role)
	const { client, aiModelAlias } = inspectModel(inspectionKind, litellmApiKey, role)
	const sendRequest = async (): Promise<Anthropic.Beta.BetaMessage> =>
		client.beta.messages.create(
			{
				model: aiModelAlias,
				max_tokens: INSPECTION_OUTPUT_TOKENS,
				...(system ? { system } : {}),
				output_config: { format: { type: "json_schema", schema } },
				messages: [{ role: "user", content: prompt }],
			},
			{ signal },
		)
	const request = sendAgainAfterLostResponse(sendRequest, signal)
	// only a failed model request can leave an optional check without a response
	let unavailableReason: string | undefined
	let providerFailed = false
	let isAllowanceExhausted = false
	const message = await (canSkipFailedInspectionRequest
		? request.catch((error) => {
				// Give cancellation precedence over any provider pause.
				signal?.throwIfAborted()
				// Keep all findings if the pinned provider cannot serve the required judgment model.
				if (hasDispatchError(error, DECISION_MODEL_UNAVAILABLE)) {
					unavailableReason =
						"The connected model cannot make this judgment. The required finding model is unavailable."
					return null
				}
				// Leave a check that no longer fits its allowance to the next Inspection.
				if (hasDispatchError(error, VERIFICATION_ALLOWANCE_EXHAUSTED)) {
					isAllowanceExhausted = true
					return null
				}
				// Pause a durable read only for an actual provider outage.
				if (pauseOnOutage && isUnavailableProvider(error)) {
					throw new InspectionOutage()
				}
				// Keep deterministic prompt rejections out of provider retries.
				providerFailed =
					isUnavailableProvider(error) ||
					(error instanceof Error && "status" in error && typeof error.status === "number" && error.status >= 500)
				return skipFailedInspectionRequest(error, signal)
			})
		: request)
	// Charge only a request that returned a provider response.
	if (!message) {
		return {
			output: null,
			outputIssues: [],
			stopReason: null,
			dollars: 0,
			unavailableReason,
			...(providerFailed ? { providerFailed } : {}),
			...(isAllowanceExhausted ? { isAllowanceExhausted } : {}),
		}
	}
	const dollars = completedInspectionCostDollars(inspectModelCost(message.usage, prices))
	// Account for a misrouted call without consuming its judgment.
	if (isUnexpectedDecisionModel()) {
		return {
			output: null,
			outputIssues: [{ path: ["model"], message: "Unexpected judgment model" }],
			unavailableReason: "The responding model cannot make this judgment. The required finding model did not respond.",
			stopReason: message.stop_reason,
			dollars,
		}
	}

	// the text's JSON parsed by the schema, or null for a refusal or a result that does not parse, with the schema's issues
	const text = message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("")
	const parsedOutput = message.stop_reason === "refusal" ? null : outputSchema.safeParse(toJson(text))
	return {
		output: parsedOutput?.success ? parsedOutput.data : null,
		outputIssues: parsedOutput?.error?.issues ?? [],
		stopReason: message.stop_reason,
		dollars,
	}
}

// the JSON value of a text, or null if it holds none
function toJson(text: string): unknown {
	try {
		return JSON.parse(text)
	} catch {
		return null
	}
}
