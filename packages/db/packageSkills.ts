import { toChunks } from "@carlnotes/contracts/arrays"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import {
	type PublishedSkill,
	publishedSkill,
	type SkillEntry,
	skillPackageKey,
} from "@carlnotes/contracts/packageSkills"
import { and, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm"
import { db } from "./index"
import {
	packageSkills,
	skillCatalogVersion,
	skillEntries,
	skillEntryRevisions,
	skillExtractions,
	skillPublications,
} from "./schema/packageSkills"
import { topics } from "./schema/topics"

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

const SKILL_PAGE_SIZE = 100

/**
 * Return only entries observed on the current assignment's confirmed tree.
 */
async function publishedRevisions(
	names: string[],
	topicId?: string,
	inspection?: { kind: InspectionKind; afterId?: string },
) {
	const query = db
		.select({
			assignment: topics.packageSkill,
			entry: skillEntryRevisions.entry,
			commit: skillPublications.confirmed,
			slug: packageSkills.slug,
			key: packageSkills.name,
			topicId: packageSkills.topicId,
			revision: skillEntryRevisions.digest,
			createdAt: skillEntryRevisions.createdAt,
			entryId: skillEntries.id,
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
				inspection
					? sql`${skillEntryRevisions.entry}->'kinds' @> ${JSON.stringify([inspection.kind])}::jsonb`
					: undefined,
				inspection?.afterId ? gt(skillEntries.id, inspection.afterId) : undefined,
			),
		)
		.orderBy(skillEntries.id)
	return inspection ? query.limit(SKILL_PAGE_SIZE) : query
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

// Page by the stored entry ID before filtering out stale assignments.
export async function* loadInspectionEntries(
	names: string[],
	kind: InspectionKind,
): AsyncGenerator<PublishedInspectionEntry> {
	for (const batch of toChunks(names, SKILL_PAGE_SIZE)) {
		let afterId: string | undefined
		while (true) {
			const rows = await publishedRevisions(batch, undefined, { kind, afterId })
			yield* inspectionEntries(rows)
			// Advance past rejected entries as well as accepted ones.
			if (rows.length < SKILL_PAGE_SIZE) {
				break
			}
			afterId = rows.at(-1)?.entryId
		}
	}
}

function inspectionEntries(rows: Awaited<ReturnType<typeof publishedRevisions>>): PublishedInspectionEntry[] {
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
	// Use the live aggregate only if the singleton is missing.
	const storedVersion = db
		.select({ version: skillCatalogVersion.version })
		.from(skillCatalogVersion)
		.where(eq(skillCatalogVersion.singleton, true))
	const {
		rows: [catalog],
	} = await db.execute<{ version: string }>(
		sql`select coalesce((${storedVersion}),compute_skill_catalog_version()) as version`,
	)
	return catalog?.version
}
