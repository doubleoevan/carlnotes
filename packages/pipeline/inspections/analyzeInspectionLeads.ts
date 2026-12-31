import { inspectModelCost } from "@carlnotes/models/budget"
import { isUnexpectedDecisionModel, withFindingDecision } from "@carlnotes/models/inspectionDecisionModel"
import {
	completedInspectionCostDollars,
	recordInspectionTools,
	withInspectionStep,
} from "@carlnotes/models/inspectionModelCalls"
import { inspectModel, readInspectionModelPrices } from "@carlnotes/models/models"

import { evidenceDigest } from "./inspectionFileNotes"
import type { InspectionFinderOptions } from "./inspectionFinderOptions"
import { addInspectionFindingTurnUsage } from "./inspectionFindingTurn"
import type { AnalysisEvidence, LeadDecisions, LocatedLead } from "./inspectionLeads"
import { createLeadVerifier, type LineRange } from "./inspectionLeadVerdicts"
import { groupMatchingLeads, type Judgment, leadJudgmentMessage, permittedLeadFiles } from "./inspectionLeadWindow"
import type { FailedRule } from "./verificationRules"

export type ActiveAnalysis = {
	identity: string
	evidence: AnalysisEvidence
	corrections?: Record<number, FailedRule>
	requests: Record<number, LineRange[]>
	cursor: number
}
type GroupOptions = Judgment & { decisions: LeadDecisions; retryRule?: string }
/** Preserve incomplete groups at Stop, the deadline or the authorized limit. */
export async function shouldStopFindingPass(options: InspectionFinderOptions): Promise<boolean> {
	const { pass, signal } = options
	signal?.throwIfAborted()
	// Distinguish a monetary cutoff from interruption.
	if (pass.spentDollars >= pass.budgetDollars) {
		pass.ending = { status: "stoppedAtBudget", riskPlaces: [] }
	} else if (Date.now() >= (pass.passDeadlineAt ?? Infinity) || (await options.stopRequested?.())) {
		pass.ending = { status: "partial", riskPlaces: [] }
	}
	return !!pass.ending
}

/** Sends one request under the next step number, or under the number that files judged side by side share out. */
export function sendFileRequest(
	{ pass, sendFileRequest: sendBesideOtherFiles }: InspectionFinderOptions,
	request: (step: number) => Promise<void>,
): Promise<void> {
	return sendBesideOtherFiles ? sendBesideOtherFiles(request) : request(pass.step + 1)
}

function pendingRanges({ cursor, requests }: ActiveAnalysis) {
	return cursor < 0 ? undefined : (requests[cursor] ?? [])
}
// Return the rule that the first answer for the pending mechanism failed, if any.
function pendingFailedRules({ cursor, corrections }: ActiveAnalysis): FailedRule[] {
	const failedRule = corrections?.[cursor]
	return failedRule ? [failedRule] : []
}
function selectLeadGroups<T>(leadGroups: T[], pending: T | undefined) {
	return pending ? [pending] : leadGroups
}
// Judge the file once. Persist a cursor for the first unsettled mechanism in the same receipt transaction.
export async function analyzeLeads(input: GroupOptions): Promise<void> {
	const { options, group, files, decisions } = input
	const { pass, inspectionKind, signal, litellmApiKey } = options
	const firstLead = group[0]
	if (!firstLead || !files.has(firstLead.path)) {
		return
	}
	// Bind one replay identity to this ordered file request.
	const leadGroups = groupMatchingLeads(group, files)
	const identity = evidenceDigest(group.map((lead) => lead.id))
	// Skip a mechanism that has a verdict.
	const isLeadGroupUndecided = (relatedLeads: LocatedLead[]): boolean =>
		relatedLeads.some((lead) => !decisions[lead.id])
	// Keep each pending range with the checkpoint that paid for the first reply.
	function startAnalysis(
		cursor: number,
		{ requests, corrections }: Pick<ActiveAnalysis, "requests" | "corrections"> = { requests: {} },
	): ActiveAnalysis {
		pass.messages = []
		return { identity, cursor, evidence: { hashes: {}, queries: [], seen: [] }, requests, corrections }
	}
	if (pass.activeAnalysis?.identity !== identity) {
		pass.activeAnalysis = startAnalysis(-1)
	}
	// Resume the precise stage that remains unsettled.
	while (pass.activeAnalysis && !(await shouldStopFindingPass(options))) {
		const active: ActiveAnalysis = pass.activeAnalysis
		const isFirstJudgment = active.cursor === -1
		const followUp = leadGroups[active.cursor]
		if (!isFirstJudgment && !followUp) {
			throw Error("Missing analysis cursor")
		}
		// Send every undecided mechanism first, then just the outstanding one on its single follow-up.
		const groupsToJudge = selectLeadGroups(leadGroups.filter(isLeadGroupUndecided), followUp)
		const needsCorrection = pendingRanges(active)?.length === 0 && input.retryRule
		const system = needsCorrection ? [input.retryRule, input.system].join("\n\n") : input.system
		const judgment = {
			...input,
			system,
			group: groupsToJudge.flat(),
			failedRules: pendingFailedRules(active),
		}
		const visible = permittedLeadFiles(judgment)
		// Do not launch work on a missing anchor or outside the subject's scope.
		if (!visible.has(firstLead.path)) {
			return
		}
		if (!pass.messages.length) {
			await waitForEarlierReports(judgment, pendingRanges(active))
			pass.messages = [
				{
					role: "user",
					content: leadJudgmentMessage(judgment, groupsToJudge, visible, active.evidence, pendingRanges(active)),
				},
			]
		}
		// Price the active model inside its role context.
		const { requested, settle, corrections } = createLeadVerifier(judgment, groupsToJudge, visible, active.evidence)
		async function judgeLeads(step: number): Promise<void> {
			const prices = await readInspectionModelPrices(inspectionKind, "inspection")
			const { client, aiModelAlias, isUsingAnthropicOptions } = inspectModel(
				inspectionKind,
				litellmApiKey,
				"inspection",
			)
			const message = await client.beta.messages.create(
				{
					model: aiModelAlias,
					max_tokens: 8192,
					system: [
						{
							type: "text",
							text: system,
							...(isUsingAnthropicOptions ? { cache_control: { type: "ephemeral" as const } } : {}),
						},
					],
					messages: pass.messages,
				},
				{ signal },
			)
			// Settle a wrong-route, incomplete or empty response exactly once too.
			const cost = completedInspectionCostDollars(inspectModelCost(message.usage, prices))
			pass.usage = addInspectionFindingTurnUsage(pass.usage, message)
			pass.spentDollars += cost
			pass.usage.analysisMicros = (pass.usage.analysisMicros ?? 0) + Math.round(cost * 1e6)
			pass.step = step
			// Accept only a completed response on the authorized model.
			const unexpectedModel = isUnexpectedDecisionModel()
			if (!unexpectedModel && message.stop_reason === "end_turn") {
				settle(message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join(""))
			}
			saveNextPosition(unexpectedModel || message.stop_reason === "refusal")
			// Keep the cursor and its disposition atomic with the physical receipt.
			await recordInspectionTools([])
			await options.savePass(pass, cost)
		}
		function saveNextPosition(refused: boolean): void {
			// Only a refused or exhausted follow-up leaves an attempted gap.
			if (!isFirstJudgment || refused) {
				markGaps(judgment, active)
			}
			// Checkpoint only dependency hashes and concrete rejection sites on closed judgments.
			active.evidence.seen = []
			const nextGroupIndex = leadGroups.findIndex(isLeadGroupUndecided)
			// Bind each correction to the unit that received it in the first turn.
			const followUps = isFirstJudgment
				? { requests: toAnswersByGroupPosition(requested), corrections: toAnswersByGroupPosition(corrections) }
				: active
			pass.activeAnalysis = nextGroupIndex === -1 ? undefined : startAnalysis(nextGroupIndex, followUps)
			pass.messages = []
		}
		// Key each answer by its mechanism's place in the file, because a first request can leave mechanisms out.
		function toAnswersByGroupPosition<T>(answers: Record<number, T>): Record<number, T> {
			const groupPositions = groupsToJudge.map((relatedLeads) => leadGroups.indexOf(relatedLeads))
			return Object.fromEntries(Object.entries(answers).map(([id, answer]) => [groupPositions[Number(id)], answer]))
		}
		const subject = judgment.group[0]?.subject
		await sendFileRequest(options, (step) =>
			withFindingDecision(inspectionKind, "analysis", () =>
				withInspectionStep("analysis", () => judgeLeads(step), step, subject),
			),
		)
	}
}

// A correction lists every report at its lines. A first judgment only matches a repeated query with its loop's report.
async function waitForEarlierReports(
	{ options, group }: Judgment,
	requestedRanges: LineRange[] | undefined,
): Promise<void> {
	if (requestedRanges?.length === 0) {
		await options.waitForLinkedFiles?.()
	} else if (!requestedRanges && group.some((lead) => lead.findingType === "nPlusOneQuery")) {
		await options.waitForLinkedFiles?.("nPlusOneQuery")
	}
}

function markGaps({ group, decisions }: GroupOptions, active: ActiveAnalysis): void {
	for (const lead of group) {
		decisions[lead.id] ??= { outcome: "unresolved", evidence: active.evidence }
	}
}
