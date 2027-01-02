// the Skills on the Admin page: the missing changes, the waiting publications, and the entries that can be retired
import type { AdminSkillRow } from "@carlnotes/contracts/admin"
import { skillPackageFromKey } from "@carlnotes/contracts/packageSkills"
import { toCountLabel } from "@carlnotes/contracts/text"
import { and, desc, eq, exists, gt, inArray, isNotNull, isNull, not, or, type SQL, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { db } from "./index"
import { currentSkillAssignmentFilter } from "./packageSkills"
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

// returns the filter for the jobs whose changes count
// these are the newest guide job that ended and the jobs of later Scans, or every job until the first guide job ends
function countedSkillJobFilter(): SQL | undefined {
	const guideJobs = alias(skillExtractions, "ended_guide_jobs")
	const endedGuideJobFilter = and(
		eq(guideJobs.name, skillExtractions.name),
		eq(guideJobs.generation, skillExtractions.generation),
		eq(guideJobs.topicId, skillExtractions.topicId),
		isNull(guideJobs.scanId),
		isNotNull(guideJobs.doneAt),
	)
	const hasEndedGuideJob = (guideJobFilter?: SQL): SQL =>
		exists(db.select({ id: guideJobs.id }).from(guideJobs).where(and(endedGuideJobFilter, guideJobFilter)))
	return and(
		not(hasEndedGuideJob(gt(guideJobs.createdAt, skillExtractions.createdAt))),
		or(isNotNull(skillExtractions.scanId), isNotNull(skillExtractions.doneAt), not(hasEndedGuideJob())),
	)
}

// counts the missing changes of each package by the state of their latest attempt
// biome-ignore lint/nursery/useExplicitReturnType: the query builder owns its generated result type
function loadSkillCoverageCounts(packageKey?: string) {
	const guideUrl = sql<string>`${skillExtractionCalls.source}->>'url'`
	const guideVersion = sql<string>`${skillExtractionCalls.source}->>'version'`
	const coverageLineKeyColumns = [skillExtractions.name, guideUrl, guideVersion, skillCoverageLines.line]
	// Resolve the latest outcome for each source line in the current assignment.
	const latestCoverageOutcomes = db
		.selectDistinctOn(coverageLineKeyColumns, {
			name: skillExtractions.name,
			state: skillCoverageLines.state,
			digest: skillCoverageLines.digest,
		})
		.from(skillCoverageLines)
		.innerJoin(skillExtractions, eq(skillExtractions.id, skillCoverageLines.extractionId))
		.innerJoin(skillExtractionCalls, eq(skillExtractionCalls.id, skillCoverageLines.sourceId))
		// Ignore superseded package assignments.
		.innerJoin(packageSkills, currentSkillAssignmentFilter)
		.where(and(countedSkillJobFilter(), packageKey ? eq(skillExtractions.name, packageKey) : undefined))
		// Break ties consistently across repeat reads.
		.orderBy(...coverageLineKeyColumns, desc(skillCoverageLines.createdAt), desc(skillCoverageLines.id))
		.as("latest_skill_outcomes")
	// Select the newest attempt before filtering, so a later proof cancels an old gap.
	return db
		.select({
			name: latestCoverageOutcomes.name,
			state: latestCoverageOutcomes.state,
			changeCount: sql<number>`count(*)::integer`,
		})
		.from(latestCoverageOutcomes)
		.where(
			or(
				inArray(latestCoverageOutcomes.state, ["gap", "disproved", "refused", "notTestable"]),
				// Keep a distinct line displaced by a second example for the same API in the total.
				and(eq(latestCoverageOutcomes.state, "superseded"), isNotNull(latestCoverageOutcomes.digest)),
			),
		)
		.groupBy(latestCoverageOutcomes.name, latestCoverageOutcomes.state)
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
	const outcomeLabels: Record<string, string> = {
		refused: "Refused",
		disproved: "Disproved",
		notTestable: "Not testable",
		superseded: "Superseded",
	}
	return {
		id: `gaps-${coverageCount.name}-${coverageCount.state}`,
		...skillPackageFromKey(coverageCount.name),
		api: outcomeLabels[coverageCount.state] ?? "Coverage gaps",
		reason: toCountLabel(coverageCount.changeCount, "change"),
		digest: null,
		pr: null,
	}
}

/**
 * Returns the Admin rows of the missing changes, the waiting publications, and the entries that aren't retired.
 */
export async function loadAdminSkills(): Promise<AdminSkillRow[]> {
	const skillEntryRows = await db
		.select({
			id: skillEntries.id,
			name: skillEntries.name,
			api: skillEntries.api,
			digest: skillEntryRevisions.digest,
			isCurrentRevision: sql<boolean>`${skillEntryRevisions.digest}=coalesce(${skillEntries.desired},${skillEntries.published})`,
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
	const waitingPublications = await db
		.select()
		.from(skillPublications)
		.where(or(isNotNull(skillPublications.pullRequest), isNotNull(skillPublications.blocker)))
	// Group current outcomes for Admin, including disproved claims.
	const skillCoverageCounts = await loadSkillCoverageCounts()
	return [
		...skillCoverageCounts.map(toAdminSkillCoverageRow),
		...waitingPublications.map((waitingPublication) => ({
			id: `queue-${waitingPublication.name}`,
			...skillPackageFromKey(waitingPublication.name),
			api: waitingPublication.pullRequest ? `PR #${waitingPublication.pullRequest}` : "Publication",
			reason: waitingPublication.blocker ?? "Waiting for checks",
			digest: null,
			pr: waitingPublication.pullRequest,
		})),
		// Give only the current revision a retirement action.
		...skillEntryRows.map((skillEntryRow) => ({
			id: skillEntryRow.isCurrentRevision ? skillEntryRow.id : `failed-${skillEntryRow.digest}`,
			...skillPackageFromKey(skillEntryRow.name),
			api: skillEntryRow.api,
			reason: skillEntryRow.failure ?? "",
			digest: skillEntryRow.isCurrentRevision ? skillEntryRow.digest : null,
			pr: null,
		})),
	]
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
