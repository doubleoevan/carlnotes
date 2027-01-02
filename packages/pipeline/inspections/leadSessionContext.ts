import type { Anthropic, InspectionModelClient } from "@carlnotes/models/models"
import { toToolResultFence } from "@carlnotes/models/prompts/write"
import type { InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
import type { InspectionFindingPassPrompts } from "./inspectionFindingTurn"
import type { AnalysisEvidence } from "./inspectionLeads"
import type { LineRange } from "./inspectionLeadVerdicts"
import { fitsInspectionContext, INSPECTION_INPUT_LIMIT, retainedInspectionTokens } from "./inspectionSubjectProgress"
import type { InspectionTool } from "./snapshotReadTools"

type LeadContext = Pick<InspectionFindingPassPrompts, "system"> & {
	pass: InspectionFindingPassCheckpoint
	model: InspectionModelClient
	restartCustomerSession?: () => void
	sessionRule: string
	tools: InspectionTool[]
}

type Message = Anthropic.Beta.BetaMessageParam

// Summarize recent whole lines without changing the verifier's full evidence.
function recentReadRanges(lines: AnalysisEvidence["seen"]): LineRange[] {
	const ranges: LineRange[] = []
	let bytes = 0
	for (let index = lines.length - 1; index >= 0 && ranges.length < 32; index--) {
		const site = lines[index]
		if (!site) {
			continue
		}
		// Merge only consecutive lines in a file.
		const { path, line } = site
		const range = ranges.at(-1)
		if (range?.path === path && range.startLine === line + 1) {
			range.startLine = line
			continue
		}
		// Limit even paths with many quoted characters.
		const nextLineRange = { path, startLine: line, endLine: line }
		bytes += Buffer.byteLength(JSON.stringify(nextLineRange))
		if (bytes > 4096) {
			break
		}
		ranges.push(nextLineRange)
	}
	// Restore the order of the original reads.
	return ranges.reverse()
}

// Keep the latest exchange intact when possible. A single oversized turn may have many calls.
function latestExchange(messages: Message[], remainingBytes: number): Message[] {
	const index = messages.findLastIndex((message) => message.role === "assistant")
	const request = messages[index]?.content
	const reply = messages[index + 1]?.content
	if (index < 0 || !Array.isArray(request) || !Array.isArray(reply)) {
		return []
	}
	// Keep the full response, including reasoning, when it fits.
	const exchange = messages.slice(index, index + 2)
	if (Buffer.byteLength(JSON.stringify(exchange)) < remainingBytes) {
		return exchange
	}
	// Fall back to the latest complete call with its matching result.
	const lastToolCall = request.findLast((block) => block.type === "tool_use")
	if (lastToolCall?.type !== "tool_use") {
		return []
	}
	const matchingToolResult = reply.find(
		(block) => block.type === "tool_result" && block.tool_use_id === lastToolCall.id,
	)
	if (!matchingToolResult) {
		return []
	}
	// Never send one side of a tool exchange alone.
	const toolExchange: Message[] = [
		{ role: "assistant", content: [lastToolCall] },
		{ role: "user", content: [matchingToolResult] },
	]
	return Buffer.byteLength(JSON.stringify(toolExchange)) < remainingBytes ? toolExchange : []
}

// Reuse the original prompt across resets. Preserve the latest verification failure separately.
export function limitLeadContext(
	{ pass, sessionRule, system, tools, model, restartCustomerSession }: LeadContext,
	usage?: Anthropic.Beta.BetaUsage,
	resultBytes = 0,
): void {
	const { messages, leadSession } = pass
	if ((model.isUsingAnthropicOptions && !restartCustomerSession) || !leadSession || messages.length < 2) {
		return
	}
	if (usage && fitsInspectionContext(retainedInspectionTokens(usage), resultBytes)) {
		return
	}
	// Use bytes as a conservative token count when restoring a checkpoint without usage.
	const requestBytes = Buffer.byteLength(JSON.stringify({ system, tools: tools.map((tool) => tool.definition) }))
	if (!usage && fitsInspectionContext(requestBytes, Buffer.byteLength(JSON.stringify(messages)))) {
		return
	}
	// Start a fresh judgment when a customer connection accepts Claude options but omits compaction.
	if (restartCustomerSession) {
		restartCustomerSession()
		return
	}
	// Use only the original block on repeated resets.
	const opening = messages[0]?.content
	const firstBlock = typeof opening === "string" ? { type: "text" as const, text: opening } : opening?.[0]
	if (!firstBlock) {
		return
	}
	// Fence repository paths just like any other result.
	const previouslyRead = recentReadRanges(leadSession.evidence.seen)
	const text = toToolResultFence(sessionRule, pass.nonce)(JSON.stringify({ previouslyRead }))
	const prompt: Message = { role: "user", content: [firstBlock, { type: "text", text }] }
	const lastMessage = messages.at(-1)
	const correction = typeof lastMessage?.content === "string" ? [lastMessage] : []
	// Keep the same input allowance as the subject finder.
	const openingBytes = requestBytes + Buffer.byteLength(JSON.stringify([prompt, ...correction]))
	const exchange = latestExchange(messages, INSPECTION_INPUT_LIMIT - openingBytes)
	pass.messages = [prompt, ...exchange, ...correction]
}
