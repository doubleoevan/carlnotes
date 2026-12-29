import type { InspectionKind } from "@carlnotes/contracts/enums"
import { inspectModelCost } from "@carlnotes/models/budget"
import { inspectionCallContext } from "@carlnotes/models/inspectionCallContext"
import { completedInspectionCostDollars } from "@carlnotes/models/inspectionModelCalls"
import { inspectModel, readInspectionModelPrices } from "@carlnotes/models/models"
import { toToolResultFence } from "@carlnotes/models/prompts/write"
import { type FileNoteErrors, type FileRange, filePayload, parseFileNotes } from "./inspectionFileNotes"
import { loadServerPlaceholderExplanation } from "./serverPlaceholderPrompt"

/** Read a bounded batch under the caller's step reservation without exposing unmasked source. */
export async function readFileBatch({
	inspectionKind,
	system,
	batch,
	errors,
	signal,
	litellmApiKey,
}: {
	inspectionKind: InspectionKind
	system: string
	batch: FileRange[]
	errors?: FileNoteErrors
	signal?: AbortSignal
	litellmApiKey?: string
}) {
	const scope = inspectionCallContext.getStore()
	const security = batch.some((range) => range.input.kinds.includes("security"))
	if (security && scope?.inspectionModel !== "anthropicStandard") {
		throw Error("Unbound Security read")
	}
	// Check the actual deployment on every retry that can produce Security leads.
	if (scope) {
		scope.includesSecurity = security
	}
	const prices = await readInspectionModelPrices(inspectionKind, "fullRead")
	const { client, aiModelAlias, isUsingAnthropicOptions } = inspectModel(inspectionKind, litellmApiKey, "fullRead")
	// Pin the common prefix separately from the fenced files.
	const explanation = await loadServerPlaceholderExplanation(batch.flatMap((range) => range.lines))
	const user = toToolResultFence(system.slice(system.lastIndexOf("\n") + 1))(JSON.stringify(filePayload(batch, errors)))
	const message = await client.beta.messages.create(
		{
			model: aiModelAlias,
			max_tokens: Math.min(
				64000,
				Math.max(
					4096,
					batch.reduce((sum, range) => sum + 300 + range.bytes + range.declarations.length * 200, 0),
				),
			),
			system: [
				{
					type: "text",
					text: explanation ? [explanation, system].join("\n\n") : system,
					...(isUsingAnthropicOptions ? { cache_control: { type: "ephemeral" as const } } : {}),
				},
			],
			messages: [{ role: "user", content: user }],
		},
		{ signal },
	)
	// Charge even a malformed or incomplete answer, withholding its invalid records.
	const text = message.content
		.flatMap((block) => (block.type === "text" ? [block.text] : []))
		.join("")
		.trim()
	const dollars = completedInspectionCostDollars(inspectModelCost(message.usage, prices))
	const notes = parseFileNotes(batch, message.stop_reason === "end_turn" ? text : "", errors)
	return { message, dollars, notes, empty: !text }
}
