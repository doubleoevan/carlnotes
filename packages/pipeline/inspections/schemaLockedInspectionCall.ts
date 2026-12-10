// one schema-locked call on an inspection kind's model with no tools, which the architecture read, each recheck, the
// field notes, the ranks, and the finding titles make: the output is locked to a zod schema's JSON Schema, rewritten
// into what structured outputs accept, and a refusal or a result that the zod schema does not parse returns null. the
// finding titles' call names its own role's alias
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { inspectModelCost } from "@carlnotes/models/budget"
import {
	type Anthropic,
	INSPECTION_OUTPUT_TOKENS,
	type InspectionModelRole,
	inspectModel,
	readInspectionModelPrices,
	toStructuredOutputSchema,
} from "@carlnotes/models/models"
import type { z } from "zod"
import { toJsonSchema } from "./snapshotReadTools"

// the call's kind, role, key, prompt with the system prompt before it if it has one, and output schema
export type SchemaLockedInspectionCallOptions<Output> = {
	signal?: AbortSignal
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
	dollars: number
}

/**
 * Makes one call with no tools and the output locked to the schema, and returns the parsed output with its cost. A
 * refusal, or a result the schema does not parse, returns a null output, and the latter returns the schema's issues.
 */
export async function sendSchemaLockedInspectionCall<Output>({
	inspectionKind,
	role = "inspection",
	litellmApiKey,
	system,
	prompt,
	outputSchema,
	signal,
}: SchemaLockedInspectionCallOptions<Output>): Promise<SchemaLockedInspectionCallResult<Output>> {
	// the role's prices, then the call, with the schema as its output format
	signal?.throwIfAborted()
	const prices = await readInspectionModelPrices(inspectionKind, role)
	const { client, aiModelAlias } = inspectModel(inspectionKind, litellmApiKey, role)
	const message = await client.beta.messages.create(
		{
			model: aiModelAlias,
			max_tokens: INSPECTION_OUTPUT_TOKENS,
			...(system ? { system } : {}),
			output_config: { format: { type: "json_schema", schema: toStructuredOutputSchema(toJsonSchema(outputSchema)) } },
			messages: [{ role: "user", content: prompt }],
		},
		{ signal },
	)
	const dollars = inspectModelCost(message.usage, prices)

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
