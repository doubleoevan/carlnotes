import type { SkillEntry } from "@carlnotes/contracts/packageSkills"
import type { DbTransaction } from "@carlnotes/db"
import { skillCoverageLines, skillEntries, skillEntryRevisions } from "@carlnotes/db/schema/packageSkills"
import { PublicationWait } from "@carlnotes/server/skillGithub"
import { and, eq, isNull, sql } from "drizzle-orm"
import type { publishSkillFolder } from "./publishSkillFolder"
import { skillDigest } from "./renderSkillFiles"

type SkillPublicationResult = Awaited<ReturnType<typeof publishSkillFolder>>

/** Compare an in-range release against the last proof without a model call. */
export function recheckSkillRange(entry: SkillEntry, pins: string[], failedAt?: string): SkillEntry | null {
	const range = failedAt ? `${entry.range.split(" <")[0]} <${failedAt}` : entry.range
	const latest = pins.filter((pin) => Bun.semver.satisfies(pin, range)).at(-1)
	if (!latest || (!failedAt && Bun.semver.order(latest, entry.checkedThrough) <= 0)) {
		return null
	}
	return { ...entry, range, checkedThrough: latest }
}

export async function reviseSkillRange(tx: DbTransaction, entry: SkillEntry, evidence: string) {
	const digest = skillDigest(entry)
	await tx.insert(skillEntryRevisions).values({ digest, entry, entryId: entry.id, evidence }).onConflictDoNothing()
	await tx
		.update(skillEntries)
		.set({ desired: digest })
		.where(and(eq(skillEntries.id, entry.id), isNull(skillEntries.retiredAt)))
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
async function recordSkillCheck(tx: DbTransaction, outcome: SkillCheckResult) {
	// Queue one repair only for the original candidate, never for a release recheck.
	await tx
		.update(skillCoverageLines)
		.set({
			state:
				outcome.status === "passed"
					? "proved"
					: outcome.observations
						? sql`case when ${skillCoverageLines.checkUsed} then 'gap' else 'repair' end`
						: "gap",
			observations: outcome.observations ?? null,
			reason: outcome.status === "failed" ? `Check failed at ${outcome.at}` : null,
		})
		.where(and(eq(skillCoverageLines.digest, outcome.digest), eq(skillCoverageLines.state, "checking")))
}

export async function applySkillCheckResult(
	tx: DbTransaction,
	result: SkillPublicationResult,
	outcome: SkillCheckResult,
	pins: string[],
) {
	if (outcome.status === "unrun") {
		return
	}
	// Bind the observation to the desired revision.
	const [entry] = await tx.select().from(skillEntries).where(eq(skillEntries.id, outcome.id)).for("update")
	if (!entry || entry.retiredAt || entry.desired !== outcome.digest) {
		throw new PublicationWait("Revision changed during verification")
	}
	await recordSkillCheck(tx, outcome)
	// Exclude failed candidates from the next head, preserving their evidence.
	const where = eq(skillEntryRevisions.digest, outcome.digest)
	if (outcome.status === "failed") {
		const [failed] = await tx
			.update(skillEntryRevisions)
			.set({ failure: `Check failed at ${outcome.at}` })
			.where(where)
			.returning()
		// Keep a valid predecessor in the next proposal.
		if (!failed || !entry.published || (await retainPublishedSkillEntry(tx, entry, failed.entry))) {
			return
		}
		// Preserve only the supported part of the old range.
		const prefix =
			outcome.at && failed.entry.changedAt !== outcome.at && Bun.semver.satisfies(outcome.at, failed.entry.range)
				? recheckSkillRange(failed.entry, pins, outcome.at)
				: null
		// Suppress a disproved release while its shortened range is checked.
		if (prefix) {
			await tx.update(skillEntries).set({ published: null }).where(eq(skillEntries.id, entry.id))
			await reviseSkillRange(tx, prefix, failed.evidence)
		}
		return
	}
	// A successful PR alone never advances the reader pointer.
	if (!result.confirmed || !result.checks) {
		return
	}
	await tx
		.update(skillEntryRevisions)
		.set({
			commit: result.confirmed,
			proof: { run: result.checks.run, head: result.confirmed, versions: outcome.versions },
		})
		.where(where)
	await tx.update(skillEntries).set({ published: outcome.digest }).where(eq(skillEntries.id, outcome.id))
}
