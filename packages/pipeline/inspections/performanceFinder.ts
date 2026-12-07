// Performance's finder: an agentic read of the snapshot on the kind's model through the proxy's Anthropic Messages
// route. it binds four tools, the three read tools over the snapshot's files held in memory and reportInspectionFinding,
// fences each tool result under the pass's one nonce with the task after it, caches the system prompt and the context
// with a breakpoint and the conversation automatically, and compacts on the server at the kind's trigger. it has no step
// limit: at its Budget it gets one last step that may call no tool, and a refusal ends it as the Budget does
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { INSPECTION_KINDS, type InspectionFindingUsage } from "@carlnotes/contracts/inspections"
import { inspectModelCost } from "@carlnotes/models/budget"
import {
	type Anthropic,
	INSPECTION_OUTPUT_TOKENS,
	inspectModel,
	readInspectionModelPrices,
} from "@carlnotes/models/models"
import { type BuiltPrompt, fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { loadPromptFragment } from "@carlnotes/models/prompts/fragment"
import { toToolResultFence, writePrompt } from "@carlnotes/models/prompts/write"
import { reportErrorName } from "@carlnotes/server/monitoring"
import { z } from "zod"
import type { FindingPassCheckpoint } from "./inspectionCheckpoint"
import { writeInspectionFieldNotesBlock } from "./inspectionFieldNotes"
import { type RiskPlace, riskPlace } from "./readInspectionArchitecture"
import { type InspectionContext, toInspectionContextText } from "./readInspectionContext"
import { createSnapshotReadTools, type InspectionTool, runToolUses, toInspectionTool } from "./snapshotReadTools"
import {
	inspectionFindingReport,
	toPassFindings,
	type VerifiedInspectionFinding,
	verifyInspectionFinding,
} from "./verifyInspectionFinding"

// the server-side compaction's beta
const COMPACTION_BETA = "compact-2026-01-12"

// the loop's final message: the risk places of a mechanism that reaches outside the module paths
const finalMessage = z.object({ riskPlaces: z.array(riskPlace).optional() })

// what a finder reads, and the step it starts from
export type InspectionFinderOptions = {
	inspectionKind: InspectionKind
	snapshotFiles: Map<string, string>
	context: InspectionContext
	modulePaths: string[] | null
	litellmApiKey?: string
	// the Topic's active field notes, newest first, which the context ends with
	fieldNotes?: string[]
	// the pass so far, fresh or resumed, and the save after each step with the dollars that step cost
	pass: FindingPassCheckpoint
	savePass: (pass: FindingPassCheckpoint, stepDollars: number) => Promise<void>
	// the activity's cancellation, which stops the pass between steps and aborts a turn under way
	signal?: AbortSignal
}

// the prompts of one pass: the system blocks, the task line, and the compaction's instructions
type FindingPassPrompts = { system: Anthropic.Beta.BetaTextBlockParam[]; taskLine: string; compaction: string }

/**
 * Runs Performance's finding pass from the step it is given until it ends, saving each step, and returns the ended pass
 * with its verified findings, one for each fingerprint, and the risk places of its final message.
 */
export async function findPerformanceFindings(options: InspectionFinderOptions): Promise<FindingPassCheckpoint> {
	// the prompts, and the pass, which a fresh pass starts with the task line
	const { inspectionKind, snapshotFiles, litellmApiKey, savePass, signal } = options
	const prompts = await buildFindingPassPrompts(options)
	let pass = options.pass.messages.length
		? options.pass
		: { ...options.pass, messages: [{ role: "user" as const, content: prompts.taskLine }] }

	// the four tools, where a report adds a verified finding to the findings the next save keeps
	let reportedFindings = pass.findings
	const reportTool = toReportTool(inspectionKind, snapshotFiles, (finding) => {
		reportedFindings = toPassFindings([...reportedFindings, finding])
	})
	const tools = [...createSnapshotReadTools(snapshotFiles), reportTool]
	const fenceToolResult = toToolResultFence(prompts.taskLine, pass.nonce)

	// one step at a time until the pass ends. the step at the Budget may call no tool
	while (!pass.ending) {
		signal?.throwIfAborted()
		const isLastStep = pass.spentDollars >= pass.budgetDollars
		const turn = { inspectionKind, litellmApiKey, prompts, tools, pass, isLastStep, signal }
		const prices = await readInspectionModelPrices(inspectionKind, "fullRead")
		const message = await sendFindingPassTurn(turn)
		const stepDollars = inspectModelCost(message.usage, prices)
		pass = {
			...pass,
			step: pass.step + 1,
			spentDollars: pass.spentDollars + stepDollars,
			messages: [...pass.messages, { role: "assistant", content: message.content }],
			usage: addTurnUsage(pass.usage, message),
		}

		// the turn's tool calls answered or its ending, saved with what the step cost
		const answerToolUses = (toolUses: Anthropic.Beta.BetaToolUseBlock[]): Anthropic.Beta.BetaMessageParam =>
			runToolUses(toolUses, tools, fenceToolResult)
		pass = { ...toAnsweredPass({ pass, message, isLastStep, answerToolUses }), findings: reportedFindings }
		await savePass(pass, stepDollars)
	}
	return pass
}

// the pass after a turn: a refusal ends it, a tool call before the last step is answered, a paused turn goes on, and
// any other message is the final one, which ends it with its risk places
function toAnsweredPass({
	pass,
	message,
	isLastStep,
	answerToolUses,
}: {
	pass: FindingPassCheckpoint
	message: Anthropic.Beta.BetaMessage
	isLastStep: boolean
	answerToolUses: (toolUses: Anthropic.Beta.BetaToolUseBlock[]) => Anthropic.Beta.BetaMessageParam
}): FindingPassCheckpoint {
	// a refusal ends the pass, and a tool call before the last step is answered
	const toolUses = message.content.filter((block) => block.type === "tool_use")
	if (message.stop_reason === "refusal") {
		return { ...pass, ending: { status: "refused", riskPlaces: [] } }
	}
	// A truncated turn can contain incomplete tool arguments or JSON. Retry from the last complete exchange.
	if (message.stop_reason === "max_tokens") {
		const completeMessages = pass.messages.slice(0, -1)
		if (isLastStep || pass.isRetryingTruncatedTurn) {
			return { ...pass, messages: completeMessages, ending: { status: "stoppedAtBudget", riskPlaces: [] } }
		}
		return { ...pass, isRetryingTruncatedTurn: true, messages: completeMessages }
	}
	pass = { ...pass, isRetryingTruncatedTurn: false }
	if (toolUses.length && !isLastStep) {
		return { ...pass, messages: [...pass.messages, answerToolUses(toolUses)] }
	}

	// a paused turn goes on, and a final message ends the pass
	if (message.stop_reason === "pause_turn" || message.stop_reason === "compaction") {
		return pass
	}
	return { ...pass, ending: { status: isLastStep ? "stoppedAtBudget" : "finished", riskPlaces: toRiskPlaces(message) } }
}

// one turn: the system prompt and the context under one cache breakpoint, the conversation cached automatically, the
// compaction at the kind's trigger, and no tool call on the last step
function sendFindingPassTurn({
	inspectionKind,
	litellmApiKey,
	prompts,
	tools,
	pass,
	isLastStep,
	signal,
}: {
	inspectionKind: InspectionKind
	litellmApiKey?: string
	prompts: FindingPassPrompts
	tools: InspectionTool[]
	// the pass, whether this is its last step, and the activity's cancellation
	pass: FindingPassCheckpoint
	isLastStep: boolean
	signal?: AbortSignal
}): Promise<Anthropic.Beta.BetaMessage> {
	// the compaction keeps the files read, the leads, and the risk places
	const compactionEdit = {
		type: "compact_20260112" as const,
		trigger: { type: "input_tokens" as const, value: INSPECTION_KINDS[inspectionKind].compactionTriggerTokens },
		instructions: prompts.compaction,
	}

	// the turn, with the same tools on every step so the cache holds
	const { client, model } = inspectModel(inspectionKind, litellmApiKey, "fullRead")
	return client.beta.messages.create(
		{
			model,
			max_tokens: INSPECTION_OUTPUT_TOKENS,
			system: prompts.system,
			tools: tools.map((tool) => tool.definition),
			messages: pass.messages,
			cache_control: { type: "ephemeral" },
			betas: [COMPACTION_BETA],
			context_management: { edits: [compactionEdit] },
			...(isLastStep ? { tool_choice: { type: "none" as const } } : {}),
		},
		{ signal },
	)
}

// the system prompt, then the context and the field notes fenced under the pass's nonce with the cache breakpoint, the
// task line, and the compaction's instructions
async function buildFindingPassPrompts({
	context,
	modulePaths,
	fieldNotes = [],
	pass,
}: Pick<InspectionFinderOptions, "context" | "modulePaths" | "fieldNotes" | "pass">): Promise<FindingPassPrompts> {
	// the fragments, the system prompt, and the field notes block, empty for a Topic with none
	const [taskLine, compaction, { prompt: systemPrompt }, fieldNotesBlock] = await Promise.all([
		loadPromptFragment("inspection-performance-task"),
		loadPromptFragment("inspection-finding-pass-compaction"),
		buildPerformanceFindingsPrompt(modulePaths),
		writeInspectionFieldNotesBlock(fieldNotes, pass.nonce),
	])

	// the context with the field notes as its own block, which the breakpoint closes with the system prompt before it
	const contextBlocks = [toInspectionContextText(context, pass.nonce), fieldNotesBlock, taskLine]
	const contextText = contextBlocks.filter(Boolean).join("\n\n")
	const system: Anthropic.Beta.BetaTextBlockParam[] = [
		{ type: "text", text: systemPrompt },
		{ type: "text", text: contextText, cache_control: { type: "ephemeral" } },
	]
	return { system, taskLine, compaction }
}

/**
 * Builds the finding pass's system prompt, with the module paths fenced below its instructions and the task last.
 */
export async function buildPerformanceFindingsPrompt(modulePaths: string[] | null): Promise<BuiltPrompt> {
	const [{ template, name, registryPrompt }, inspectionHotPathBlock] = await Promise.all([
		fetchPromptTemplate("inspection-performance-findings"),
		loadPromptFragment("inspection-hot-path"),
	])
	const prompt = writePrompt(template, { modulePaths: modulePaths?.join("\n") || "none" }, { inspectionHotPathBlock })
	return { prompt, name, registryPrompt }
}

// the report tool: a verified report is added to the pass, and a refused one returns its reason to correct
function toReportTool(
	inspectionKind: InspectionKind,
	snapshotFiles: Map<string, string>,
	addFinding: (finding: VerifiedInspectionFinding) => void,
): InspectionTool {
	return toInspectionTool({
		name: "reportInspectionFinding",
		description: "Records one finding. Code checks it against the snapshot and returns why it was refused, if it was.",
		inputSchema: inspectionFindingReport,
		run: (report) => {
			const verification = verifyInspectionFinding({ inspectionKind, report, snapshotFiles })
			if (verification.status === "refused") {
				return { text: verification.reason, isError: true }
			}
			addFinding(verification.finding)
			return { text: "Recorded.", isError: false }
		},
	})
}

// the risk places of the final message's JSON object. a message with none, or one that does not parse, names none
function toRiskPlaces(message: Anthropic.Beta.BetaMessage): RiskPlace[] {
	// the object between the text's first opening brace and its last closing one
	const text = message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("")
	const jsonText = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)

	// a final message that does not parse is reported by its error's name, because the message may quote its text
	try {
		return finalMessage.parse(JSON.parse(jsonText)).riskPlaces ?? []
	} catch (error) {
		reportErrorName(error, "inspection", { read: "finalMessage" })
		return []
	}
}

// the usage after one more turn: its tokens, summed over its sampling passes if it lists them, and its compactions
function addTurnUsage(usage: InspectionFindingUsage, message: Anthropic.Beta.BetaMessage): InspectionFindingUsage {
	// a turn that compacted lists the compaction's own pass among its passes
	const passes = message.usage.iterations?.length ? message.usage.iterations : [message.usage]
	const sumTokens = (readTokens: (tokens: (typeof passes)[number]) => number | null | undefined): number =>
		passes.reduce((sum, tokens) => sum + (readTokens(tokens) ?? 0), 0)
	return {
		turnCount: usage.turnCount + 1,
		compactionCount: usage.compactionCount + message.content.filter((block) => block.type === "compaction").length,
		inputTokens: usage.inputTokens + sumTokens((tokens) => tokens.input_tokens),
		cacheReadTokens: usage.cacheReadTokens + sumTokens((tokens) => tokens.cache_read_input_tokens),
		cacheWriteTokens: usage.cacheWriteTokens + sumTokens((tokens) => tokens.cache_creation_input_tokens),
		outputTokens: usage.outputTokens + sumTokens((tokens) => tokens.output_tokens),
	}
}
