import type { AdminSkillRow } from "@carlnotes/contracts/admin"
import { type PublishedSkill, publishedSkill } from "@carlnotes/contracts/packageSkills"
import { and, eq, isNotNull, isNull, or, sql } from "drizzle-orm"
import { db } from "./index"
import {
	packageSkills,
	skillCoverageLines,
	skillEntries,
	skillEntryRevisions,
	skillExtractions,
	skillPublications,
} from "./schema/packageSkills"
import { topics } from "./schema/topics"
import { clearVisitorTopicCaches } from "./topicFeedCaches"

/**
 * Return only entries observed on the current assignment's confirmed tree.
 */
export async function loadPublishedSkill(topicId: string, name: string): Promise<PublishedSkill | null> {
	const rows = await db
		.select({ entry: skillEntryRevisions.entry, commit: skillPublications.confirmed, slug: packageSkills.slug })
		.from(packageSkills)
		.innerJoin(skillPublications, eq(skillPublications.name, packageSkills.name))
		.innerJoin(skillEntries, eq(skillEntries.name, packageSkills.name))
		.innerJoin(
			skillEntryRevisions,
			and(
				eq(skillEntries.published, skillEntryRevisions.digest),
				eq(skillEntryRevisions.commit, skillPublications.confirmed),
			),
		)
		.where(
			and(
				eq(packageSkills.topicId, topicId),
				eq(packageSkills.name, name),
				isNull(skillEntries.retiredAt),
				isNotNull(skillEntryRevisions.proof),
				isNull(skillEntryRevisions.failure),
			),
		)
		.orderBy(skillEntries.id)
	const first = rows[0]
	if (!first?.commit) {
		return null
	}
	// Drop programs at the boundary, even from a server-rendered page.
	return publishedSkill.parse({
		commit: first.commit,
		folder: `https://github.com/carlnotes/skills/tree/main/skills/${first.slug}`,
		install: `bunx --bun skills add carlnotes/skills --skill ${first.slug}`,
		ranges: [...new Set(rows.map((row) => row.entry.range))],
		entries: rows.map(({ entry: { check: _check, ...advice } }) => advice),
	})
}

/**
 * Show actionable entries and outstanding PRs without exposing programs or tokens.
 */
export async function loadAdminSkills(): Promise<AdminSkillRow[]> {
	const entries = await db
		.select({
			id: skillEntries.id,
			name: skillEntries.name,
			api: skillEntries.api,
			digest: skillEntryRevisions.digest,
			active: sql<boolean>`${skillEntryRevisions.digest}=coalesce(${skillEntries.desired},${skillEntries.published})`,
			failure: skillEntryRevisions.failure,
		})
		.from(skillEntries)
		.innerJoin(
			skillEntryRevisions,
			and(
				eq(skillEntryRevisions.entryId, skillEntries.id),
				or(
					isNotNull(skillEntryRevisions.failure),
					eq(skillEntryRevisions.digest, sql`coalesce(${skillEntries.desired},${skillEntries.published})`),
				),
			),
		)
		.where(isNull(skillEntries.retiredAt))
		.orderBy(skillEntries.name)
	// Read blockers even before GitHub assigns a PR number.
	const waiting = await db
		.select()
		.from(skillPublications)
		.where(or(isNotNull(skillPublications.pullRequest), isNotNull(skillPublications.blocker)))
	// Expose only the unresolved count for the active assignment.
	const gaps = await db
		.select({ name: skillExtractions.name, count: sql<number>`count(*)::integer` })
		.from(skillCoverageLines)
		.innerJoin(skillExtractions, eq(skillExtractions.id, skillCoverageLines.extractionId))
		.innerJoin(
			packageSkills,
			and(
				eq(packageSkills.name, skillExtractions.name),
				eq(packageSkills.generation, skillExtractions.generation),
				eq(packageSkills.topicId, skillExtractions.topicId),
			),
		)
		.where(sql`${skillCoverageLines.state} <> 'proved'`)
		.groupBy(skillExtractions.name)
	return [
		...gaps.map((row) => ({
			id: `gaps-${row.name}`,
			name: row.name,
			api: "Coverage gaps",
			reason: row.count === 1 ? "1 change without proof" : `${row.count} changes without proof`,
			digest: null,
			pr: null,
		})),
		...waiting.map((row) => ({
			id: `queue-${row.name}`,
			name: row.name,
			api: row.pullRequest ? `PR #${row.pullRequest}` : "Publication",
			reason: row.blocker ?? "Waiting for checks",
			digest: null,
			pr: row.pullRequest,
		})),
		// Give only the current revision a retirement action.
		...entries.map((row) => ({
			id: row.active ? row.id : `failed-${row.digest}`,
			name: row.name,
			api: row.api,
			reason: row.failure ?? "",
			digest: row.active ? row.digest : null,
			pr: null,
		})),
	]
}

/**
 * Withdraw locally before scheduling the package folder update.
 */
export async function retireSkillEntry(id: string, digest: string) {
	const saved = await db.transaction(async (tx) => {
		const [entry] = await tx
			.update(skillEntries)
			.set({ retiredAt: new Date(), desired: null, published: null })
			.where(
				and(
					eq(skillEntries.id, id),
					isNull(skillEntries.retiredAt),
					sql`coalesce(${skillEntries.desired},${skillEntries.published})=${digest}`,
				),
			)
			.returning()
		if (!entry) {
			return false
		}
		// Wake the publisher even if the package no longer has a Topic.
		await tx
			.insert(skillPublications)
			.values({ name: entry.name })
			.onConflictDoUpdate({ target: skillPublications.name, set: { nextRun: new Date() } })
		const [owner] = await tx.select().from(packageSkills).where(eq(packageSkills.name, entry.name))
		// Invalidate only a Topic still assigned to the package.
		if (!owner?.topicId) {
			return true
		}
		// Update the sitemap date before releasing the lock.
		const [topic] = await tx
			.update(topics)
			.set({ skillContentChangedAt: new Date() })
			.where(eq(topics.id, owner.topicId))
			.returning()
		return topic ?? true
	})
	// Drop old visitor pages after the transaction commits.
	if (typeof saved === "object") {
		await clearVisitorTopicCaches({ topicId: saved.id, ownerId: saved.ownerId, visibility: saved.visibility })
	}
	return Boolean(saved)
}
