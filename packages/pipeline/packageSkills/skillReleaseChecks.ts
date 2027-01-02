import type { SkillEntry } from "@carlnotes/contracts/packageSkills"
import type { DbTransaction } from "@carlnotes/db"
import { skillCoverageLines, skillEntries, skillEntryRevisions } from "@carlnotes/db/schema/packageSkills"
import { PublicationWait } from "@carlnotes/server/skillGithub"
import { and, eq, inArray, isNull, sql } from "drizzle-orm"
import { toVersionRules } from "../inspections/packageVersions"
import type { publishSkillFolder } from "./publishSkillFolder"
import { skillContainsVersion, skillDigest } from "./renderSkillFiles"

type SkillPublicationResult = Awaited<ReturnType<typeof publishSkillFolder>>

/** Compare an in-range release against the last proof without a model call. */
export function recheckSkillRange(entry: SkillEntry, pins: string[], failedAt?: string): SkillEntry | null {
	const range = failedAt ? `${entry.range.split(" <")[0]} <${failedAt}` : entry.range
	const { compareVersions } = toVersionRules(entry.registry)
	const latest = pins
		.filter((pin) => skillContainsVersion({ ...entry, range }, pin))
		.sort(compareVersions)
		.at(-1)
	// Skip a range with no new stable endpoint.
	if (!latest || (!failedAt && compareVersions(latest, entry.checkedThrough) <= 0)) {
		return null
	}
	return { ...entry, range, checkedThrough: latest }
}

export async function reviseSkillRange(
	tx: DbTransaction,
	entry: SkillEntry,
	evidence: string,
	previousDigest?: string,
) {
	const digest = skillDigest(entry)
	// Keep the line tied to the pending proof when a newer patch appears.
	if (previousDigest) {
		await tx
			.update(skillCoverageLines)
			.set({ digest })
			.where(and(eq(skillCoverageLines.digest, previousDigest), eq(skillCoverageLines.state, "checking")))
	}
	// Move the desired revision in the same transaction.
	await tx.insert(skillEntryRevisions).values({ digest, entry, entryId: entry.id, evidence }).onConflictDoNothing()
	await tx
		.update(skillEntries)
		.set({ desired: digest })
		.where(and(eq(skillEntries.id, entry.id), isNull(skillEntries.retiredAt)))
}

// Plan a release change against the exact revision whose evidence it carries.
export type SkillRangeChange = { entry: SkillEntry; previousDigest: string; evidence: string }

// Keep progress up to the first stale entry, then tell the caller to retry after commit.
export async function reviseSkillRanges(tx: DbTransaction, changes: SkillRangeChange[]): Promise<boolean> {
	// Lock in entry order independently of the order in which the guides were read.
	const ids = changes.map(({ entry }) => entry.id)
	const rows = await tx
		.select({ id: skillEntries.id, desired: skillEntries.desired })
		.from(skillEntries)
		.where(inArray(skillEntries.id, ids))
		.orderBy(skillEntries.id)
		.for("update")
	// Keep changes in their original order until the first conflict.
	const desired = new Map(rows.map((row) => [row.id, row.desired]))
	const staleIndex = changes.findIndex(({ entry, previousDigest }) => desired.get(entry.id) !== previousDigest)
	if (staleIndex === 0) {
		return false
	}
	// Compute each new digest once for all three writes.
	const current = staleIndex < 0 ? changes : changes.slice(0, staleIndex)
	const revisions = current.map(({ entry, evidence }) => ({
		digest: skillDigest(entry),
		entryId: entry.id,
		entry,
		evidence,
	}))
	const coverage = current.map(({ previousDigest }, index) => sql`(${previousDigest},${revisions[index]!.digest})`)
	// Move only waiting lines and preserve revisions that have already been checked.
	await tx
		.update(skillCoverageLines)
		.set({ digest: sql`changed.digest` })
		.from(sql`(values ${sql.join(coverage, sql`,`)}) as changed(previous,digest)`)
		.where(and(sql`${skillCoverageLines.digest}=changed.previous`, eq(skillCoverageLines.state, "checking")))
	await tx.insert(skillEntryRevisions).values(revisions).onConflictDoNothing()
	// Skip retired entries when advancing the desired revisions.
	const pointers = revisions.map(({ digest, entryId }) => sql`(${entryId},${digest})`)
	await tx
		.update(skillEntries)
		.set({ desired: sql`changed.digest` })
		.from(sql`(values ${sql.join(pointers, sql`,`)}) as changed(id,digest)`)
		.where(and(sql`${skillEntries.id}=changed.id`, isNull(skillEntries.retiredAt)))
	return staleIndex < 0
}

// Preserve the last confirmed revision when a different proposed check fails.
async function retainPublishedSkillEntry(
	tx: DbTransaction,
	entry: typeof skillEntries.$inferSelect,
	failed: SkillEntry,
): Promise<boolean> {
	if (!entry.published) {
		return false
	}
	const [old] = await tx.select().from(skillEntryRevisions).where(eq(skillEntryRevisions.digest, entry.published))
	// A counterexample to the same program invalidates the old proof too.
	if (!old?.proof || old.failure || skillDigest(old.entry.check) === skillDigest(failed.check)) {
		await tx.update(skillEntries).set({ published: null }).where(eq(skillEntries.id, entry.id))
		return false
	}
	// Restore the proven bytes to the desired folder without losing the failure record.
	await tx.update(skillEntries).set({ desired: old.digest }).where(eq(skillEntries.id, entry.id))
	return true
}

type SkillCheckResult = NonNullable<SkillPublicationResult["checks"]>["results"][number]
async function recordFailedCheck(tx: DbTransaction, outcome: SkillCheckResult) {
	// Queue one repair only for the original candidate, never for a release recheck.
	await tx
		.update(skillCoverageLines)
		.set({
			state: outcome.observations
				? sql`case when ${skillCoverageLines.checkUsed} then 'disproved' else 'repair' end`
				: "disproved",
			observations: outcome.observations ?? null,
			reason: `Check failed at ${outcome.at}`,
		})
		.where(and(eq(skillCoverageLines.digest, outcome.digest), eq(skillCoverageLines.state, "checking")))
}

async function applyFailedCheck(
	tx: DbTransaction,
	entry: typeof skillEntries.$inferSelect,
	outcome: SkillCheckResult,
	pins: string[],
) {
	// Exclude failed candidates from the next head, preserving their evidence.
	const where = eq(skillEntryRevisions.digest, outcome.digest)
	const [failed] = await tx
		.update(skillEntryRevisions)
		.set({ failure: `Check failed at ${outcome.at}` })
		.where(where)
		.returning()
	// Keep a valid predecessor in the next proposal.
	if (!failed || (await retainPublishedSkillEntry(tx, entry, failed.entry))) {
		await recordFailedCheck(tx, outcome)
		return
	}
	// Retry a shorter range even when the restoration predates the very first publication.
	const prefix =
		outcome.at && failed.entry.changedAt !== outcome.at && skillContainsVersion(failed.entry, outcome.at)
			? recheckSkillRange(failed.entry, pins, outcome.at)
			: null
	// Suppress a disproved release while its shortened range is checked.
	if (prefix) {
		await reviseSkillRange(tx, prefix, failed.evidence, outcome.digest)
		return
	}
	// Request a model repair only when the release boundary itself failed.
	await recordFailedCheck(tx, outcome)
	return
}

// Validate all outcomes under the same locks before saving the first one.
export async function applySkillCheckResults(
	tx: DbTransaction,
	result: SkillPublicationResult,
	outcomes: SkillCheckResult[],
	pins: string[],
	heldDesired: Map<string, string | null> = new Map(),
): Promise<boolean> {
	const completed = outcomes.filter((outcome) => outcome.status !== "unrun")
	if (!completed.length) {
		return false
	}
	// Take the entry locks in a consistent order.
	const ids = completed.map((outcome) => outcome.id)
	const rows = await tx
		.select()
		.from(skillEntries)
		.where(inArray(skillEntries.id, ids))
		.orderBy(skillEntries.id)
		.for("update")
	const entries = new Map(rows.map((row) => [row.id, row]))
	// Check the pending revision even while an older version remains public.
	const checked = completed.map((outcome) => {
		const entry = entries.get(outcome.id)
		const expected = heldDesired.has(outcome.id) ? heldDesired.get(outcome.id) : outcome.digest
		if (!entry || entry.retiredAt || entry.desired !== expected) {
			throw new PublicationWait("Revision changed during verification")
		}
		return { outcome, entry }
	})
	// Keep the range search and the restoration of a public predecessor on the failure path.
	for (const { entry, outcome } of checked) {
		if (outcome.status !== "failed") {
			continue
		}
		// Temporarily point a held entry at the revision that failed.
		const held = heldDesired.has(entry.id)
		const filter = eq(skillEntries.id, entry.id)
		if (held) {
			await tx.update(skillEntries).set({ desired: outcome.digest }).where(filter)
		}
		// Restore the pending candidate after processing the failure.
		await applyFailedCheck(tx, entry, outcome, pins)
		if (held) {
			await tx.update(skillEntries).set({ desired: entry.desired }).where(filter)
		}
	}
	// A passing result never needs to rewrite the desired pointer.
	const passes = completed.filter((outcome) => outcome.status === "passed")
	if (!passes.length) {
		return false
	}
	await recordPassedChecks(tx, passes)
	return savePassedProofs(tx, result, passes, heldDesired)
}

async function recordPassedChecks(tx: DbTransaction, passes: SkillCheckResult[]): Promise<void> {
	// Preserve each check's observations and update only the still-waiting coverage lines.
	const values = passes.map(
		({ digest, observations }) => sql`(${digest},${observations ? JSON.stringify(observations) : null}::jsonb)`,
	)
	await tx
		.update(skillCoverageLines)
		.set({ state: "proved", observations: sql`passed.observations`, reason: null })
		.from(sql`(values ${sql.join(values, sql`,`)}) as passed(digest,observations)`)
		.where(and(sql`${skillCoverageLines.digest}=passed.digest`, eq(skillCoverageLines.state, "checking")))
}

async function savePassedProofs(
	tx: DbTransaction,
	{ confirmed, head, checks }: SkillPublicationResult,
	passes: SkillCheckResult[],
	heldDesired: Map<string, string | null>,
): Promise<boolean> {
	// Only main replaces public proofs. A pull request can supply missing proofs for new entries.
	const proofHead = confirmed || head
	if (!checks || !proofHead) {
		return false
	}
	const eligible = confirmed ? passes : passes.filter(({ id }) => !heldDesired.has(id))
	if (!eligible.length) {
		return false
	}
	// Build the proof for each version list.
	const proofs = eligible.map(
		({ digest, versions }) => sql`(${digest},${JSON.stringify({ run: checks.run, head: proofHead, versions })}::jsonb)`,
	)
	// Store each proof against the exact checked revision.
	const update = tx
		.update(skillEntryRevisions)
		.set({
			commit: confirmed || undefined,
			proof: sql`passed.proof`,
		})
		.from(sql`(values ${sql.join(proofs, sql`,`)}) as passed(digest,proof)`)
		.where(
			and(sql`${skillEntryRevisions.digest}=passed.digest`, confirmed ? undefined : isNull(skillEntryRevisions.proof)),
		)
	// Only a proposal needs to report newly proved revisions.
	if (!confirmed) {
		return (await update.returning({ digest: skillEntryRevisions.digest })).length > 0
	}
	await update
	// Publish the validated digest, including the public revision carried in place of a pending candidate.
	const pointers = passes.map(({ id, digest }) => sql`(${id},${digest})`)
	await tx
		.update(skillEntries)
		.set({ published: sql`passed.digest` })
		.from(sql`(values ${sql.join(pointers, sql`,`)}) as passed(id,digest)`)
		.where(sql`${skillEntries.id}=passed.id`)
	return false
}
