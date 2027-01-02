import type { InspectionSkill } from "@carlnotes/contracts/inspectionSkills"
import { skillPackageKey } from "@carlnotes/contracts/packageSkills"
import { loadInspectionEntries } from "@carlnotes/db/packageSkills"
import { inspectModelCost } from "@carlnotes/models/budget"
import { isUnexpectedDecisionModel, withFindingDecision } from "@carlnotes/models/inspectionDecisionModel"
import {
	completedInspectionCostDollars,
	recordInspectionTools,
	withInspectionStep,
} from "@carlnotes/models/inspectionModelCalls"
import { type Anthropic, inspectModel, readInspectionModelPrices } from "@carlnotes/models/models"
import { toToolResultFence } from "@carlnotes/models/prompts/write"
import { shouldStopFindingPass } from "./analyzeInspectionLeads"
import { evidenceDigest, type InspectionFileNote } from "./inspectionFileNotes"
import { addInspectionFindingTurnUsage } from "./inspectionFindingTurn"
import { sendAgainAfterLostResponse } from "./inspectionPassEnding"
import { applySkillAnswers, type SkillAnswers, settleSkillAnswers } from "./inspectionSkillAnswers"
import { groupSkillPairs, type ReviewGroup, type SkillPair } from "./inspectionSkillPlan"
import { skillReviewMessage } from "./inspectionSkillPrompts"
import type { InspectionSkillReview, SkillReviewSession } from "./reviewInspectionSkills"
import { createSnapshotReadTools, runToolUses } from "./snapshotReadTools"

function skillUse({ reference }: SkillPair): InspectionSkill {
	const { packageName, installedPackageVersion, registry, skillName, skillTopicId, commit } = reference
	return { packageName, installedPackageVersion, registry, skillName, skillTopicId, commit }
}
// Record one use per version and public commit.
export function rememberUse(review: InspectionSkillReview, pair: SkillPair) {
	const use = skillUse(pair)
	review.used.entries ??= []
	const entries = review.used.entries
	// Keep the original source for both positive and negative outcomes.
	if (
		!entries.some(
			(item) =>
				item.revision === pair.reference.revision &&
				item.installedPackageVersion === pair.reference.installedPackageVersion &&
				item.commit === pair.reference.commit,
		)
	) {
		entries.push(pair.reference)
	}
	// Keep a single public link for every version and publication.
	if (
		!review.used.skills.some(
			(item) =>
				item.skillTopicId === use.skillTopicId &&
				item.commit === use.commit &&
				item.installedPackageVersion === use.installedPackageVersion,
		)
	) {
		review.used.skills.push(use)
	}
}

// Run one bounded conversation with the existing masked tools and charge each physical turn.
async function judgeGroup(options: SkillReviewSession, group: ReviewGroup) {
	const { inspectionKind, pass, modelFiles, prompts, signal, litellmApiKey, review } = options
	const { system, content } = skillReviewMessage(group, prompts, pass.findings, pass.nonce)
	const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content }]
	const reads: NonNullable<SkillAnswers[string]["reads"]> = []
	const tools = createSnapshotReadTools(modelFiles).map((tool) => ({
		...tool,
		run(input: unknown) {
			const result = tool.run(input)
			reads.push({ name: tool.definition.name, input, digest: evidenceDigest(result) })
			return result
		},
	}))
	for (let turn = 0; turn < 4; turn++) {
		if (await shouldStopFindingPass(options)) {
			return
		}
		// Revalidate each pinned revision before dispatch, including tool follow-ups.
		if (options.pinned) {
			const names = [...new Set(group.pairs.map((pair) => skillPackageKey(pair.publication.entry)))]
			const live = new Map<string, string>()
			for await (const row of loadInspectionEntries(names, inspectionKind)) {
				live.set(row.revision, row.topicId)
			}
			// Stop before paying for a review against withdrawn advice.
			if (group.pairs.some(({ reference }) => live.get(reference.revision) !== reference.skillTopicId)) {
				return
			}
		}
		// Charge the next physical turn against this pass.
		const step = pass.step + 1
		const more = await withFindingDecision(inspectionKind, "analysis", () =>
			withInspectionStep(
				"analysis",
				async () => {
					const prices = await readInspectionModelPrices(inspectionKind, "inspection")
					const { client, aiModelAlias, isUsingAnthropicOptions } = inspectModel(
						inspectionKind,
						litellmApiKey,
						"inspection",
					)
					const sendRequest = async (): Promise<Anthropic.Beta.BetaMessage> =>
						client.beta.messages.create(
							{
								model: aiModelAlias,
								max_tokens: 16384,
								system: [
									{
										type: "text",
										text: [system, options.placeholderExplanation].filter(Boolean).join("\n\n"),
										...(isUsingAnthropicOptions ? { cache_control: { type: "ephemeral" as const } } : {}),
									},
								],
								tools: tools.map((tool) => tool.definition),
								...(turn === 3 ? { tool_choice: { type: "none" as const } } : {}),
								messages,
							},
							{ signal },
						)
					const message = await sendAgainAfterLostResponse(sendRequest, signal)
					// Preserve every receipt even on a refusal or malformed answer.
					const cost = completedInspectionCostDollars(inspectModelCost(message.usage, prices))
					pass.usage = addInspectionFindingTurnUsage(pass.usage, message)
					pass.usage.skillMicros = (pass.usage.skillMicros ?? 0) + Math.round(cost * 1e6)
					pass.spentDollars += cost
					pass.step = step
					// Save attribution and answers with the physical receipt.
					for (const pair of group.pairs) {
						rememberUse(review, pair)
					}
					const continueReview = await recordGroupReply({ options, group, reads, tools, messages, message })
					await options.savePass(pass, cost)
					return continueReview
				},
				step,
			),
		)
		if (!more) {
			return
		}
	}
}

function acceptAnswers(
	options: SkillReviewSession,
	group: ReviewGroup,
	answers: SkillAnswers,
	reads: NonNullable<SkillAnswers[string]["reads"]>,
): void {
	const { pass, review } = options
	if (reads.length) {
		for (const answer of Object.values(answers)) {
			answer.reads = reads
		}
	}
	// Apply the verified additions to the saved ordinary results.
	Object.assign(review.answers, answers)
	applySkillAnswers(
		group.pairs.flatMap((pair) => [pair, ...(pair.shared ?? [])]),
		answers,
		pass.findings,
	)
}

export async function reviewGroup(
	options: SkillReviewSession,
	group: ReviewGroup,
	notes: Map<string, InspectionFileNote>,
): Promise<void> {
	const { review, modelFiles } = options
	await judgeGroup(options, group)
	// Retry unresolved pairs once while preserving verified answers.
	const unsettled = group.pairs
		.flatMap((pair) => [pair, ...(pair.shared ?? [])])
		.filter((pair) => !review.answers[pair.key])
	// Isolate malformed replies to one file so a second response cannot mix their indexes.
	const retries = Map.groupBy(unsettled, (pair) => pair.path)
	for (const missing of [...retries.values()].flatMap((rows) => groupSkillPairs(rows, modelFiles, notes))) {
		if (await shouldStopFindingPass(options)) {
			break
		}
		// Retry with the same budget and model.
		if (options.review.used.skills.length) {
			await judgeGroup(options, missing)
		}
	}
}

type ReviewTurn = {
	options: SkillReviewSession
	group: ReviewGroup
	reads: NonNullable<SkillAnswers[string]["reads"]>
	tools: ReturnType<typeof createSnapshotReadTools>
	messages: Anthropic.Beta.BetaMessageParam[]
	message: Anthropic.Beta.BetaMessage
}
async function recordGroupReply({ options, group, reads, tools, messages, message }: ReviewTurn): Promise<boolean> {
	const { prompts } = options
	const measurements: { name: string; resultBytes: number }[] = []
	const accepted = !isUnexpectedDecisionModel()
	// Settle only a complete answer on the authorized route.
	if (accepted && message.stop_reason === "end_turn") {
		const text = message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("")
		const answers = settleSkillAnswers(text, group, options)
		acceptAnswers(options, group, answers, reads)
	}
	// Fence the tool's source under a fresh nonce and keep the follow-up on the same role.
	const requested = message.content.filter((block) => block.type === "tool_use")
	if (accepted && requested.length) {
		const fence = toToolResultFence(prompts.task.trim().split("\n").at(-1) ?? "")
		messages.push({ role: "assistant", content: message.content }, runToolUses(requested, tools, fence, measurements))
	}
	await recordInspectionTools(measurements)

	return accepted && requested.length > 0
}
