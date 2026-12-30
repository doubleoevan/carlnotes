import type { AdminSkillRow } from "@carlnotes/contracts/admin"
import {
	type PublishedSkill,
	publishedSkill,
	type SkillEntry,
	skillPackageFromKey,
	skillPackageKey,
} from "@carlnotes/contracts/packageSkills"
import { and, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm"
import { db } from "./index"
import {
	packageSkills,
	skillCoverageLines,
	skillEntries,
	skillEntryRevisions,
	skillExtractionCalls,
	skillExtractions,
	skillPublications,
} from "./schema/packageSkills"
import { topics } from "./schema/topics"
import { clearVisitorTopicCaches } from "./topicFeedCaches"

// Ignore work owned by an earlier assignment, even if its Topic was restored.
export const currentSkillAssignmentFilter = and(
	eq(packageSkills.name, skillExtractions.name),
	eq(packageSkills.generation, skillExtractions.generation),
	eq(packageSkills.topicId, skillExtractions.topicId),
)

// Require the same live proof for a quote, a Skill Topic and an Inspection.
const publishedRevision = and(
	eq(skillEntries.published, skillEntryRevisions.digest),
	eq(skillEntries.id, skillEntryRevisions.entryId),
	eq(skillEntryRevisions.commit, skillPublications.confirmed),
)
const provenEntry = and(
	sql`${skillEntryRevisions.proof}->>'head' = ${skillPublications.confirmed}`,
	isNull(skillEntries.retiredAt),
	isNotNull(skillEntryRevisions.proof),
	isNull(skillEntryRevisions.failure),
)

/**
 * Return only entries observed on the current assignment's confirmed tree.
 */
async function publishedRevisions(names: string[], topicId?: string) {
	return db
		.select({
			assignment: topics.packageSkill,
			entry: skillEntryRevisions.entry,
			commit: skillPublications.confirmed,
			slug: packageSkills.slug,
			key: packageSkills.name,
			topicId: packageSkills.topicId,
			revision: skillEntryRevisions.digest,
			createdAt: skillEntryRevisions.createdAt,
		})
		.from(packageSkills)
		.innerJoin(
			topics,
			and(eq(topics.id, packageSkills.topicId), eq(topics.visibility, "public"), isNotNull(topics.packageSkill)),
		)
		.innerJoin(skillPublications, eq(skillPublications.name, packageSkills.name))
		.innerJoin(skillEntries, eq(skillEntries.name, packageSkills.name))
		.innerJoin(skillEntryRevisions, publishedRevision)
		.where(
			and(
				topicId ? eq(packageSkills.topicId, topicId) : isNotNull(packageSkills.topicId),
				inArray(packageSkills.name, names),
				provenEntry,
			),
		)
		.orderBy(skillEntries.id)
}

export type PublishedInspectionEntry = {
	entry: Omit<SkillEntry, "check">
	topicId: string
	commit: string
	slug: string
	revision: string
	createdAt: number
	removedNames?: string[]
	runtime?: boolean
}

// Keep only mechanically proven absence tests. A behavior can be reached through another name.
export function inspectionEntryScope({
	name,
	check,
}: SkillEntry): Pick<PublishedInspectionEntry, "removedNames" | "runtime"> {
	if (check.mode === "engines" || check.mode === "minimum" || check.mode === "compiler") {
		return { runtime: true }
	}
	// Use only removed names established by the publisher.
	if (check.mode === "removed" || check.mode === "export") {
		const member = check.member.split(/\.|::/).at(-1)
		return member ? { removedNames: [member] } : {}
	}
	if (check.mode !== "import" || !check.path || check.path === name) {
		return {}
	}
	// Match the subpath even when the workspace aliases the package.
	const path = check.path.startsWith(`${name}/`) ? check.path.slice(name.length) : check.path.replace(/^\.\//, "/")
	return path ? { removedNames: [path] } : {}
}

// Read every matching publication in one local query and discard executable checks before returning.
export async function loadInspectionEntries(names: string[]): Promise<PublishedInspectionEntry[]> {
	if (!names.length) {
		return []
	}
	const rows = await publishedRevisions(names)
	// Reject an assignment that has changed since verification.
	return rows.flatMap(({ assignment, entry, commit, topicId, key, slug, revision, createdAt }) => {
		if (!assignment || skillPackageKey(assignment) !== key) {
			return []
		}
		if (!topicId || !commit || !/^[0-9a-f]{40}$/.test(commit) || skillPackageKey(entry) !== key) {
			return []
		}
		// Drop the executable check from the analysis projection.
		const { check: _check, ...advice } = entry
		return [
			{
				entry: advice,
				topicId,
				commit,
				slug,
				revision,
				createdAt: createdAt.getTime(),
				...inspectionEntryScope(entry),
			},
		]
	})
}

/** Read the same confirmed revisions for the public Skill Topic. */
export async function loadPublishedSkill(topicId: string, name: string): Promise<PublishedSkill | null> {
	const rows = await publishedRevisions([name], topicId)
	const first = rows[0]
	// Reject a Topic reassigned between authorization and this query.
	if (
		!first?.commit ||
		!first.assignment ||
		skillPackageKey(first.assignment) !== name ||
		rows.some((row) => skillPackageKey(row.entry) !== name)
	) {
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

// Group repeated attempts at a listed change by the same source and release.
function skillCoverageCounts(name?: string) {
	const guideUrl = sql<string>`${skillExtractionCalls.source}->>'url'`
	const guideVersion = sql<string>`${skillExtractionCalls.source}->>'version'`
	const coverageLineKey = [skillExtractions.name, guideUrl, guideVersion, skillCoverageLines.line]
	// Resolve the latest outcome for each source line in the current assignment.
	const latestOutcome = db
		.selectDistinctOn(coverageLineKey, {
			name: skillExtractions.name,
			state: skillCoverageLines.state,
			digest: skillCoverageLines.digest,
		})
		.from(skillCoverageLines)
		.innerJoin(skillExtractions, eq(skillExtractions.id, skillCoverageLines.extractionId))
		.innerJoin(skillExtractionCalls, eq(skillExtractionCalls.id, skillCoverageLines.sourceId))
		// Ignore superseded package assignments.
		.innerJoin(packageSkills, currentSkillAssignmentFilter)
		.where(name ? eq(skillExtractions.name, name) : undefined)
		// Break ties consistently across repeat reads.
		.orderBy(...coverageLineKey, desc(skillCoverageLines.createdAt), desc(skillCoverageLines.id))
		.as("latest_skill_outcomes")
	// Select the newest attempt before filtering, so a later proof cancels an old gap.
	return db
		.select({ name: latestOutcome.name, state: latestOutcome.state, count: sql<number>`count(*)::integer` })
		.from(latestOutcome)
		.where(
			or(
				inArray(latestOutcome.state, ["gap", "disproved", "refused", "notTestable"]),
				// Keep a distinct line displaced by a second example for the same API in the total.
				and(eq(latestOutcome.state, "superseded"), isNotNull(latestOutcome.digest)),
			),
		)
		.groupBy(latestOutcome.name, latestOutcome.state)
}

/**
 * Counts unresolved changes in the current assignment, excluding disproved claims.
 */
export async function loadMissingSkillChangeCount(name: string) {
	const counts = await skillCoverageCounts(name)
	return counts.reduce((sum, row) => sum + (row.state === "disproved" ? 0 : row.count), 0)
}

/**
 * Labels one verification outcome in the existing Admin table.
 */
export function toAdminSkillCoverageRow(row: {
	name: string
	state: typeof skillCoverageLines.$inferSelect.state
	count: number
}): AdminSkillRow {
	const labels: Record<string, string> = {
		refused: "Refused",
		disproved: "Disproved",
		notTestable: "Not testable",
		superseded: "Superseded",
	}
	return {
		id: `gaps-${row.name}-${row.state}`,
		...skillPackageFromKey(row.name),
		api: labels[row.state] ?? "Coverage gaps",
		reason: row.count === 1 ? "1 change" : `${row.count} changes`,
		digest: null,
		pr: null,
	}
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
	// Group current outcomes for Admin, including disproved claims.
	const gaps = await skillCoverageCounts()
	return [
		...gaps.map(toAdminSkillCoverageRow),
		...waiting.map((row) => ({
			id: `queue-${row.name}`,
			...skillPackageFromKey(row.name),
			api: row.pullRequest ? `PR #${row.pullRequest}` : "Publication",
			reason: row.blocker ?? "Waiting for checks",
			digest: null,
			pr: row.pullRequest,
		})),
		// Give only the current revision a retirement action.
		...entries.map((row) => ({
			id: row.active ? row.id : `failed-${row.digest}`,
			...skillPackageFromKey(row.name),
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

// Link historical reports only to the same public package assignment.
export async function publicInspectionSkills(ids: string[]) {
	if (!ids.length) {
		return new Map<string, string>()
	}
	// Resolve current public identities together.
	const rows = await db
		.select({ id: topics.id, assignment: topics.packageSkill, key: packageSkills.name })
		.from(packageSkills)
		.innerJoin(topics, eq(topics.id, packageSkills.topicId))
		.where(and(inArray(topics.id, ids), eq(topics.visibility, "public")))
	return new Map(
		rows.flatMap((row) =>
			row.assignment && skillPackageKey(row.assignment) === row.key ? [[row.id, row.key] as const] : [],
		),
	)
}

// Skip archive pricing when the catalog is empty.
export async function hasInspectionSkills(): Promise<boolean> {
	const [published] = await db
		.select({ id: skillEntries.id })
		.from(skillEntries)
		.where(and(isNotNull(skillEntries.published), isNull(skillEntries.retiredAt)))
		.limit(1)
	return !!published
}

// Invalidate stored quotes after publication, reassignment or withdrawal.
export async function inspectionCatalogVersion() {
	// Return a single digest per preview poll even for a large public catalog.
	const [catalog] = await db
		.select({
			version: sql<string>`encode(sha256(convert_to(coalesce(string_agg(jsonb_build_array(
				${packageSkills.topicId}, ${packageSkills.generation}, ${skillPublications.confirmed},
				${skillEntries.published}, ${topics.packageSkill}
			)::text, ',' order by ${skillEntries.id}), ''), 'UTF8')), 'hex')`,
		})
		.from(packageSkills)
		// Match the publication filter used at dispatch.
		.innerJoin(topics, and(eq(packageSkills.topicId, topics.id), eq(topics.visibility, "public")))
		.innerJoin(skillPublications, eq(skillPublications.name, packageSkills.name))
		.innerJoin(skillEntries, eq(skillEntries.name, packageSkills.name))
		.innerJoin(skillEntryRevisions, publishedRevision)
		.where(provenEntry)
	return catalog?.version
}
