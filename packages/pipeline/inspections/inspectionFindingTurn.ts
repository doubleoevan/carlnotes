import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionFindingUsage } from "@carlnotes/contracts/inspectionFindings"
import { INSPECTION_KINDS } from "@carlnotes/contracts/inspections"
import { closedInspectionPass } from "@carlnotes/db/inspectionDispatchLimits"
import {
	type Anthropic,
	INSPECTION_OUTPUT_TOKENS,
	type InspectionModelClient,
	inspectModel,
} from "@carlnotes/models/models"
import { inspectionAttempt, isTransientDependency } from "@carlnotes/server/inspectionRetry"
import type { InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
import { limitLeadContext } from "./leadSessionContext"
import { skipFailedInspectionRequest } from "./schemaLockedInspectionCall"
import type { InspectionTool } from "./snapshotReadTools"

const COMPACTION_BETA = "compact-2026-01-12"

export type InspectionFindingPassPrompts = {
	system: Anthropic.Beta.BetaTextBlockParam[]
	taskLine: string
	compaction: string
}

// Use the same provider selection for a lead request and its checkpoint.
export async function sendLeadSessionTurn(
	options: Pick<
		Parameters<typeof sendInspectionFindingPassTurn>[0],
		"inspectionKind" | "litellmApiKey" | "prompts" | "tools" | "pass" | "signal"
	>,
	isResuming: boolean,
	restartCustomerSession?: () => void,
) {
	const { inspectionKind, litellmApiKey, prompts, tools, pass } = options
	const model = inspectModel(inspectionKind, litellmApiKey, "fullRead")
	const context = { pass, sessionRule: prompts.taskLine, system: prompts.system, tools, model, restartCustomerSession }
	if (isResuming) {
		limitLeadContext(context)
	}
	// Check the next turn after processing its tools, before saving the charge.
	const message = await sendInspectionFindingPassTurn({
		...options,
		model,
		role: "fullRead",
		isLastStep: false,
		isCombinedSubjectRead: false,
	})
	if (!message) {
		throw Error("No lead session response")
	}
	return { message, limitHistory: (resultBytes: number) => limitLeadContext(context, message.usage, resultBytes) }
}

/** Keep the tools stable across turns and disable tool calls on the final step. */
export function sendInspectionFindingPassTurn({
	role,
	model,
	inspectionKind,
	litellmApiKey,
	prompts,
	tools,
	pass,
	isLastStep,
	signal,
	isCombinedSubjectRead,
}: {
	model?: InspectionModelClient
	isCombinedSubjectRead: boolean
	role: "fullRead" | "incrementalRead"
	inspectionKind: InspectionKind
	litellmApiKey?: string
	prompts: InspectionFindingPassPrompts
	tools: InspectionTool[]
	// the pass, whether this is its last step, and the activity's cancellation
	pass: InspectionFindingPassCheckpoint
	isLastStep: boolean
	signal?: AbortSignal
}): Promise<Anthropic.Beta.BetaMessage | null> {
	// Compaction retains file reads, possible findings and risk places.
	const compactionEdit = {
		type: "compact_20260112" as const,
		trigger: { type: "input_tokens" as const, value: INSPECTION_KINDS[inspectionKind].compactionTriggerTokens },
		instructions: prompts.compaction,
	}

	// the turn, with the same tools on every step so the cache holds
	const { client, aiModelAlias, isUsingAnthropicOptions } = model ?? inspectModel(inspectionKind, litellmApiKey, role)
	const request = client.beta.messages.create(
		{
			model: aiModelAlias,
			max_tokens: INSPECTION_OUTPUT_TOKENS,
			system: isUsingAnthropicOptions ? prompts.system : prompts.system.map(({ type, text }) => ({ type, text })),
			tools: tools.map((tool) => tool.definition),
			messages: pass.messages,
			...(isUsingAnthropicOptions ? { cache_control: { type: "ephemeral" as const } } : {}),
			...(isUsingAnthropicOptions && pass.subjectIndex === undefined
				? { betas: [COMPACTION_BETA], context_management: { edits: [compactionEdit] } }
				: {}),
			...(isLastStep ? { tool_choice: { type: "none" as const } } : {}),
		},
		{ signal },
	)

	// keep the normal retry path when no subject got a response and there is no other session to try
	return request.catch((error) => {
		const closedPass = closedInspectionPass(error)
		if (closedPass) {
			throw closedPass
		}
		// whether another subject's session remains, if the subjects are read one at a time
		if (inspectionAttempt.getStore()?.durable) {
			signal?.throwIfAborted()
			if (isTransientDependency(error, "model") || isTransientDependency((error as Error).cause, "model")) {
				throw error
			}
			return skipFailedInspectionRequest(error, signal)
		}
		// keep older attempts on their original retry policy.
		const hasNextSubject =
			!isCombinedSubjectRead &&
			pass.subjectIndex !== undefined &&
			pass.subjectIndex + 1 < INSPECTION_KINDS[inspectionKind].subjects.length
		if (!pass.usage.turnCount && (!hasNextSubject || isLastStep)) {
			throw error
		}
		// otherwise skip a prompt that is too long or a server error, and rethrow any other failure
		return skipFailedInspectionRequest(error, signal)
	})
}

/** Include the usage of each compaction in the same turn. */
export function addInspectionFindingTurnUsage(
	usage: InspectionFindingUsage,
	message: Anthropic.Beta.BetaMessage,
): InspectionFindingUsage {
	// a turn that compacted lists the compaction's own pass among its passes
	const passes = message.usage.iterations?.length ? message.usage.iterations : [message.usage]
	const sumTokens = (readTokens: (tokens: (typeof passes)[number]) => number | null | undefined): number =>
		passes.reduce((sum, tokens) => sum + (readTokens(tokens) ?? 0), 0)
	return {
		...usage,
		turnCount: usage.turnCount + 1,
		compactionCount: usage.compactionCount + message.content.filter((block) => block.type === "compaction").length,
		inputTokens: usage.inputTokens + sumTokens((tokens) => tokens.input_tokens),
		cacheReadTokens: usage.cacheReadTokens + sumTokens((tokens) => tokens.cache_read_input_tokens),
		cacheWriteTokens: usage.cacheWriteTokens + sumTokens((tokens) => tokens.cache_creation_input_tokens),
		outputTokens: usage.outputTokens + sumTokens((tokens) => tokens.output_tokens),
	}
}
