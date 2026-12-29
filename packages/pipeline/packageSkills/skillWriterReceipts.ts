import type { SkillEntry } from "@carlnotes/contracts/packageSkills"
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
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm"
import { type SkillProposal, skillEntrySubject } from "./proposeSkillEntries"
import { skillDigest } from "./renderSkillFiles"
import type { SkillEvidence } from "./skillGuideSources"

export type SkillExtraction = typeof skillExtractions.$inferSelect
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
				eq(skillEntries.name, entry.name),
				isNotNull(skillEntries.retiredAt),
				sql`split_part(${skillEntries.api}, ':>=', 1)=${key}`,
			),
		)
		.limit(1)
	if (retired) {
		return
	}
	// Keep unrelated major versions as independent entries.
	const api = `${key}:${entry.range.split(" ")[0]}${entry.check.mode === "types" ? ":types" : ""}`
	await tx.insert(skillEntries).values({ id: entry.id, name: entry.name, api }).onConflictDoNothing()
	// Never revive an admin retirement or requeue an identical failed revision.
	const [prior] = await tx.select().from(skillEntries).where(eq(skillEntries.id, entry.id)).for("update")
	if (!prior || prior.retiredAt || (previous && prior.desired !== previous && prior.desired !== prior.published)) {
		return
	}
	if (prior.desired === digest) {
		const [same] = await tx.select().from(skillEntryRevisions).where(eq(skillEntryRevisions.digest, digest))
		return same && !same.failure ? { digest, proved: Boolean(same.proof) } : undefined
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
	// Mark superseded drafts as gaps without reusing their check failures.
	if (prior.desired) {
		await tx
			.update(skillCoverageLines)
			.set({ state: "gap", reason: "Superseded proposal" })
			.where(and(eq(skillCoverageLines.digest, prior.desired), eq(skillCoverageLines.state, "checking")))
	}
	// Keep the old published pointer until the replacement is proven.
	await tx.update(skillEntries).set({ desired: digest }).where(eq(skillEntries.id, entry.id))
	await tx
		.insert(skillPublications)
		.values({ name: entry.name })
		.onConflictDoUpdate({ target: skillPublications.name, set: { nextRun: new Date() } })
	return { digest, proved: false }
}

function nextCoverageState(saved: { proved: boolean } | undefined, retry: boolean): SkillCoverageLine["state"] {
	if (saved) {
		return saved.proved ? "proved" : "checking"
	}
	return retry ? "validation" : "gap"
}
async function saveSkillCoverageLine(
	tx: DbTransaction,
	job: SkillExtraction,
	sourceId: string,
	source: SkillEvidence,
	proposal: SkillProposal,
	prior?: SkillCoverageLine,
) {
	const validationUsed = Boolean(prior?.validationUsed || prior?.state === "validation")
	const checkUsed = Boolean(prior?.checkUsed || prior?.state === "repair")
	let entry = proposal.entry
	// Keep a rejected proof tied to its original package, API and release.
	if (entry && prior?.digest) {
		const [candidate] = await tx.select().from(skillEntryRevisions).where(eq(skillEntryRevisions.digest, prior.digest))
		if (candidate?.entryId !== entry.id) {
			entry = undefined
		}
	}
	const saved = entry && (await saveSkillCandidate(tx, entry, source, prior?.digest))
	const retry = !proposal.entry && !validationUsed && proposal.proposal !== null
	// Retain the failed digest when a check repair still needs its validation pass.
	const update = {
		state: nextCoverageState(saved, retry),
		reason: saved ? null : (proposal.reason ?? "Retired, unchanged or superseded proposal"),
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

export async function settleSkillCall(
	job: SkillExtraction,
	id: string,
	source: SkillEvidence,
	result: { cost: number; proposals: SkillProposal[] },
	line?: SkillCoverageLine,
) {
	await db.transaction(async (tx) => {
		const cost = result.cost
		// Settle the outstanding hold once.
		const [saved] = await tx
			.update(skillExtractionCalls)
			.set({ cost })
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
			await tx.insert(spends).values({ kind: "skillBackfill", cost, topicId: job.topicId })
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
		}
		// Persist the evidence cursor with the saved proposals.
		await tx
			.update(skillExtractions)
			.set({ spent: sql`spent+${cost}`, cursor: job.cursor + (line ? 0 : 1), gaps: job.gaps })
			.where(eq(skillExtractions.id, job.id))
	})
}
