import { inspectModelCost } from "@carlnotes/models/budget"
import { inspectionCallContext } from "@carlnotes/models/inspectionCallContext"
import { canDecideFinding, withFindingDecision } from "@carlnotes/models/inspectionDecisionModel"
import {
	completedInspectionCostDollars,
	recordInspectionTools,
	withInspectionStep,
} from "@carlnotes/models/inspectionModelCalls"
import type { Anthropic } from "@carlnotes/models/models"
import { readInspectionModelPrices } from "@carlnotes/models/models"
import { toToolResultFence } from "@carlnotes/models/prompts/write"
import { sendFileRequest, shouldStopFindingPass } from "./analyzeInspectionLeads"
import { createEvidenceTools } from "./inspectionEvidenceTools"
import { evidenceDigest } from "./inspectionFileNotes"
import { addInspectionFindingTurnUsage, sendInspectionFindingPassTurn } from "./inspectionFindingTurn"
import type { AnalysisEvidence, LeadDecisions } from "./inspectionLeads"
import { createLeadVerifier } from "./inspectionLeadVerdicts"
import { groupMatchingLeads, type Judgment, leadJudgmentMessage, permittedLeadFiles } from "./inspectionLeadWindow"
import { limitInspectionMap } from "./inspectionRepositoryMap"
import { addInspectionMapTool } from "./inspectionSubjectSessions"
import { createSnapshotReadTools, type InspectionTool, runToolUses } from "./snapshotReadTools"

type Session = Judgment & { decisions: LeadDecisions; sessionRule: string }

// Reuse the finder's read, search, directory and map tools within one subject's permitted evidence.
function sessionTools(input: Session, visible: Map<string, string>, evidence: AnalysisEvidence): InspectionTool[] {
	const { options, files } = input
	const map = limitInspectionMap(options.sourceRead.map, visible)
	const tools = createSnapshotReadTools(visible)
	const readers = createEvidenceTools(
		visible,
		map,
		() => options.pass.step,
		undefined,
		(_, range) => {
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
	)
	tools.splice(1, 2, ...readers)
	addInspectionMapTool(tools, map)
	return tools
}

/** Finish every unresolved mechanism with the same scoped tools and receipt stream as the finder. */
export async function resolveOpenLeads(input: Session): Promise<void> {
	const { group, files, decisions } = input
	const unresolvedLeads = group.filter((lead) => decisions[lead.id]?.outcome === "unresolved")
	// Keep each unresolved mechanism on its own conversation.
	for (const relatedLeads of groupMatchingLeads(unresolvedLeads, files)) {
		if (await shouldStopFindingPass(input.options)) {
			return
		}
		await resolveMechanism({ ...input, group: relatedLeads, system: [input.system, input.sessionRule].join("\n\n") })
	}
}

async function resolveMechanism(input: Session): Promise<void> {
	const { options, group, system, sessionRule } = input
	const { pass, inspectionKind, signal, litellmApiKey } = options
	const visible = permittedLeadFiles(input)
	const firstLead = group[0]
	if (!firstLead || !visible.has(firstLead.path)) {
		throw Error("Missing lead session scope")
	}
	// Bind a continuation to the exact mechanism.
	const identity = evidenceDigest(group.map((lead) => lead.id))
	// Restore a complete conversation or rebuild the citation index from its first window.
	if (pass.leadSession?.identity !== identity || !pass.messages.length) {
		// Wait for the earlier files whose reports the first message lists.
		await options.waitForLinkedFiles?.()
		const evidence: AnalysisEvidence = { hashes: {}, queries: [], seen: [] }
		pass.leadSession = { identity, evidence }
		pass.messages = [{ role: "user", content: leadJudgmentMessage(input, [group], visible, evidence, []) }]
	}
	const { evidence } = pass.leadSession
	// Rebuild the scoped tools without granting new citations.
	const tools = sessionTools(input, visible, evidence)
	const prompts = { system: [{ type: "text" as const, text: system }], taskLine: sessionRule, compaction: sessionRule }
	// Bound every extra request by the same live Stop, deadline, model and money checks.
	while (pass.leadSession && !(await shouldStopFindingPass(options))) {
		await sendFileRequest(options, (step) =>
			withFindingDecision(inspectionKind, "analysis", () =>
				withInspectionStep(
					"finder",
					async () => {
						const prices = await readInspectionModelPrices(inspectionKind, "fullRead")
						// Ask the same analyzer to use the finder tools.
						const message = await sendInspectionFindingPassTurn({
							role: "fullRead",
							inspectionKind,
							litellmApiKey,
							prompts,
							tools,
							pass,
							isLastStep: false,
							requireRead: pass.leadSession?.corrected,
							signal,
							isCombinedSubjectRead: false,
						})
						// Refuse an empty transport result.
						if (!message) {
							throw Error("No lead session response")
						}
						// Include all tool and correction turns in the price.
						const cost = completedInspectionCostDollars(inspectModelCost(message.usage, prices))
						pass.step = step
						pass.usage = addInspectionFindingTurnUsage(pass.usage, message)
						pass.spentDollars += cost
						pass.usage.analysisMicros = (pass.usage.analysisMicros ?? 0) + Math.round(cost * 1e6)
						// Verify the reply and save its charge before advancing.
						const measurements: { name: string; resultBytes: number }[] = []
						processSessionTurn(input, visible, evidence, message, tools, measurements)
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

function verifySessionReply(
	input: Session,
	visible: Map<string, string>,
	evidence: AnalysisEvidence,
	text: string,
): void {
	const {
		group,
		options: { pass },
	} = input
	const settled: LeadDecisions = {}
	const verdict = createLeadVerifier({ ...input, decisions: settled }, [group], visible, evidence)
	verdict.settle(text)
	// Keep the original open decision until every location on this mechanism passes verification.
	if (group.every((item) => settled[item.id])) {
		Object.assign(input.decisions, settled)
		evidence.seen = []
		pass.messages = []
		pass.leadSession = undefined
		return
	}
	// Never echo the rejected text, verifier prose, private identifiers or an invented citation.
	const failure = verdict.corrections[0] ?? (verdict.requested[0] ? "useReadTool" : "invalidDecision")
	const session = pass.leadSession
	if (!session) {
		throw Error("Missing lead session")
	}
	// Require a tool turn when a correction produces the same invalid answer without new evidence.
	const citations = new Set(evidence.seen.map((site) => JSON.stringify(site)))
	const progress = evidenceDigest([failure, [...citations], evidence.searchScope])
	session.corrected = session.corrected || session.lastFailure === progress
	session.lastFailure = progress
	// Resume from the tool history, replacing the correction instead of growing the request with failed reports.
	const lastMessage = pass.messages.at(-1)
	const retrying =
		lastMessage?.role === "user" &&
		typeof lastMessage.content === "string" &&
		lastMessage.content.startsWith('{"verificationFailure":')
	if (retrying) {
		pass.messages.pop()
	}
	// Distinguish consecutive corrections even when a provider alternates between two errors.
	const correction = JSON.stringify({
		verificationFailure: failure,
		repeated: session.corrected,
		...(retrying ? { correctionStep: pass.step } : {}),
	})
	pass.messages.push({ role: "user", content: correction })
}

function processSessionTurn(
	input: Session,
	visible: Map<string, string>,
	evidence: AnalysisEvidence,
	message: Anthropic.Beta.BetaMessage,
	tools: InspectionTool[],
	measurements: { name: string; resultBytes: number }[],
): void {
	const { pass } = input.options
	const fence = toToolResultFence(input.sessionRule, pass.nonce)
	const toolCalls = message.content.filter((block) => block.type === "tool_use")
	// Read tools never settle a decision in the same message that requested their evidence.
	const receipt = inspectionCallContext.getStore()?.completed
	const unexpectedModel = !!receipt && !canDecideFinding(input.options.inspectionKind, receipt.modelId)
	if (!unexpectedModel && message.stop_reason === "tool_use" && toolCalls.length) {
		if (pass.leadSession) {
			pass.leadSession.corrected = false
		}
		// Preserve the search scope for a later decision.
		if (toolCalls.some((toolCall) => toolCall.name !== "readFile")) {
			evidence.searchScope = evidenceDigest([...input.files].map(([path, file]) => [path, file.hash]))
		}
		pass.messages.push(
			{ role: "assistant", content: message.content },
			runToolUses(toolCalls, tools, fence, measurements),
		)
	} else {
		// Never trust a refusal, partial generation or a citation outside this session.
		const text =
			!unexpectedModel && !pass.leadSession?.corrected && message.stop_reason === "end_turn"
				? message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("")
				: ""
		verifySessionReply(input, visible, evidence, text)
	}
}
