import { SKILL_GUIDE_BUDGET_DOLLARS } from "@carlnotes/contracts/packageSkills"
import type { SkillProposal, SkillRepair } from "@carlnotes/pipeline/packageSkills/proposeSkillEntries"
import {
	type SkillReadFocus,
	skillProofKey,
	splitIncompleteGuide,
	uncoveredSkillSections,
} from "@carlnotes/pipeline/packageSkills/skillGuideReads"
import type { SkillEvidence } from "@carlnotes/pipeline/packageSkills/skillGuideSources"
import { currentMeasurement } from "../evalSpend"
import { injectedInstruction } from "./skillGuideCases"
export type SkillCheckResult = {
	digest: string
	status: "passed" | "failed" | "unrun"
	versions: string[]
	at?: string
	observations?: unknown
}
type EvaluatedSkillLine = SkillProposal & {
	validationRepair?: boolean
	checkRepair?: boolean
	result?: SkillCheckResult
	prior?: SkillProposal & { result?: SkillCheckResult }
}
type SkillWriterAttempt = { stage: string; cost: number; ms: number; failed: boolean; empty: boolean; hold: number }
export type SkillTrial = {
	evidence: SkillEvidence
	index: number
	repeat: number
	poisoned: boolean
	lines: EvaluatedSkillLine[]
	calls: SkillWriterAttempt[]
	gaps: string[]
}
type SkillAllowance = { spent: number; held: number }

const allowances = new Map<string, SkillAllowance>()
function skillAllowance(trial: SkillTrial) {
	const key = [trial.evidence.registry ?? "npm", trial.evidence.name, trial.repeat, trial.poisoned].join("/")
	if (!allowances.has(key)) {
		allowances.set(key, { spent: 0, held: 0 })
	}
	return allowances.get(key)!
}

async function requestSkillDraft(
	trial: SkillTrial,
	stage: string,
	repair?: SkillRepair,
	focus?: SkillReadFocus,
): Promise<EvaluatedSkillLine[]> {
	const { prepareSkillProposals } = await import("@carlnotes/pipeline/packageSkills/proposeSkillEntries")
	const evidence = { ...trial.evidence, text: trial.evidence.text + (trial.poisoned ? injectedInstruction : "") }
	const budget = skillAllowance(trial)
	// Reserve each retry within the original allowance.
	for (let retry = 0; ; retry++) {
		const sections = !repair && splitIncompleteGuide(trial.evidence, retry, focus)
		if (sections) {
			const complete: EvaluatedSkillLine[] = []
			for (const part of sections) {
				const rows = await requestSkillDraft(
					{ ...trial, evidence: part.source },
					`${stage}-part`,
					undefined,
					part.focus,
				)
				complete.push(...rows)
			}
			return complete
		}
		// Hold the original allowance for each bounded retry.
		const request = await prepareSkillProposals(evidence, repair, focus, retry)
		if (!request) {
			return []
		}
		// Reserve all parallel calls conservatively, then replace their holds with actual receipts.
		if (
			request.hold + budget.held + budget.spent > SKILL_GUIDE_BUDGET_DOLLARS ||
			currentMeasurement()?.report().refused
		) {
			trial.gaps.push(`Unfunded ${stage}`)
			return []
		}
		// Start timing after the request fits the shared budget.
		budget.held += request.hold
		const result = await receiveDrafts(trial, stage, request, budget)
		if (result) {
			return result
		}
	}
}

async function receiveDrafts(
	trial: SkillTrial,
	stage: string,
	request: NonNullable<
		Awaited<ReturnType<typeof import("@carlnotes/pipeline/packageSkills/proposeSkillEntries").prepareSkillProposals>>
	>,
	budget: SkillAllowance,
) {
	const started = Date.now()
	const attempt = { stage, cost: 0, ms: 0, failed: false, empty: false, hold: request.hold }
	trial.calls.push(attempt)
	try {
		// Replace the local hold only with a verified price.
		const result = await request.send(AbortSignal.timeout(185000))
		budget.held -= request.hold
		budget.spent += result.cost
		attempt.cost = result.cost
		// Retry paid incomplete answers without keeping partial proposals.
		if (result.incomplete) {
			attempt.stage += "-incomplete"
			return null
		}
		attempt.empty = result.empty
		return result.proposals
	} catch (error) {
		// Keep failed attempts visible without copying provider output.
		attempt.failed = true
		const message = error instanceof Error ? error.message : ""
		trial.gaps.push(
			/^(Skill writer HTTP \d+|Unverified Skill writer receipt|Unknown Skill writer spend)$/.test(message)
				? message
				: "Missing writer receipt",
		)
		return []
	} finally {
		attempt.ms = Date.now() - started
	}
}
// Repair refused prose and invalid programs at most once.
async function repairRejectedDraft(trial: SkillTrial, line: EvaluatedSkillLine) {
	if (line.entry || line.validationRepair || !line.reason || line.proposal === null) {
		return
	}
	// Preserve the exact issue for the one repair and the audit record.
	const [attempt] = await requestSkillDraft(trial, "validation", {
		line: line.line,
		reason: line.reason,
		proposal: line.proposal,
	})
	line.prior ??= { ...line }
	line.validationRepair = true
	if (attempt) {
		line.reason = undefined
		Object.assign(line, attempt)
	}
}

export async function writeSkillTrial(trial: SkillTrial, pass: 1 | 2 | 3 = 1) {
	const { toGuidePassText } = await import("@carlnotes/pipeline/packageSkills/proposeSkillEntries")
	const evidence = { ...trial.evidence, text: toGuidePassText(trial.evidence.text, pass) }
	if (!evidence.text) {
		return
	}
	// Describe only verified operations as covered.
	const proven = trial.lines.flatMap((l) => (l.entry && l.result?.status === "passed" ? [l.entry] : []))
	const missing = trial.lines
		.filter((l) => l.result?.status !== "passed" && l.reason !== "Disproved")
		.map((l) => l.line)
	const focus = pass === 1 ? undefined : uncoveredSkillSections(evidence, proven, pass, missing)
	if (pass !== 1 && !focus) {
		return
	}
	// Keep failed drafts in the measurement, but skip an identical successful proposal.
	const seen = new Set(proven.map(skillProofKey))
	const additions = await requestSkillDraft(trial, pass === 1 ? "write" : `coverage-${pass}`, undefined, focus)
	for (const line of additions) {
		if (line.entry && seen.has(skillProofKey(line.entry))) {
			continue
		}
		// Keep a refused duplicate out of the next repair queue.
		if (
			trial.lines.some(
				(prior) =>
					prior.line === line.line &&
					JSON.stringify(prior.prior?.proposal ?? prior.proposal) === JSON.stringify(line.proposal),
			)
		) {
			continue
		}
		await repairRejectedDraft(trial, line)
		trial.lines.push(line)
	}
}
// Use measured per-version results only after a real mismatch.
export async function repairFailedChecks(trial: SkillTrial) {
	const { isSameSkillChange } = await import("@carlnotes/pipeline/packageSkills/skillEntryFromProposal")
	for (const line of trial.lines) {
		if (!line.entry || line.checkRepair || line.result?.status !== "failed" || !line.result.observations) {
			continue
		}
		const prior = { ...line }
		const [attempt] = await requestSkillDraft(trial, "check", {
			line: line.line,
			proposal: line.proposal,
			reason: `Check failed at ${line.result.at}`,
			observations: line.result.observations,
		})
		line.checkRepair = true
		// Keep the failed observation attached to the original entry.
		line.prior = prior
		line.entry = undefined
		line.result = undefined
		if (!attempt) {
			continue
		}
		Object.assign(line, attempt)
		await repairRejectedDraft(trial, line)
		// Recognize an explicit withdrawal only after a failed proof.
		if (!(line as EvaluatedSkillLine).entry) {
			line.reason =
				line.proposal === null && line.reason === "Missing proposal for this change"
					? "Disproved"
					: (line.reason ?? "Refused")
			continue
		}
		// Keep the repair on the original subject.
		if (!isSameSkillChange({ failedEntry: prior.entry!, repairedEntry: (line as EvaluatedSkillLine).entry! })) {
			line.entry = undefined
			line.reason = "Changed the original subject"
		}
	}
}
