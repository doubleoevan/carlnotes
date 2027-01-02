import type { InspectionKind } from "@carlnotes/contracts/enums"
import { inspectModelCost } from "@carlnotes/models/budget"
import { inspectionCallContext } from "@carlnotes/models/inspectionCallContext"
import { canDecideFinding, withFindingDecision } from "@carlnotes/models/inspectionDecisionModel"
import {
	completedInspectionCostDollars,
	recordInspectionTools,
	withInspectionStep,
} from "@carlnotes/models/inspectionModelCalls"
import { toInspectionModelId } from "@carlnotes/models/inspectionModelCallUsage"
import type { Anthropic } from "@carlnotes/models/models"
import { readInspectionModelPrices } from "@carlnotes/models/models"
import { toToolResultFence } from "@carlnotes/models/prompts/write"
import { sendFileRequest, shouldStopFindingPass } from "./analyzeInspectionLeads"
import type { LeadSession } from "./inspectionCheckpoint"
import { evidenceDigest } from "./inspectionFileNotes"
import { distinctCitedSites } from "./inspectionFindingReports"
import { addInspectionFindingTurnUsage, sendLeadSessionTurn } from "./inspectionFindingTurn"
import type { AnalysisEvidence, InspectionLeadDecision, LeadDecisions } from "./inspectionLeads"
import { createLeadVerifier, type LineRange } from "./inspectionLeadVerdicts"
import {
	groupMatchingLeads,
	type Judgment,
	leadJudgmentMessage,
	MAX_FOLLOW_UP_BYTES,
	permittedLeadFiles,
} from "./inspectionLeadWindow"
import {
	createLeadSessionTools,
	createToolCallDigest,
	recordToolCalls,
	type ToToolCallDigest,
} from "./leadSessionToolCalls"
import { type InspectionTool, runToolUses } from "./snapshotReadTools"
import { toCorrection, toFailedRuleName, type VerificationRule } from "./verificationRules"

// Start a lead again after this many refused answers in a row without new evidence, and leave it open after as many more.
const REFUSED_ANSWER_LIMIT = 3
// The longest of 374 measured sessions that reached a verdict without repeating themselves took 13 turns.
const LEAD_SESSION_TURN_LIMIT = 30

type LeadSessionInput = Judgment & { decisions: LeadDecisions; sessionRule: string }

/** Returns whether a lead waits for a tool session: no judgment has settled it, and no session has ended on it. */
export function needsLeadSession(decision: InspectionLeadDecision | undefined): boolean {
	return decision?.outcome === "unresolved" && !decision.isLeadSessionEnded
}

// Reuse the finder's read, search, directory and map tools within one subject's permitted evidence.
function sessionTools(
	input: LeadSessionInput,
	visible: Map<string, string>,
	evidence: AnalysisEvidence,
): InspectionTool[] {
	const { options, files } = input
	return createLeadSessionTools({
		visibleFiles: visible,
		repositoryMap: options.sourceRead.map,
		toTurn: () => options.pass.step,
		recordRead: (_, range) => {
			if (!range) {
				return
			}
			// Keep exact whole lines for citation, never a partial page or a search snippet.
			const { path, start, end } = range
			const source = visible.get(path)?.split("\n")
			const file = files.get(path)
			if (!source || !file) {
				return
			}
			// Record every visible line against its actual revision.
			evidence.hashes[path] = file.hash
			for (let line = start; line <= end; line++) {
				if (source[line - 1]?.trim()) {
					evidence.seen.push({ path, line })
				}
			}
		},
	})
}

/** Finish every unresolved mechanism with the same scoped tools and receipt stream as the finder. */
export async function resolveOpenLeads(input: LeadSessionInput): Promise<void> {
	const { group, files, decisions } = input
	const unresolvedLeads = group.filter((lead) => needsLeadSession(decisions[lead.id]))
	// Keep each unresolved mechanism on its own conversation.
	for (const relatedLeads of groupMatchingLeads(unresolvedLeads, files)) {
		if (await shouldStopFindingPass(input.options)) {
			return
		}
		await resolveMechanism({ ...input, group: relatedLeads, system: [input.system, input.sessionRule].join("\n\n") })
	}
}

async function resolveMechanism(input: LeadSessionInput): Promise<void> {
	const { options, group, system, sessionRule } = input
	const { pass, inspectionKind, signal, litellmApiKey } = options
	const visible = permittedLeadFiles(input)
	const firstLead = group[0]
	if (!firstLead || !visible.has(firstLead.path)) {
		throw Error("Missing lead session scope")
	}
	// Bind a continuation to the exact mechanism.
	const identity = evidenceDigest(group.map((lead) => lead.id))
	if (pass.leadSession?.identity !== identity) {
		pass.leadSession = { identity, evidence: { sessionToolCalls: [], hashes: {}, queries: [], seen: [] } }
		pass.messages = []
	}
	const prompts = { system: [{ type: "text" as const, text: system }], taskLine: sessionRule, compaction: sessionRule }
	// Rebuild the scoped tools without granting new citations.
	let isResuming = pass.messages.length > 0
	let tools = sessionTools(input, visible, pass.leadSession.evidence)
	const toToolCallDigest = createToolCallDigest({ visibleFiles: visible, repositoryMap: options.sourceRead.map })
	// Bound every extra request by the same live Stop, deadline, model and money checks.
	while (pass.leadSession && !(await shouldStopFindingPass(options))) {
		const session: LeadSession = pass.leadSession
		if (!pass.messages.length) {
			// Wait for the earlier files whose reports the first message lists.
			await options.waitForLinkedFiles?.()
			pass.messages = [{ role: "user", content: toFirstSessionMessage(input, visible, session) }]
			tools = sessionTools(input, visible, session.evidence)
		}
		await sendFileRequest(options, (step) =>
			withFindingDecision(inspectionKind, "analysis", () =>
				withInspectionStep(
					"finder",
					async () => {
						const prices = await readInspectionModelPrices(inspectionKind, "fullRead")
						// Check older checkpoints once before sending them to a model without compaction.
						const { message, limitHistory } = await sendLeadSessionTurn(
							{ inspectionKind, litellmApiKey, prompts, tools, pass, signal },
							isResuming,
							// A customer Anthropic connection strips the provider's compaction request.
							inspectionCallContext.getStore()?.customerProvider === "anthropic"
								? () => {
										session.evidence.seen = []
										pass.messages = [{ role: "user", content: toFirstSessionMessage(input, visible, session) }]
									}
								: undefined,
						)
						isResuming = false
						// Include all tool and correction turns in the price.
						const cost = completedInspectionCostDollars(inspectModelCost(message.usage, prices))
						pass.step = step
						pass.usage = addInspectionFindingTurnUsage(pass.usage, message)
						pass.spentDollars += cost
						pass.usage.analysisMicros = (pass.usage.analysisMicros ?? 0) + Math.round(cost * 1e6)
						// Verify the reply and save its charge before advancing.
						const measurements: { name: string; resultBytes: number }[] = []
						processSessionTurn({ input, visible, session, message, tools, toToolCallDigest, measurements })
						endStuckSession(input, session)
						// Save the trimmed conversation alongside the evidence and this turn's charge.
						const resultBytes = measurements.reduce((total, measurement) => total + measurement.resultBytes, 0)
						limitHistory(resultBytes)
						await recordInspectionTools(measurements)
						await options.savePass(pass, cost)
					},
					step,
					firstLead.subject,
				),
			),
		)
	}
}

// Show every line that an earlier conversation read, so that a fresh one can cite it. A new session has none.
function toFirstSessionMessage(input: LeadSessionInput, visible: Map<string, string>, session: LeadSession): string {
	const { group } = input
	const { evidence, failedRules } = session
	const earlierLines = evidence.seen
	let earlierRanges: LineRange[] = []
	if (earlierLines.length) {
		// Leave out the lines that the first message shows without a request.
		const firstWindowEvidence: AnalysisEvidence = { hashes: {}, queries: [], seen: [] }
		leadJudgmentMessage(input, [group], visible, firstWindowEvidence, [])
		const shownLines = new Set(firstWindowEvidence.seen.map(toLineKey))
		earlierRanges = toLineRanges(
			earlierLines.filter((line) => !shownLines.has(toLineKey(line))),
			visible,
		)
	}
	// Count only the lines and the lookups of this message. Keep the file revisions and the session's tool calls.
	Object.assign(evidence, { seen: [], queries: [] })
	return leadJudgmentMessage({ ...input, failedRules }, [group], visible, evidence, earlierRanges)
}

function toLineKey({ path, line }: AnalysisEvidence["seen"][number]): string {
	return JSON.stringify([path, line])
}

function toLineRanges(lines: AnalysisEvidence["seen"], visible: Map<string, string>): LineRange[] {
	const ranges: LineRange[] = []
	for (const [path, fileLines] of Map.groupBy(distinctCitedSites(lines), (line) => line.path)) {
		const source = visible.get(path)?.split("\n") ?? []
		for (const { line } of fileLines.sort((firstLine, secondLine) => firstLine.line - secondLine.line)) {
			// Join lines with at most two others between them.
			const range = ranges.at(-1)
			const isNearbyLine = range?.path === path && line - range.endLine <= 3
			// Keep each range within the size that one message shows.
			if (
				isNearbyLine &&
				Buffer.byteLength(source.slice(range.startLine - 1, line).join("\n")) <= MAX_FOLLOW_UP_BYTES
			) {
				range.endLine = line
				continue
			}
			// Start a new range at any other line.
			ranges.push({ path, startLine: line, endLine: line })
		}
	}

	return ranges
}

// one response of a session, with what checks it and the tools that it can call
type LeadSessionTurn = {
	input: LeadSessionInput
	visible: Map<string, string>
	session: LeadSession
	message: Anthropic.Beta.BetaMessage
	tools: InspectionTool[]
	toToolCallDigest: ToToolCallDigest
	measurements: { name: string; resultBytes: number }[]
}

function processSessionTurn(turn: LeadSessionTurn): void {
	const { input, session, message, tools, toToolCallDigest, measurements } = turn
	const { pass, inspectionKind } = input.options
	// Count every response toward the limit of the whole session.
	session.turnCount = (session.turnCount ?? 0) + 1
	const incompleteAnswerRule = toIncompleteAnswerRule(inspectionKind, message)
	if (incompleteAnswerRule || message.stop_reason === "end_turn") {
		verifySessionAnswer(turn, incompleteAnswerRule)
		return
	}
	// Read tools never settle a decision in the same message that requested their evidence.
	const toolCalls = message.content.filter((block) => block.type === "tool_use")
	const { evidence } = session
	// Record what each tool call shows, so that the next Inspection can compare it.
	recordToolCalls({ evidence, toolCalls, toToolCallDigest })
	// Add every file's revision too. A session that an earlier release began has no list of its tool calls.
	if (toolCalls.some((toolCall) => toolCall.name !== "readFile")) {
		evidence.searchScope = evidenceDigest([...input.files].map(([path, file]) => [path, file.hash]))
	}
	const seenLineCount = distinctCitedSites(evidence.seen).length
	const toolResults = runToolUses(toolCalls, tools, toToolResultFence(input.sessionRule, pass.nonce), measurements)
	pass.messages.push({ role: "assistant", content: message.content }, toolResults)
	// Count the refused answers from zero after a line or a result that the session had not seen.
	const hasNewLines = distinctCitedSites(evidence.seen).length > seenLineCount
	const hasNewResults = addSeenResults(session, toolCalls, toolResults)
	if (hasNewLines || hasNewResults) {
		session.refusedAnswerCount = 0
	}
}

// Never trust a wrong model, a refusal or a partial generation.
function toIncompleteAnswerRule(
	inspectionKind: InspectionKind,
	{ content, stop_reason: stopReason }: Anthropic.Beta.BetaMessage,
): VerificationRule | undefined {
	const completedCall = inspectionCallContext.getStore()?.completed
	if (completedCall && !canDecideFinding(inspectionKind, completedCall.modelId)) {
		return "unexpectedModel"
	}
	if (stopReason === "refusal") {
		return "modelRefusal"
	}
	// Read a complete answer or a tool request only.
	const isToolRequest = stopReason === "tool_use" && content.some((block) => block.type === "tool_use")
	return stopReason === "end_turn" || isToolRequest ? undefined : "cutOffAnswer"
}

// Remember each search, folder and map result. A read counts by its lines instead, because its text names the turn.
function addSeenResults(
	session: LeadSession,
	toolCalls: Anthropic.Beta.BetaToolUseBlock[],
	{ content }: Anthropic.Beta.BetaMessageParam,
): boolean {
	const readCallIds = new Set(toolCalls.filter(({ name }) => name === "readFile").map(({ id }) => id))
	const seenResultDigests = new Set(session.seenResultDigests)
	const seenResultCount = seenResultDigests.size
	// Leave out a failed call.
	for (const toolResult of Array.isArray(content) ? content : []) {
		if (toolResult.type === "tool_result" && !toolResult.is_error && !readCallIds.has(toolResult.tool_use_id)) {
			seenResultDigests.add(evidenceDigest(toolResult.content))
		}
	}
	session.seenResultDigests = [...seenResultDigests]
	return seenResultDigests.size > seenResultCount
}

// The verifier decides on every complete answer. Name the failed rule in place of an answer that it refuses.
function verifySessionAnswer(
	{ input, visible, session, message }: LeadSessionTurn,
	incompleteAnswerRule: VerificationRule | undefined,
): void {
	const { group, decisions, options } = input
	const { pass } = options
	// Verify the answer against a separate record of decisions.
	const settled: LeadDecisions = {}
	const verdict = createLeadVerifier({ ...input, decisions: settled }, [group], visible, session.evidence)
	if (!incompleteAnswerRule) {
		verdict.settle(message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join(""))
	}
	// Keep the original open decision until every location on this mechanism passes verification.
	if (group.every((lead) => settled[lead.id])) {
		Object.assign(decisions, settled)
		session.evidence.seen = []
		pass.messages = []
		pass.leadSession = undefined
		return
	}
	// Never echo the rejected text, verifier prose, private identifiers or an invented citation.
	const failedRule =
		incompleteAnswerRule ?? verdict.corrections[0] ?? (verdict.requested[0] ? "useReadTool" : "missingId")
	session.refusedAnswerCount = (session.refusedAnswerCount ?? 0) + 1
	// Keep the rules that earlier answers failed, so that a repair of one does not break another again.
	const earlierFailedRules = session.failedRules ?? []
	const otherFailedRules = earlierFailedRules.filter((rule) => JSON.stringify(rule) !== JSON.stringify(failedRule))
	session.failedRules = [...otherFailedRules, failedRule]
	// Resume from the tool history, replacing the correction instead of growing the request with failed reports.
	const lastMessage = pass.messages.at(-1)
	const isLastMessageCorrection =
		lastMessage?.role === "user" &&
		typeof lastMessage.content === "string" &&
		lastMessage.content.startsWith('{"verificationFailure":')
	if (isLastMessageCorrection) {
		pass.messages.pop()
	}
	// Distinguish consecutive corrections even when a provider alternates between two errors.
	const correction = JSON.stringify({
		...toCorrection(session.failedRules),
		repeated: otherFailedRules.length < earlierFailedRules.length,
		...(isLastMessageCorrection ? { correctionStep: pass.step } : {}),
	})
	pass.messages.push({ role: "user", content: correction })
}

// Start a session that makes no progress again in a fresh conversation, once. After that, or at the turn limit, leave its
// leads open and go on.
function endStuckSession({ group, decisions, options: { pass } }: LeadSessionInput, session: LeadSession): void {
	const isSessionStuck = (session.refusedAnswerCount ?? 0) >= REFUSED_ANSWER_LIMIT
	const isSessionAtTurnLimit = (session.turnCount ?? 0) >= LEAD_SESSION_TURN_LIMIT
	if (!pass.leadSession || (!isSessionStuck && !isSessionAtTurnLimit)) {
		return
	}
	// Keep the evidence and the failed rules for the one fresh conversation.
	pass.messages = []
	if (!isSessionAtTurnLimit && !session.isSecondConversation) {
		Object.assign(session, { isSecondConversation: true, refusedAnswerCount: 0 })
		return
	}
	// Keep each lead unresolved, so that its subject still counts it as open.
	for (const { id } of group) {
		const openDecision = decisions[id]
		if (openDecision) {
			decisions[id] = { ...openDecision, isLeadSessionEnded: true }
		}
	}
	pass.leadSession = undefined
	// Count the session by the model that answered and the last failed rule. A private deployment name stays out.
	const modelId = toInspectionModelId(inspectionCallContext.getStore()?.completed?.modelId) ?? "other"
	const lastFailedRule = session.failedRules?.at(-1)
	const modelAndRule = `${modelId}/${lastFailedRule ? toFailedRuleName(lastFailedRule) : "noAnswer"}`
	pass.usage.endedLeadSessions = {
		...pass.usage.endedLeadSessions,
		[modelAndRule]: (pass.usage.endedLeadSessions?.[modelAndRule] ?? 0) + 1,
	}
}
