import type { SkillEntry } from "@carlnotes/contracts/packageSkills"
import { toTopicPath } from "@carlnotes/contracts/seo"
import { type DbTransaction, db } from "@carlnotes/db"
import { loadMissingSkillChangeCount } from "@carlnotes/db/adminSkills"
import { runWithJobLease } from "@carlnotes/db/jobLease"
import { packageSkills, skillEntries, skillEntryRevisions, skillPublications } from "@carlnotes/db/schema/packageSkills"
import { topics } from "@carlnotes/db/schema/topics"
import { clearVisitorTopicCaches } from "@carlnotes/db/topicFeedCaches"
import { appBaseUrl } from "@carlnotes/server/appUrl"
import { authorizeSkills, PublicationWait, skillPublisherConfigured } from "@carlnotes/server/skillGithub"
import { and, eq, isNull, lte, or, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { notifyIndexNow } from "../indexNow"
import { chooseSkillFolderEntries, type SkillFolderEntry } from "./chooseSkillFolderEntries"
import { repairWaitingSkillChecks } from "./extractSkillEntries"
import { publishSkillFolder, type SkillPublicationResult } from "./publishSkillFolder"
import { skillDigest } from "./renderSkillFiles"
import { repeatUnrunSkillChecks } from "./repeatUnrunSkillChecks"
import { saveSkillCheckResults } from "./saveSkillCheckResults"
import { isSkillGuideCurrent, readPublicRepositoryUrls } from "./skillGuideDiscovery"
import { skillSourceLocation, stablePackageVersions } from "./skillGuideSources"
import { readSkillPackage } from "./skillPackageReleases"
import { recheckSkillRange, reviseSkillRanges, type SkillRangeChange } from "./skillReleaseChecks"

import { excludeSkillReleaseFixes } from "./skillReleaseFixes"

type SkillPublication = typeof skillPublications.$inferSelect
type SkillAssignment = typeof packageSkills.$inferSelect
const millisecondsPerMinute = 60000
const minutesFromNow = (minutes: number) => new Date(Date.now() + minutes * millisecondsPerMinute)

// Load each change with the revision for its next check and with the one that a reader sees.
async function desiredSkillEntries(name: string): Promise<SkillFolderEntry[]> {
	const publicRevisions = alias(skillEntryRevisions, "public_revisions")
	// Leave out the changes that an admin retired.
	return db
		.select({ row: skillEntries, revision: skillEntryRevisions, publicRevision: publicRevisions })
		.from(skillEntries)
		.innerJoin(skillEntryRevisions, eq(skillEntryRevisions.digest, skillEntries.desired))
		.leftJoin(publicRevisions, eq(publicRevisions.digest, skillEntries.published))
		.where(and(eq(skillEntries.name, name), isNull(skillEntries.retiredAt)))
		.orderBy(skillEntries.id)
}

async function syncSkillFolder(
	job: SkillPublication,
	assignment: SkillAssignment,
	signal: AbortSignal,
	settings: unknown,
) {
	const { name } = job
	const { pins, entries, candidates } = await planSkillRechecks(name, assignment, signal)
	// End a run without any authentication when this folder has never been proposed.
	if (!entries.length && !job.confirmed && !job.pullRequest && !job.blocker) {
		await db
			.update(skillPublications)
			.set({ blocker: null, nextRun: minutesFromNow(1440) })
			.where(
				and(
					eq(skillPublications.name, name),
					sql`date_trunc('milliseconds',${skillPublications.updatedAt})=${job.updatedAt.toISOString()}::timestamptz`,
				),
			)
		return
	}
	// Capture the exact desired revisions before calling GitHub.
	const snapshot = await desiredSkillEntries(name)
	const missingChangeCount = await loadMissingSkillChangeCount(name)
	// Compare the release plan with every live desired digest.
	if (assignment.topicId && !sameSkillRevisions(candidates, snapshot)) {
		throw new PublicationWait("Entry changed during release check")
	}
	// Publish the passed changes first. Count each change that this folder leaves out as one that it does not cover.
	const folderEntries = chooseSkillFolderEntries(entries, snapshot)
	const omittedChangeCount = entries.length - folderEntries.length
	const hasUncheckedRevision =
		omittedChangeCount > 0 || folderEntries.some(({ row, revision }) => row.desired !== revision.digest)
	const beforeWrite = async (move?: { from: string | null; to: string }) => {
		signal.throwIfAborted()
		const [current] = await db
			.select({
				topicId: packageSkills.topicId,
				generation: packageSkills.generation,
				cursor: skillPublications.updatedAt,
			})
			.from(packageSkills)
			.innerJoin(skillPublications, eq(skillPublications.name, packageSkills.name))
			.where(eq(packageSkills.name, name))
		// Reject retirement or reassignment during a run.
		if (
			current?.generation !== assignment.generation ||
			current.topicId !== assignment.topicId ||
			current.cursor.getTime() !== job.updatedAt.getTime() ||
			skillDigest(await desiredSkillEntries(name)) !== skillDigest(snapshot)
		) {
			throw new PublicationWait("Package changed during publication")
		}
		// Checkpoint only a change to the managed ref.
		if (move) {
			await recordSkillBranchMove(job, assignment, access.id, move)
		}
	}
	// Authenticate only after finding work.
	const access = await authorizeSkills(settings, signal, job.repositoryId)
	const result = await publishSkillFolder(access, {
		topicId: assignment.topicId,
		name,
		entries: folderEntries.map(({ revision }) => revision.entry),
		missingChangeCount: missingChangeCount + omittedChangeCount,
		previousHead: job.head,
		confirmed: job.confirmed,
		invalidate: () => invalidateSkillFolder(job, assignment),
		beforeWrite,
	})
	await beforeWrite()
	// Reconcile once more before confirmation, including a concurrent coverage update.
	if ((await loadMissingSkillChangeCount(name)) !== missingChangeCount) {
		throw new PublicationWait("Coverage changed during publication")
	}
	// Check the same folder once more if nothing but a missing result holds it back.
	const { head, endedDigests } = await repeatUnrunSkillChecks(access, {
		name,
		result,
		folderEntries,
		pins,
		beforeWrite,
	})
	// Swap the confirmed projection and the reconciliation cursor atomically.
	const changed = await db.transaction(async (tx) => {
		await lockSkillPublication(tx, job, assignment)
		// Replace the old reader pointers only on confirmed changes.
		const confirmed = result.confirmed
		const withdrawn = !folderEntries.length && !result.pr
		const didChange = withdrawn || publishedHeadChanged(job.confirmed, confirmed)
		const regressed = result.checks?.results.some((row) => row.status === "failed")
		if (didChange) {
			await tx.update(skillEntries).set({ published: null }).where(eq(skillEntries.name, name))
		}
		// Start the next folder at once if an outcome changes it, or if a confirmed folder left a revision unchecked.
		const isFolderOutdated = await saveSkillCheckResults(tx, { result, folderEntries, pins, endedDigests })
		const hasNextFolder = isFolderOutdated || Boolean(confirmed && hasUncheckedRevision)
		// Keep pending and blocked work on the five-minute schedule.
		await tx
			.update(skillPublications)
			.set({
				base: result.base,
				head,
				repositoryId: access.id,
				pullRequest: result.pr,
				blocker: publicationBlocker(result),
				confirmed: withdrawn ? null : (confirmed ?? job.confirmed),
				nextRun: nextPublicationRun(result, hasNextFolder),
			})
			.where(eq(skillPublications.name, name))
		if ((!didChange && !regressed) || !assignment.topicId) {
			return
		}
		// Advance the public content date on a confirmed change.
		return updateSkillContentDate(tx, assignment.topicId)
	})
	// Refresh readers only after commit.
	await refreshSkillPage(changed)
}

// Recognize either outcome if a ref update or the following PR request loses its reply.
function publishedHeadChanged(previous: string | null, next: string | null | undefined) {
	return Boolean(next && previous !== next)
}

async function recordSkillBranchMove(
	job: SkillPublication,
	assignment: SkillAssignment,
	repositoryId: number,
	move: { from: string | null; to: string },
) {
	// Keep both known SHAs until reconciliation replaces them with the confirmed head.
	const head = move.from ? `${move.from}:${move.to}` : move.to
	const updatedAt = await db.transaction(async (tx) => {
		await lockSkillPublication(tx, job, assignment)
		const [saved] = await tx
			.update(skillPublications)
			.set({ head, repositoryId })
			.where(eq(skillPublications.name, job.name))
			.returning({ updatedAt: skillPublications.updatedAt })
		// Stop before a remote write when the cursor has disappeared.
		if (!saved) {
			throw new PublicationWait("Missing publication")
		}
		return saved.updatedAt
	})
	// Compare the final result against this checkpoint.
	job.updatedAt = updatedAt
}

async function invalidateSkillFolder(job: SkillPublication, assignment: SkillAssignment) {
	const changed = await db.transaction(async (tx) => {
		await lockSkillPublication(tx, job, assignment)
		await tx.update(skillEntries).set({ published: null }).where(eq(skillEntries.name, job.name))
		await tx
			.update(skillPublications)
			.set({ confirmed: null, blocker: "Waiting for proof of the changed default folder", nextRun: minutesFromNow(5) })
			.where(eq(skillPublications.name, job.name))
		// Keep the sitemap and caches in sync with immediate withdrawal.
		if (!assignment.topicId) {
			return
		}
		// Date the withdrawal in the same transaction.
		return updateSkillContentDate(tx, assignment.topicId)
	})
	// Refresh readers only after commit.
	await refreshSkillPage(changed)
}

async function updateSkillContentDate(tx: DbTransaction, topicId: string) {
	const [changed] = await tx
		.update(topics)
		.set({ skillContentChangedAt: new Date() })
		.where(eq(topics.id, topicId))
		.returning()
	return changed
}

async function refreshSkillPage(changed: typeof topics.$inferSelect | undefined) {
	// Invalidate shared page copies after committing the change.
	if (changed) {
		await clearVisitorTopicCaches({ topicId: changed.id, ownerId: changed.ownerId, visibility: changed.visibility })
		const base = appBaseUrl()
		if (base) {
			await notifyIndexNow([base + toTopicPath(changed)])
		}
	}
}

async function lockSkillPublication(tx: DbTransaction, job: SkillPublication, assignment: SkillAssignment) {
	const { name } = job
	// Match the editor's Topic-first lock order.
	if (assignment.topicId) {
		await tx.select({ id: topics.id }).from(topics).where(eq(topics.id, assignment.topicId)).for("update")
	}
	const [current] = await tx.select().from(packageSkills).where(eq(packageSkills.name, name)).for("update")
	if (current?.generation !== assignment.generation || current.topicId !== assignment.topicId) {
		throw new PublicationWait("Assignment changed")
	}
	// Reject a stale network response while holding the assignment lock.
	const [cursor] = await tx.select().from(skillPublications).where(eq(skillPublications.name, name)).for("update")
	if (cursor?.updatedAt.getTime() !== job.updatedAt.getTime()) {
		throw new PublicationWait("Publication changed during verification")
	}
}
// Compare all active revisions before accepting the proposed folder.
function sameSkillRevisions(entries: SkillEntry[], snapshot: SkillFolderEntry[]): boolean {
	const live = snapshot.filter(({ revision }) => !revision.failure)
	return (
		entries.length === live.length && entries.every((entry, index) => skillDigest(entry) === live[index]?.row.desired)
	)
}

async function planSkillRechecks(name: string, assignment: SkillAssignment, signal: AbortSignal) {
	const rows = assignment.topicId ? await desiredSkillEntries(name) : []
	const packageMetadata = rows.length ? await readSkillPackage(name, signal) : null
	// Ask GitHub for the public repository if the registry's record does not tie the page of an entry to the package.
	const shouldReadRepository =
		packageMetadata &&
		rows.some(({ revision }) => !revision.failure && !skillSourceLocation(packageMetadata, revision.entry.source))
	const repositoryUrls = shouldReadRepository ? await readPublicRepositoryUrls({ packageMetadata, signal }) : []
	const pins = packageMetadata ? stablePackageVersions(packageMetadata) : []
	const entries: SkillEntry[] = []
	const changes: SkillRangeChange[] = []
	let needsGuideReview = false
	// Skip failed proposals on the next head.
	for (const { revision } of rows) {
		if (revision.failure) {
			continue
		}
		// Verify the source against the current registry and repository.
		const sourceUrl = revision.entry.source
		if (!packageMetadata || !isSkillGuideCurrent({ packageMetadata, sourceUrl, repositoryUrls })) {
			needsGuideReview = true
			break
		}
		// Propose a changed endpoint without asking a model.
		const next = recheckSkillRange(revision.entry, pins)
		if (next) {
			changes.push({ entry: next, previousDigest: revision.digest, evidence: revision.evidence })
		}
		entries.push(next ?? revision.entry)
	}
	await saveSkillRechecks(changes, needsGuideReview)
	// Keep all digests in the concurrency check, even when a correction cannot be published.
	const upgrades = packageMetadata ? await excludeSkillReleaseFixes(packageMetadata, entries, signal) : []
	return { pins, entries: upgrades, candidates: entries }
}

async function saveSkillRechecks(changes: SkillRangeChange[], needsGuideReview: boolean): Promise<void> {
	// Commit earlier revisions before reporting a stale entry or guide.
	if (changes.length && !(await db.transaction((tx) => reviseSkillRanges(tx, changes)))) {
		throw new PublicationWait("Entry changed during release check")
	}
	if (needsGuideReview) {
		throw new PublicationWait("Review the package source after registry changes")
	}
}

function dueSkillPublications() {
	return db
		.select({ job: skillPublications, assignment: packageSkills })
		.from(skillPublications)
		.innerJoin(packageSkills, eq(packageSkills.name, skillPublications.name))
		.where(
			or(
				lte(skillPublications.nextRun, new Date()),
				and(
					isNull(packageSkills.topicId),
					sql`exists(select 1 from ${skillEntries} where ${skillEntries.name}=${packageSkills.name} and ${skillEntries.published} is not null)`,
				),
			),
		)
		.orderBy(skillPublications.nextRun)
		.limit(20)
}

/** Do no network work until a package is due. */
export async function publishSkills(settings: unknown, signal: AbortSignal) {
	let due = await dueSkillPublications()
	if (due.length && skillPublisherConfigured(settings) && (await repairWaitingSkillChecks(signal))) {
		// Refresh the publication cursor after a repair writes a new desired revision.
		due = await dueSkillPublications()
	}
	for (const { job, assignment } of due) {
		signal.throwIfAborted()
		await runWithJobLease({
			jobName: `skills-publish:${job.name}`,
			runTask: async (lease) => {
				try {
					await syncSkillFolder(job, assignment, AbortSignal.any([lease, signal]), settings)
				} catch (error) {
					// Report a fixed reason without exposing provider text.
					const blocker =
						error instanceof PublicationWait ? error.message : "Could not verify the Skill publisher or its inputs"
					await db
						.update(skillPublications)
						.set({ blocker, nextRun: minutesFromNow(5) })
						.where(
							and(
								eq(skillPublications.name, job.name),
								sql`date_trunc('milliseconds',${skillPublications.updatedAt})=${job.updatedAt.toISOString()}::timestamptz`,
							),
						)
				}
			},
		})
	}
	return due.length
}

function nextPublicationRun(result: SkillPublicationResult, hasNextFolder: boolean) {
	if (hasNextFolder) {
		return minutesFromNow(1)
	}
	return minutesFromNow(result.pr || publicationBlocker(result) ? 5 : 1440)
}

function publicationBlocker(result: SkillPublicationResult): string | null {
	return result.blocker ?? (result.checks?.results.some((row) => row.status === "unrun") ? "A check did not run" : null)
}
