import type { PublishedSkill, SkillEvidence } from "@carlnotes/contracts/packageSkills"
import { db } from "@carlnotes/db"
import { isUserPastDailySpendCutoff } from "@carlnotes/db/dailySpendCutoffs"
import { skillCoverageLines, skillEntryRevisions, skillExtractionCalls } from "@carlnotes/db/schema/packageSkills"
import { loadOrProvisionUserLiteLLMKey } from "@carlnotes/models/litellm"
import { reserveUserSpend } from "@carlnotes/models/spendReservations"
import { runWithRetries } from "@carlnotes/server/retry"
import { eq, inArray } from "drizzle-orm"
import { prepareSkillProposals } from "./proposeSkillEntries"
import { type SkillReadFocus, splitIncompleteGuide, uncoveredSkillSections } from "./skillGuideReads"
import { reserveSkillCall, type SkillCoverageLine, type SkillExtraction, settleSkillCall } from "./skillWriterReceipts"

export async function isSkillExtractionPaused(job: SkillExtraction, ownerId: string): Promise<boolean> {
	return Boolean(job.scanId && (await isUserPastDailySpendCutoff(ownerId, "scheduledScans")))
}

type Receipt = { id: string; cost: number | null; incomplete: boolean }

// Skip both completed responses and ambiguous charges. Retry only a settled, incomplete answer.
export function nextSkillAttempt(base: string, receipts: Receipt[]) {
	const byId = new Map(receipts.map((receipt) => [receipt.id, receipt]))
	for (let retry = 0; ; retry++) {
		const id = retry ? `${base}:retry:${retry}` : base
		// Stop at the first unused receipt in the retry sequence.
		const receipt = byId.get(id)
		if (!receipt) {
			return { id, retry }
		}
		// Do not retry a missing price or a complete response.
		if (receipt.cost === null || !receipt.incomplete) {
			return
		}
	}
}

/** Distinguish an unsettled attempt from one that already produced an answer. */
export function hasPendingSkillCharge(base: string, receipts: Receipt[]) {
	return receipts.some(
		({ id, cost }) =>
			cost === null && (id === base || id.startsWith(base + ":retry:") || id.startsWith(base + ":part:")),
	)
}

// Aim new reads away from work already queued. Only the verifier may mark a line proved.
export async function nextGuideFocus(
	source: SkillEvidence,
	base: string,
	pass: 2 | 3,
	receipts: Receipt[],
	published: PublishedSkill["entries"] = [],
) {
	const ids = receipts.filter((r) => r.id.startsWith(base) && !r.incomplete && r.cost !== null).map((r) => r.id)
	if (!ids.length) {
		// Recover an abandoned section on a separately priced, focused read. Keep the original hold.
		return hasPendingSkillCharge(base, receipts) ? uncoveredSkillSections(source, [], pass, [], published) : undefined
	}
	// Match previous lines to their immutable receipt.
	const rows = await db
		.select({ line: skillCoverageLines.line, state: skillCoverageLines.state, entry: skillEntryRevisions.entry })
		.from(skillCoverageLines)
		.leftJoin(skillEntryRevisions, eq(skillEntryRevisions.digest, skillCoverageLines.digest))
		.where(inArray(skillCoverageLines.sourceId, ids))
	// Never tell the writer that a disproved claim is an opportunity for coverage.
	const proposed = rows.flatMap((r) => ((r.state === "proved" || r.state === "checking") && r.entry ? [r.entry] : []))
	const missing = rows
		.filter((r) => !["proved", "checking", "disproved", "superseded"].includes(r.state))
		.map((r) => r.line)
	return uncoveredSkillSections(source, proposed, pass, missing, published)
}

export function readSkillReceipts(id: string) {
	return db
		.select({
			id: skillExtractionCalls.id,
			cost: skillExtractionCalls.cost,
			incomplete: skillExtractionCalls.incomplete,
		})
		.from(skillExtractionCalls)
		.where(eq(skillExtractionCalls.extractionId, id))
}

function recordPendingSkillCharge(job: SkillExtraction, base: string) {
	const reason = "Unsettled guide request " + base.slice(-32)
	if (!job.gaps.includes(reason)) {
		job.gaps.push(reason)
	}
}

/** Resume a guide or repair without redispatching an uncertain request. */
export async function requestSkillEntries(
	job: SkillExtraction,
	ownerId: string,
	signal: AbortSignal,
	source: SkillEvidence,
	base: string,
	line?: SkillCoverageLine,
	focus?: SkillReadFocus,
): Promise<boolean> {
	const receipts = await readSkillReceipts(job.id)
	const first = nextSkillAttempt(base, receipts)
	if (!first) {
		// Never count a held attempt as a completed read or release its reservation.
		if (!line && hasPendingSkillCharge(base, receipts)) {
			recordPendingSkillCharge(job, base)
		}
		return !line
	}
	// Each retry needs its own settled receipt in the same job and a fresh hold.
	for (let retry = first.retry; ; retry++) {
		const sections = line ? undefined : splitIncompleteGuide(source, retry, focus)
		if (sections) {
			return requestGuideParts(job, ownerId, signal, base, sections)
		}
		// Keep a complete retry distinct from a wording repair.
		const id = retry ? `${base}:retry:${retry}` : base
		const result = await requestSkillAttempt(job, ownerId, signal, source, id, retry, line, focus)
		if (result !== "incomplete") {
			return result
		}
	}
}

// Yield to the next sweep before reserving another call. Let the current request settle.
export class SkillReadDeadlineReached extends Error {}

// Keep one durable request per stage, including ambiguous timeouts.
async function requestSkillAttempt(
	job: SkillExtraction,
	ownerId: string,
	signal: AbortSignal,
	source: SkillEvidence,
	id: string,
	retry: number,
	line?: SkillCoverageLine,
	focus?: SkillReadFocus,
) {
	signal.throwIfAborted()
	if (await isSkillExtractionPaused(job, ownerId)) {
		return false
	}
	const repair = line
		? {
				line: line.line,
				proposal: line.proposal,
				reason: line.reason ?? "Missing entry",
				observations: line.observations ?? undefined,
			}
		: undefined
	const request = await prepareSkillProposals(source, repair, focus, retry)
	if (!request) {
		return !line
	}
	// Count repairs against the original owner and the original batch.
	const reservation = job.scanId
		? await reserveUserSpend({ userId: ownerId, kind: "skillEntries", maxDollars: request.hold })
		: undefined
	if (reservation === "rejected") {
		return false
	}
	// Resolve the owner key before reserving the durable request.
	try {
		const key = reservation ? await loadOrProvisionUserLiteLLMKey(ownerId) : undefined
		signal.throwIfAborted()
		if (job.startRequestsBeforeMs !== undefined && Date.now() >= job.startRequestsBeforeMs) {
			throw new SkillReadDeadlineReached()
		}
		// Keep the idempotent hold immediately before the paid request.
		if (!(await reserveSkillCall(job, id, source, request.hold, line))) {
			return false
		}
		// Retry only the receipt transaction after crossing the model boundary.
		const result = await request.send(signal, key)
		if (result.empty) {
			job.gaps.push("Empty Skill response")
		}
		await runWithRetries({
			attempts: 3,
			delayMs: 250,
			runAttempt: () => settleSkillCall(job, id, source, result, line),
		})
		// Advance the section count only after its first receipt.
		job.spent += result.cost
		if (result.incomplete) {
			return "incomplete" as const
		}
		// Advance only once per complete read.
		if (!line) {
			job.cursor++
		}
		return true
	} finally {
		// Release unused account credit on every exit.
		await reservation?.release()
	}
}

// Complete both sections under the same allowance, including on restart.
async function requestGuideParts(
	job: SkillExtraction,
	ownerId: string,
	signal: AbortSignal,
	base: string,
	sections: NonNullable<ReturnType<typeof splitIncompleteGuide>>,
) {
	for (const [index, part] of sections.entries()) {
		const id = `${base}:part:${index}`
		// Resume the first part still missing a receipt.
		if (!(await requestSkillEntries(job, ownerId, signal, part.source, id, undefined, part.focus))) {
			return false
		}
	}
	return true
}
