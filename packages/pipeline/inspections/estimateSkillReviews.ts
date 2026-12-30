import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { ModelTokenPrices } from "@carlnotes/contracts/inspectionModelCalls"
import { db } from "@carlnotes/db"
import { customerInspectionGrant } from "@carlnotes/db/inspectionExecution"
import { toInspectionModelAliases } from "@carlnotes/models/inspectionModelAliases"
import { readLiteLLMModelPrices } from "@carlnotes/models/litellmProxy"
import type { InspectionReadPlan } from "./inspectionReadHistory"
import { priorSkillAnswers } from "./inspectionSkillHistory"
import { inspectionSkillInputs } from "./inspectionSkillInputs"
import { groupSkillPairs, planSkillPairs, type ReviewGroup } from "./inspectionSkillPlan"
import { entryRows, skillReviewPrompts } from "./inspectionSkillPrompts"
import { reusableReviews, skillReviewScope } from "./reviewInspectionSkills"

// Use the archived Opus analysis exchanges for uncached bytes per token and output per request.
const analysisBytesPerToken = 2.8064
const analysisOutputTokens = 1473

export function reviewEstimateCents(groups: ReviewGroup[], prices: ModelTokenPrices) {
	let inputTokens = 0
	let outputTokens = 0
	for (const group of groups) {
		const entryJson = JSON.stringify(entryRows(group.files[0]?.pairs ?? []))
		const sourceLineCount = group.files.reduce((count, file) => count + file.text.split("\n").length, 0)
		// Count the schema, instructions and tool definitions separately from the source and entries.
		inputTokens += (group.bytes + sourceLineCount * 4 + Buffer.byteLength(entryJson)) / analysisBytesPerToken + 1800
		outputTokens += analysisOutputTokens
	}
	return Math.ceil(100 * (inputTokens * prices.inputCostPerToken + outputTokens * prices.outputCostPerToken))
}

export async function estimateSkillReviews(
	kind: InspectionKind,
	identity: string,
	files: Map<string, string>,
	plan: Pick<InspectionReadPlan, "canUseFileNotes" | "prior" | "inspectionPayer"> & {
		ownerId: string
		topicId?: string
	},
	signal?: AbortSignal,
) {
	const inputs = await inspectionSkillInputs({ kind, files, signal })
	if (!inputs.bindings.length) {
		return
	}
	const prompts = await skillReviewPrompts(
		kind,
		files.keys().some((path) => /\.(vue|svelte)$/.test(path)),
		files.keys().some((path) => path.endsWith(".swift")),
	)
	const scope = skillReviewScope(kind, identity, prompts.policy)
	const pairs = planSkillPairs({ inputs, files, kind, scope, preview: true })
	if (!pairs.some((pair) => !pair.unused)) {
		return
	}
	// Reuse only answers for the current selection, role, pin and policy.
	const modelAlias = toInspectionModelAliases(
		kind,
		kind === "security" || plan.canUseFileNotes ? "anthropicStandard" : "anthropicPremium",
	).inspection
	const prices =
		plan.inspectionPayer === "customer"
			? (await customerInspectionGrant(plan.ownerId, db, kind))?.rates
			: await readLiteLLMModelPrices(modelAlias)
	if (!prices) {
		throw Error("Inspection model unavailable")
	}
	// Use the verified deployment's prices for both choices.
	const fullCents = reviewEstimateCents(groupSkillPairs(pairs, files), prices)
	// Exclude completed reviews from the incremental estimate.
	const priorAnswers = await priorSkillAnswers(plan.topicId, plan.prior?.skillAnswers)
	const canReuseAnswer = reusableReviews(files)
	const pendingPairs = pairs.filter((pair) => {
		const priorAnswer = priorAnswers?.[pair.key]
		return !priorAnswer || !canReuseAnswer(priorAnswer)
	})
	return { full: fullCents, incremental: reviewEstimateCents(groupSkillPairs(pendingPairs, files), prices) }
}
