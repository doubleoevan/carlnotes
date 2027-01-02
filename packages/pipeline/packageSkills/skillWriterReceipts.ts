import { type SkillEntry, skillPackageKey, toPackagePart } from "@carlnotes/contracts/packageSkills"
import { type DbTransaction, db } from "@carlnotes/db"
import {
	packageSkills,
	skillCoverageLines,
	skillEntries,
	skillEntryRevisions,
	skillExtractionCalls,
	skillExtractions,
	skillPublications,
} from "@carlnotes/db/schema/packageSkills"
import { scans } from "@carlnotes/db/schema/scans"
import { spends } from "@carlnotes/db/schema/spends"
import { topics } from "@carlnotes/db/schema/topics"
import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm"
import type { SkillProposal } from "./proposeSkillEntries"
import { skillDigest } from "./renderSkillFiles"
import { isSameSkillChange, skillEntrySubject } from "./skillEntryFromProposal"
import type { SkillEvidence } from "./skillGuideSources"

export type SkillExtraction = typeof skillExtractions.$inferSelect & { topicId: string; startRequestsBeforeMs?: number }
export type SkillCoverageLine = typeof skillCoverageLines.$inferSelect

// Include every unresolved hold even when a previous worker timed out.
export function fitsSkillBudget(job: Pick<SkillExtraction, "spent" | "budget">, hold: number) {
	return hold > 0 && job.spent + hold <= job.budget
}

export async function reserveSkillCall(
	job: SkillExtraction,
	id: string,
	source: SkillEvidence,
	hold: number,
	line?: SkillCoverageLine,
) {
	return db.transaction(async (tx) => {
		const [current] = await tx.select().from(skillExtractions).where(eq(skillExtractions.id, job.id)).for("update")
		if (!current) {
			return false
		}
		// Lock the same assignment and count unsettled dispatches before authorizing another.
		const [active] = await tx
			.select()
			.from(packageSkills)
			.where(
				and(
					eq(packageSkills.topicId, job.topicId),
					eq(packageSkills.generation, job.generation),
					eq(packageSkills.name, job.name),
				),
			)
			.for("share")
		if (!active) {
			return false
		}
		// Include earlier calls whose receipts have not arrived.
		const [pending] = await tx
			.select({ cost: sql<number>`coalesce(sum(${skillExtractionCalls.hold}),0)` })
			.from(skillExtractionCalls)
			.where(and(eq(skillExtractionCalls.extractionId, job.id), isNull(skillExtractionCalls.cost)))
		if (!fitsSkillBudget({ ...current, spent: current.spent + Number(pending?.cost ?? 0) }, hold)) {
			return false
		}
		// Use a deterministic request key for the original and for each of its two possible repairs.
		const [held] = await tx
			.insert(skillExtractionCalls)
			.values({ id, extractionId: job.id, hold, source: line ? null : source })
			.onConflictDoNothing()
			.returning()
		return Boolean(held)
	})
}

/**
 * Deletes the hold of a request that the provider refused for its rate limit, because a refusal costs nothing. Any other
 * failed request keeps its hold.
 */
export async function releaseRefusedSkillHold(skillExtractionId: string, requestError: unknown): Promise<void> {
	if (!(requestError instanceof Error) || requestError.message !== "Skill writer HTTP 429") {
		return
	}
	// Take the job's newest call, which is the refused one, because a job sends one request at a time.
	const newestCallId = db
		.select({ id: skillExtractionCalls.id })
		.from(skillExtractionCalls)
		.where(eq(skillExtractionCalls.extractionId, skillExtractionId))
		.orderBy(desc(skillExtractionCalls.createdAt))
		.limit(1)
	// Leave a call that has its cost.
	await db
		.delete(skillExtractionCalls)
		.where(and(inArray(skillExtractionCalls.id, newestCallId), isNull(skillExtractionCalls.cost)))
}

// Reuse existing proofs across changes in wording and across the old API-only identities.
async function matchingSkillProgram(tx: DbTransaction, entry: SkillEntry, previous?: string | null) {
	if (previous || !("bad" in entry.check)) {
		return
	}
	// Match the original proof even if a later writer uses different prose.
	const [match] = await tx
		.select({ digest: skillEntryRevisions.digest, proof: skillEntryRevisions.proof })
		.from(skillEntries)
		.innerJoin(skillEntryRevisions, eq(skillEntries.desired, skillEntryRevisions.digest))
		.where(
			and(
				eq(skillEntries.name, skillPackageKey(entry)),
				isNull(skillEntries.retiredAt),
				isNull(skillEntryRevisions.failure),
				// Distinguish different failing expressions, including different calls through the same API.
				sql`${skillEntryRevisions.entry}->>'changedAt'=${entry.changedAt}`,
				sql`${skillEntryRevisions.entry}->'check'->>'mode'=${entry.check.mode}`,
				sql`${skillEntryRevisions.entry}->'check'->>'bad'=${entry.check.bad}`,
				sql`${skillEntryRevisions.entry}->'check'->>'packagePart' is not distinct from ${toPackagePart(entry.check) ?? null}`,
			),
		)
		.limit(1)
	return match && { digest: match.digest, proved: Boolean(match.proof) }
}

async function saveSkillCandidate(
	tx: DbTransaction,
	entry: SkillEntry,
	source: SkillEvidence,
	previous?: string | null,
) {
	const digest = skillDigest(entry)
	const key = skillEntrySubject(entry)
	// Apply retirement across release ranges for this package API.
	const [retired] = await tx
		.select({ id: skillEntries.id })
		.from(skillEntries)
		.where(
			and(
				eq(skillEntries.name, skillPackageKey(entry)),
				isNotNull(skillEntries.retiredAt),
				sql`split_part(${skillEntries.api}, ':>=', 1)=${key}`,
			),
		)
		.limit(1)
	if (retired) {
		return
	}
	// Match an equivalent legacy or concurrent program without changing its published identity.
	const same = await matchingSkillProgram(tx, entry, previous)
	if (same) {
		return same
	}
	// Keep unrelated major versions as independent entries.
	const suffix = "bad" in entry.check ? `:${entry.id}` : ""
	const api = `${key}:${entry.range.split(" ")[0]}${suffix}`
	await tx
		.insert(skillEntries)
		.values({ id: entry.id, name: skillPackageKey(entry), api })
		.onConflictDoNothing()
	// Never revive an admin retirement or requeue an identical failed revision.
	const [prior] = await tx.select().from(skillEntries).where(eq(skillEntries.id, entry.id)).for("update")
	if (!prior || prior.retiredAt || (previous && prior.desired !== previous && prior.desired !== prior.published)) {
		return
	}
	// Preserve valid pending or proven revisions across additional guide reads.
	if (prior.desired && (!previous || prior.desired === digest)) {
		const existing = await survivingRevision(tx, prior.desired)
		if (existing || prior.desired === digest) {
			return existing
		}
	}
	// Insert an immutable proposal and skip prior attempts.
	const inserted = await tx
		.insert(skillEntryRevisions)
		.values({ entryId: entry.id, digest, entry, evidence: skillDigest(source) })
		.onConflictDoNothing()
		.returning()
	if (!inserted.length) {
		return
	}
	// Distinguish displaced checks from failed or withdrawn drafts.
	if (prior.desired) {
		await tx
			.update(skillCoverageLines)
			.set({ state: "superseded", reason: "Superseded proposal" })
			.where(and(eq(skillCoverageLines.digest, prior.desired), eq(skillCoverageLines.state, "checking")))
	}
	// Keep the old published pointer until the replacement is proven.
	await tx.update(skillEntries).set({ desired: digest }).where(eq(skillEntries.id, entry.id))
	await tx
		.insert(skillPublications)
		.values({ name: skillPackageKey(entry) })
		.onConflictDoUpdate({ target: skillPublications.name, set: { nextRun: new Date() } })
	return { digest, proved: false }
}

export function nextCoverageState(
	saved: { proved: boolean } | undefined,
	proposal: SkillProposal,
	prior?: Pick<SkillCoverageLine, "state" | "observations" | "validationUsed" | "digest"> & { checkUsed?: boolean },
): SkillCoverageLine["state"] {
	if (saved) {
		return saved.proved ? "proved" : "checking"
	}
	// Close a change whose repair repeats a program that gave no result.
	if (proposal.entry && isUnrunCheckRepair(prior)) {
		return "notTestable"
	}
	if (proposal.entry) {
		return prior?.digest && prior.observations ? "refused" : "superseded"
	}
	// A withdrawn counterexample differs from a missing test or a rejected draft.
	if (proposal.proposal === null) {
		return missingSkillProposalState(proposal, prior)
	}
	return prior?.validationUsed || prior?.state === "validation" ? "refused" : "validation"
}

/** Recognize the repair of a check without a result. A failed check leaves its observations. */
export function isUnrunCheckRepair(
	line?: Pick<SkillCoverageLine, "state" | "observations"> & { checkUsed?: boolean },
): boolean {
	return Boolean(line && (line.state === "repair" || line.checkUsed) && !line.observations)
}

// Count only an explicit withdrawal after the runner observed a contradiction.
function missingSkillProposalState(proposal: SkillProposal, prior?: Pick<SkillCoverageLine, "observations" | "state">) {
	if (proposal.reason !== "Missing proposal for this change") {
		return "refused"
	}
	// Keep an initial omission distinct from an unsuccessful repair.
	if (prior?.observations) {
		return "disproved"
	}
	return prior?.state === "validation" ? "refused" : "notTestable"
}

// Explain only a genuine switch to another API as a changed subject.
function skillCoverageReason(
	state: SkillCoverageLine["state"],
	proposal: SkillProposal,
	hasChangedSubject: boolean,
	priorReason?: string | null,
) {
	// Keep the reason of a check without a result, because it says why no check can show this change.
	if (state === "notTestable" && priorReason) {
		return priorReason
	}
	if (state === "disproved") {
		return "The check contradicted this change"
	}
	// Keep the original reason when a repair offers no replacement.
	if (hasChangedSubject) {
		return "Changed the original subject"
	}
	return proposal.reason ?? "Retired, unchanged or superseded proposal"
}

// Record a new line or a reviewed draft against the original guide receipt.
export async function saveSkillCoverageLine(
	tx: DbTransaction,
	job: Pick<SkillExtraction, "id" | "name" | "gaps">,
	sourceId: string,
	source: SkillEvidence,
	proposal: SkillProposal,
	prior?: SkillCoverageLine,
) {
	// Keep a response failure separate from actual listed changes.
	if (!prior && proposal.invalidReply) {
		job.gaps.push(proposal.line)
		return
	}
	// Apply each repair budget only once.
	const validationUsed = Boolean(prior?.validationUsed || prior?.state === "validation")
	const checkUsed = Boolean(prior?.checkUsed || prior?.state === "repair")
	let entry = proposal.entry
	checkCoverageIdentity(job.name, source, entry)
	// Keep a rejected proof tied to its original package, API and release.
	if (entry && prior?.digest) {
		const [candidate] = await tx.select().from(skillEntryRevisions).where(eq(skillEntryRevisions.digest, prior.digest))
		if (!candidate || !isSameSkillChange({ failedEntry: candidate.entry, repairedEntry: entry })) {
			entry = undefined
		}
	}
	const saved = entry && (await saveSkillCandidate(tx, entry, source, prior?.digest))
	const state = nextCoverageState(saved, proposal, prior)
	// Retain the failed digest when a check repair still needs its validation pass.
	const update = {
		state,
		reason: saved ? null : skillCoverageReason(state, proposal, Boolean(proposal.entry && !entry), prior?.reason),
		proposal: proposal.proposal,
		digest: saved?.digest ?? prior?.digest ?? null,
		validationUsed,
		checkUsed,
	} satisfies Partial<SkillCoverageLine>
	if (prior) {
		// Update a repair in place or start a new line for the original excerpt.
		await tx
			.update(skillCoverageLines)
			.set(update)
			.where(and(eq(skillCoverageLines.id, prior.id), eq(skillCoverageLines.state, prior.state)))
	} else {
		await tx.insert(skillCoverageLines).values({ ...update, extractionId: job.id, sourceId, line: proposal.line })
	}
}

async function scheduleCoverageUpdate(tx: DbTransaction, name: string, proposals: SkillProposal[]) {
	if (proposals.some((p) => !p.entry)) {
		await tx.update(skillPublications).set({ nextRun: new Date() }).where(eq(skillPublications.name, name))
	}
}
export async function settleSkillCall(
	job: SkillExtraction,
	id: string,
	source: SkillEvidence,
	result: { cost: number; proposals: SkillProposal[]; incomplete: boolean },
	line?: SkillCoverageLine,
) {
	await db.transaction(async (tx) => {
		const cost = result.cost
		// Settle the outstanding hold once.
		const [saved] = await tx
			.update(skillExtractionCalls)
			.set({ cost, incomplete: result.incomplete })
			.where(and(eq(skillExtractionCalls.id, id), isNull(skillExtractionCalls.cost)))
			.returning()
		if (!saved) {
			return
		}
		// Charge only the first arrival of this receipt.
		const amount = cost.toFixed(6)
		if (job.scanId) {
			await tx
				.update(scans)
				.set({
					cost: sql`${scans.cost}+${amount}::numeric`,
					stageCosts: sql`jsonb_set(${scans.stageCosts},'{skillEntries}',to_jsonb(coalesce((${scans.stageCosts}->>'skillEntries')::numeric,0)+${amount}::numeric))`,
				})
				.where(eq(scans.id, job.scanId))
		} else if (cost > 0) {
			// Save the spend without its Topic if the Topic was deleted during the request.
			const topicId = sql`(select ${topics.id} from ${topics} where ${topics.id} = ${job.topicId})`
			await tx.insert(spends).values({ kind: "skillBackfill", cost, topicId })
		}
		// Save only if the same public assignment is still current.
		const [active] = await tx
			.select()
			.from(packageSkills)
			.where(
				and(
					eq(packageSkills.name, job.name),
					eq(packageSkills.topicId, job.topicId),
					eq(packageSkills.generation, job.generation),
				),
			)
			.for("share")
		if (active) {
			for (const proposal of result.proposals) {
				await saveSkillCoverageLine(tx, job, line?.sourceId ?? id, source, proposal, line)
			}
			// A new gap can change the summary even when every draft was rejected.
			await scheduleCoverageUpdate(tx, job.name, result.proposals)
		}
		// Persist the evidence cursor with the saved proposals.
		await tx
			.update(skillExtractions)
			.set({ spent: sql`spent+${cost}`, cursor: job.cursor + (line || result.incomplete ? 0 : 1), gaps: job.gaps })
			.where(eq(skillExtractions.id, job.id))
	})
}

function checkCoverageIdentity(key: string, source: SkillEvidence, entry?: SkillEntry) {
	// Refuse mismatched package evidence before inserting a revision.
	if (
		entry &&
		(skillPackageKey(entry) !== key ||
			entry.source !== source.url ||
			// Check the source package independently of the URL.
			skillPackageKey({ registry: source.registry ?? "npm", name: source.name }) !== key)
	) {
		throw Error("Wrong Skill evidence")
	}
}

// Keep a surviving proof independent of any changes in wording.
async function survivingRevision(tx: DbTransaction, digest: string) {
	const [active] = await tx.select().from(skillEntryRevisions).where(eq(skillEntryRevisions.digest, digest))
	if (active && !active.failure) {
		return { digest, proved: Boolean(active.proof) }
	}
}
