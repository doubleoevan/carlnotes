// the Skills on the Admin page: the missing changes, the waiting publications, and the entries that can be retired

import type { AdminSkillCursor, AdminSkillRow } from "@carlnotes/contracts/admin"
import { skillPackageFromKey } from "@carlnotes/contracts/packageSkills"
import type { TableQuery } from "@carlnotes/contracts/pagination"
import { toCountLabel } from "@carlnotes/contracts/text"
import { and, eq, isNull, sql } from "drizzle-orm"
import { db } from "./index"
import {
	packageSkills,
	type skillCoverageLines,
	skillEntries,
	skillEntryRevisions,
	skillPublications,
} from "./schema/packageSkills"
import { topics } from "./schema/topics"
import { clearVisitorTopicCaches } from "./topicFeedCaches"

// Read the same guide and Scan outcomes that populate the paged Admin table.
function loadSkillCoverageCounts(packageKey: string) {
	return db
		.select({ state: sql<string>`state`, changeCount: sql<number>`amount` })
		.from(sql`skill_coverage_counts(${packageKey})`)
}

/**
 * Returns the number of changes that a package's Skill still misses, without the disproved changes.
 */
export async function loadMissingSkillChangeCount(packageKey: string): Promise<number> {
	const skillCoverageCounts = await loadSkillCoverageCounts(packageKey)
	return skillCoverageCounts.reduce(
		(missingChangeCount, coverageCount) =>
			missingChangeCount + (coverageCount.state === "disproved" ? 0 : coverageCount.changeCount),
		0,
	)
}

/**
 * Returns the Admin row of one package's changes with the same outcome.
 */
export function toAdminSkillCoverageRow(coverageCount: {
	name: string
	state: typeof skillCoverageLines.$inferSelect.state
	changeCount: number
}): AdminSkillRow {
	return {
		id: `gaps-${coverageCount.name}-${coverageCount.state}`,
		...skillPackageFromKey(coverageCount.name),
		api: coverageLabels[coverageCount.state] ?? "Coverage gaps",
		reason: toCountLabel(coverageCount.changeCount, "change"),
		digest: null,
		pr: null,
	}
}

const coverageLabels: Record<string, string> = {
	refused: "Refused",
	disproved: "Disproved",
	notTestable: "Not testable",
	superseded: "Superseded",
}

// Give each source the same sortable columns before applying a single limit to their union.
function adminSkillRows() {
	// Format a coverage group after picking the latest outcome for each line.
	const labels = sql.join(
		Object.entries(coverageLabels).map(([state, label]) => sql`when ${state} then ${label}`),
		sql` `,
	)
	const gaps = sql`select name, 0 as source, state as identity, '' as revision,
		case state ${labels} else 'Coverage gaps' end as api,
		amount::text || case when amount=1 then ' change' else ' changes' end as reason,
		null::integer as pr, null::text as digest
		from (
      select ${packageSkills.name}, state, value::int as amount
      from ${packageSkills} cross join lateral jsonb_each_text(${packageSkills.coverageCounts}) as counts(state,value)
      where ${packageSkills.coverageGeneration}=${packageSkills.generation}
        and ${packageSkills.coverageTopicId}=${packageSkills.topicId}
    ) as coverage`

	// Keep blockers without a pull request and avoid reading publication bookkeeping.
	const waiting = sql`select ${skillPublications.name},1,'','',
		coalesce('PR #' || ${skillPublications.pullRequest}::text,'Publication'),
		coalesce(${skillPublications.blocker},'Waiting for checks'),${skillPublications.pullRequest},null
		from ${skillPublications} where ${skillPublications.pullRequest} is not null or ${skillPublications.blocker} is not null`

	// Return a retirement digest for the current revision alone.
	const active = sql`${skillEntryRevisions.digest}=coalesce(${skillEntries.desired},${skillEntries.published})`
	const entries = sql`select ${skillEntries.name},2,${skillEntries.id},${skillEntryRevisions.digest},${skillEntries.api},
		coalesce(${skillEntryRevisions.failure},''),null,case when ${active} then ${skillEntryRevisions.digest} end
		from ${skillEntries} inner join ${skillEntryRevisions} on ${skillEntryRevisions.entryId}=${skillEntries.id}
		where ${skillEntries.retiredAt} is null and (${skillEntryRevisions.failure} is not null or ${active})`
	return sql`${gaps} union all ${waiting} union all ${entries}`
}

// Preserve the identifiers that the admin table and its retirement action use.
function adminSkillId(row: AdminSkillCursor & { name: string; digest: string | null }): string {
	if (row.source === 0) {
		return `gaps-${row.name}-${row.id}`
	}
	// Identify a publication independently of any of its entries.
	if (row.source === 1) {
		return `queue-${row.name}`
	}
	return row.digest ? row.id : `failed-${row.revision}`
}

/** Read one bounded page across all three sources, with the total for the table controls. */
export async function loadAdminSkills({
	cursor,
	page = 0,
	pageSize = 50,
	sortKey,
	descending,
}: TableQuery & { cursor?: AdminSkillCursor } = {}): Promise<{
	skillRows: AdminSkillRow[]
	skillRowCount: number
	nextSkillCursor: AdminSkillCursor | null
}> {
	// Compare the package label that the table displays including the implicit npm registry.
	const size = Math.min(50, pageSize)
	const column = sortKey === "entry" ? sql`api` : sortKey === "status" ? sql`reason` : sql`label`
	const direction = descending ? sql`desc` : sql`asc`
	const keyset = cursor
		? sql`(lower(label collate "und-x-icu"),source,identity,revision) >
		(lower(${cursor.label}::text collate "und-x-icu"),${cursor.source},${cursor.id},${cursor.revision})`
		: undefined

	// Limit the combined result inside Postgres, before transferring any rows.
	const rows = await db
		.select({
			name: sql<string>`name`,
			label: sql<string>`label`,
			source: sql<number>`source`,
			id: sql<string>`identity`,
			revision: sql<string>`revision`,
			api: sql<string>`api`,
			reason: sql<string>`reason`,
			pr: sql<number | null>`pr`,
			digest: sql<string | null>`digest`,
			total: sql<number>`total`,
		})
		.from(sql`(select *, case when position(':' in name)=0 then 'npm:'||name else name end as label,
		count(*) over ()::int as total from (${adminSkillRows()}) as skills) as admin_skills`)
		.where(keyset)
		.orderBy(sql`lower(${column} collate "und-x-icu") ${direction},source,identity,revision`)
		.limit(size + 1)
		.offset(page * size)

	// Omit the lookahead and keep failed revisions read-only.
	const shown = rows.slice(0, size)
	const skillRows = shown.map((row) => ({
		id: adminSkillId(row),
		...skillPackageFromKey(row.name),
		api: row.api,
		reason: row.reason,
		pr: row.pr,
		digest: row.digest,
	}))
	// A cursor or offset past the end leaves no window count to read.
	const skillRowCount = rows[0]?.total ?? (cursor || page > 0 ? await countAdminSkills() : 0)
	const lastSkill = shown.at(-1)
	const nextSkillCursor =
		lastSkill && rows.length > size && !descending && (sortKey === undefined || sortKey === "package")
			? { label: lastSkill.label, source: lastSkill.source, id: lastSkill.id, revision: lastSkill.revision }
			: null
	return { skillRows, skillRowCount, nextSkillCursor }
}

async function countAdminSkills(): Promise<number> {
	const [skillCount] = await db.select({ total: sql<number>`count(*)::int` }).from(sql`(${adminSkillRows()}) as skills`)
	return skillCount?.total ?? 0
}

/**
 * Retires an entry and schedules its package's publication. Returns false if the entry has changed in the meantime.
 */
export async function retireSkillEntry(id: string, revisionDigest: string): Promise<boolean> {
	const retireEntryResult = await db.transaction(async (transaction) => {
		const [retiredEntry] = await transaction
			.update(skillEntries)
			.set({ retiredAt: new Date(), desired: null, published: null })
			.where(
				and(
					eq(skillEntries.id, id),
					isNull(skillEntries.retiredAt),
					sql`coalesce(${skillEntries.desired},${skillEntries.published})=${revisionDigest}`,
				),
			)
			.returning()
		if (!retiredEntry) {
			return false
		}
		// Wake the publisher even if the package no longer has a Topic.
		await transaction
			.insert(skillPublications)
			.values({ name: retiredEntry.name })
			.onConflictDoUpdate({ target: skillPublications.name, set: { nextRun: new Date() } })
		const [packageSkillRow] = await transaction
			.select()
			.from(packageSkills)
			.where(eq(packageSkills.name, retiredEntry.name))
		// Invalidate only a Topic still assigned to the package.
		if (!packageSkillRow?.topicId) {
			return true
		}
		// Update the sitemap date before releasing the lock.
		const [topic] = await transaction
			.update(topics)
			.set({ skillContentChangedAt: new Date() })
			.where(eq(topics.id, packageSkillRow.topicId))
			.returning()
		return topic ?? true
	})
	// Drop old visitor pages after the transaction commits.
	if (typeof retireEntryResult === "object") {
		await clearVisitorTopicCaches({
			topicId: retireEntryResult.id,
			ownerId: retireEntryResult.ownerId,
			visibility: retireEntryResult.visibility,
		})
	}
	return Boolean(retireEntryResult)
}
