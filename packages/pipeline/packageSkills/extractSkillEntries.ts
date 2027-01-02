import { type PublishedSkill, skillPackageKey } from "@carlnotes/contracts/packageSkills"
import { db } from "@carlnotes/db"
import { runWithJobLease } from "@carlnotes/db/jobLease"
import { currentSkillAssignmentFilter, loadPublishedSkill } from "@carlnotes/db/packageSkills"
import { hasUnconvertedPersonalSources } from "@carlnotes/db/personalSourcesAuthority"
import {
	packageSkills,
	skillCoverageLines,
	skillExtractionCalls,
	skillExtractions,
	skillPublications,
} from "@carlnotes/db/schema/packageSkills"
import { scans } from "@carlnotes/db/schema/scans"
import { topics } from "@carlnotes/db/schema/topics"
import { and, eq, exists, getTableColumns, inArray, isNull, or, type SQL, sql } from "drizzle-orm"
import { forgetSkillEvidence, loadSkillEvidence } from "./loadSkillEvidence"
import { toGuidePassText } from "./proposeSkillEntries"
import { currentSkillJobFilter, reviewPreviousSkills } from "./refreshSkillGuides"
import { skillDigest } from "./renderSkillFiles"
import {
	isSkillExtractionPaused,
	nextGuideFocus,
	readSkillReceipts,
	requestSkillEntries,
	SkillReadDeadlineReached,
} from "./skillGuideAttempts"
import { focusOnUncoveredChanges, publishedChangesInSection, skillGuideReads } from "./skillGuideReads"
import type { SkillEvidence } from "./skillGuideSources"
import { isUnrunCheckRepair, releaseRefusedSkillHold, type SkillExtraction } from "./skillWriterReceipts"

// The gap that a job saves before its guides are collected a second time, so that no third time follows.
const SECOND_COLLECTION_GAP = "Guides collected a second time"

/** Keep the Scan and the guide backfill on separate receipts. */
export async function queueSkillScan(scanId: string, topicId: string, name: string) {
	const [assignment] = await db
		.select()
		.from(packageSkills)
		.where(and(eq(packageSkills.name, name), eq(packageSkills.topicId, topicId)))
	if (!assignment) {
		return
	}
	// Deduplicate child starts by Scan ID.
	const id = `scan:${scanId}`
	await db
		.insert(skillExtractions)
		.values({ id, topicId, name, generation: assignment.generation, scanId, budget: 0.75 })
		.onConflictDoNothing()
	return id
}

/** Match receipts to immutable excerpts even when upstream pages move. */
export function selectUnpaidSkillSections(
	jobId: string,
	selected: SkillEvidence[],
	receipts: { id: string; cost: number | null }[],
) {
	if (receipts.some((row) => row.cost === null)) {
		return null
	}
	// Skip settled sections and repeated URLs within this response.
	const used = new Set(receipts.map((row) => row.id))
	return selected.flatMap((source) => {
		const id = `${jobId}:${skillDigest([skillPackageKey({ registry: source.registry ?? "npm", name: source.name }), source.url, source.text])}`
		if (used.has(id)) {
			return []
		}
		// Retain only the first occurrence.
		used.add(id)
		return [{ id, source }]
	})
}
// Give each rejected entry one validation repair and each failed proof one check repair.
async function repairSkillLines(job: SkillExtraction, ownerId: string, signal: AbortSignal, checks: boolean) {
	if (checks) {
		await repairSkillStage(job, ownerId, signal, "repair")
	}
	await repairSkillStage(job, ownerId, signal, "validation")
}

async function repairSkillStage(
	job: SkillExtraction,
	ownerId: string,
	signal: AbortSignal,
	state: "validation" | "repair",
) {
	// Fix the stage order once, even if a successful repair leaves a line pending.
	const pending = await db
		.select({ id: skillCoverageLines.id })
		.from(skillCoverageLines)
		.where(and(eq(skillCoverageLines.extractionId, job.id), eq(skillCoverageLines.state, state)))
		.orderBy(skillCoverageLines.createdAt, skillCoverageLines.id)
	// Track only IDs of lines with no further attempt.
	const refusedIds: string[] = []
	const unrunIds: string[] = []
	try {
		for (const { id } of pending) {
			// Recheck each line and load its source only when the stage still has a repair.
			const pendingLine = await loadRepairLine(id, state)
			if (!pendingLine) {
				continue
			}
			// Let a request keep its own settlement.
			const { line, source } = pendingLine
			if (source && (await requestSkillEntries(job, ownerId, signal, source, `${id}:${state}`, line))) {
				continue
			}
			// Keep the special state and prior reason when a check never ran.
			refusedIds.push(id)
			if (isUnrunCheckRepair(line)) {
				unrunIds.push(id)
			}
		}
	} finally {
		// Settle earlier refusals even when a later request reached its deadline.
		if (refusedIds.length) {
			await refuseSkillRepairs(job.name, state, refusedIds, unrunIds)
		}
	}
}

async function loadRepairLine(id: string, state: "validation" | "repair") {
	const used = state === "validation" ? skillCoverageLines.validationUsed : skillCoverageLines.checkUsed
	const [pending] = await db
		.select({
			line: skillCoverageLines,
			source: sql`case when not ${used} then ${skillExtractionCalls.source} end`.mapWith(skillExtractionCalls.source),
		})
		.from(skillCoverageLines)
		.innerJoin(skillExtractionCalls, eq(skillExtractionCalls.id, skillCoverageLines.sourceId))
		// Skip a line that another writer has already settled.
		.where(and(eq(skillCoverageLines.id, id), eq(skillCoverageLines.state, state)))
	return pending
}

async function refuseSkillRepairs(
	name: string,
	state: "validation" | "repair",
	refusedIds: string[],
	unrunIds: string[],
) {
	// Preserve the previous reason when a check had no observations.
	const reason = "No further repair available"
	const unrun = sql`${skillCoverageLines.id}=any(${sql.param(unrunIds)}::text[])`
	await db.transaction(async (transaction) => {
		// Refuse only the lines still waiting for this repair.
		await transaction
			.update(skillCoverageLines)
			.set({
				state: sql`case when ${unrun} then 'notTestable' else 'refused' end`,
				reason: sql`case when ${unrun} then ${reason} || '. ' || coalesce(${skillCoverageLines.reason},'null') else ${reason} end`,
			})
			.where(
				and(sql`${skillCoverageLines.id}=any(${sql.param(refusedIds)}::text[])`, eq(skillCoverageLines.state, state)),
			)
		// Refresh the publication once per stage, including when a later request throws.
		await transaction.update(skillPublications).set({ nextRun: new Date() }).where(eq(skillPublications.name, name))
	})
}

async function readGuidePass({
	job,
	ownerId,
	signal,
	passNumber,
	published,
	receipts,
	evidence,
}: {
	job: SkillExtraction
	ownerId: string
	signal: AbortSignal
	passNumber: 1 | 2 | 3
	published: PublishedSkill["entries"]
	receipts: Awaited<ReturnType<typeof readSkillReceipts>>
	evidence: { id: string; source: SkillEvidence }[]
}) {
	for (const { source, id } of evidence) {
		const passText = toGuidePassText(source.text, passNumber)
		if (!passText) {
			continue
		}
		// Keep the original receipt key independent of changing answers and retries.
		const stage = passNumber === 1 ? id : `${id}:read:${passNumber}`
		if (receipts.some((r) => r.id === stage && r.cost !== null && !r.incomplete)) {
			continue
		}
		// Revisit only gaps supported by this exact excerpt.
		const excerpt = { ...source, text: passText }
		const previous = publishedChangesInSection(excerpt, published)
		const focus =
			passNumber === 1
				? focusOnUncoveredChanges(previous)
				: await nextGuideFocus(excerpt, id, passNumber, receipts, previous)
		// Skip a completed follow-up without touching the original hold.
		if (passNumber !== 1 && !focus) {
			continue
		}
		if (!(await requestSkillEntries(job, ownerId, signal, source, stage, undefined, focus))) {
			return false
		}
		// Give refused prose its own turn before the next excerpt.
		await repairSkillLines(job, ownerId, signal, false)
	}
	return true
}

// Resume unfinished repairs before reading another section. Return whether the job is still open for another run.
async function dispatchSkillExtraction(job: SkillExtraction, ownerId: string, signal: AbortSignal): Promise<boolean> {
	await repairSkillLines(job, ownerId, signal, false)
	if (await isSkillExtractionPaused(job, ownerId)) {
		return false
	}
	// Recheck historical rules once before dispatching the first read of a new version.
	if (!job.scanId && job.cursor === 0) {
		await reviewPreviousSkills(job.name, job.id)
		await repairSkillLines(job, ownerId, signal, false)
	}
	// Discover eligible excerpts before reserving any new call.
	const { guideSections, evidenceGaps } = await loadSkillEvidence(job, signal)
	const evidence = selectUnpaidSkillSections(job.id, guideSections, []) ?? []
	const guideGaps = evidence.length ? evidenceGaps : [...evidenceGaps, "No verified public release guide"]
	job.gaps = [...new Set([...job.gaps, ...guideGaps])]
	// Give every section a first read before paying for a second or third pass.
	// Use the same confirmed revision as the public Topic and Inspection readers.
	const published = job.scanId ? [] : ((await loadPublishedSkill(job.topicId, job.name))?.entries ?? [])
	for (const passNumber of skillGuideReads) {
		const receipts = await readSkillReceipts(job.id)
		const isPassComplete = await readGuidePass({ job, ownerId, signal, passNumber, published, receipts, evidence })
		if (!isPassComplete) {
			// Leave paused work pending without closing the job.
			if (await isSkillExtractionPaused(job, ownerId)) {
				return false
			}
			// Record the first section that could not be funded.
			job.gaps.push(`No remaining allowance at section ${job.cursor}`)
			break
		}
	}
	// Collect the guides once more in another run if one could not be read, before the job ends without it.
	forgetSkillEvidence(job.id)
	if (evidenceGaps.length && !job.gaps.includes(SECOND_COLLECTION_GAP)) {
		// Leave it to the second collection to name the guides that are still missing.
		const sectionGaps = job.gaps.filter((gap) => !guideGaps.includes(gap))
		await db
			.update(skillExtractions)
			.set({ gaps: [...sectionGaps, SECOND_COLLECTION_GAP] })
			.where(eq(skillExtractions.id, job.id))
		return true
	}
	// Leave the job open if its package left the Topic during the run, so that the next Topic's run finishes it.
	const closedSkillJobs = await db
		.update(skillExtractions)
		.set({ doneAt: new Date(), gaps: [...new Set(job.gaps)] })
		.where(
			and(
				eq(skillExtractions.id, job.id),
				eq(skillExtractions.generation, job.generation),
				exists(db.select().from(packageSkills).where(currentSkillAssignmentFilter)),
			),
		)
		.returning({ id: skillExtractions.id })
	return !closedSkillJobs.length
}

export async function repairWaitingSkillChecks(signal: AbortSignal) {
	const pending = await db
		.selectDistinct({ id: skillExtractions.id })
		.from(skillCoverageLines)
		.innerJoin(skillExtractions, eq(skillExtractions.id, skillCoverageLines.extractionId))
		.innerJoin(packageSkills, currentSkillAssignmentFilter)
		// Skip repairs from an earlier writer version.
		.where(
			and(
				await currentSkillJobFilter(),
				inArray(skillCoverageLines.state, ["repair", "validation"]),
				sql`${skillExtractions.doneAt} is not null`,
			),
		)
		.limit(10)
	for (const row of pending) {
		await extractSkillEntries({ skillExtractionId: row.id, signal, isCheckRepair: true })
	}
	return pending.length
}

/**
 * Loads the jobs that match a filter and may run: the ones of the public Topics whose package is still theirs. Returns
 * them oldest first, each with its Topic's owner.
 */
export function loadAssignedSkillJobs(skillJobFilter: SQL | undefined) {
	// Count a job's Scan only if it succeeded and belongs to the Topic's owner, who pays for the job.
	const isCurrentSkillScan = exists(
		db
			.select({ id: scans.id })
			.from(scans)
			.where(
				and(
					eq(scans.id, skillExtractions.scanId),
					eq(scans.topicId, skillExtractions.topicId),
					eq(scans.ownerId, topics.ownerId),
					eq(scans.status, "succeeded"),
					isNull(scans.stoppedAt),
				),
			),
	)
	// Take the Topic's own id, which is never null.
	const skillJobColumns = { ...getTableColumns(skillExtractions), topicId: topics.id }
	return (
		db
			.select({ skillJob: skillJobColumns, ownerId: topics.ownerId })
			.from(skillExtractions)
			.innerJoin(packageSkills, currentSkillAssignmentFilter)
			.innerJoin(topics, eq(topics.id, skillExtractions.topicId))
			// Leave out a private Topic whatever the filter matches.
			.where(
				and(eq(topics.visibility, "public"), or(isNull(skillExtractions.scanId), isCurrentSkillScan), skillJobFilter),
			)
			.orderBy(skillExtractions.createdAt)
	)
}

// one run of a job: the job, the signal that ends the run, whether the run only repairs failed checks, the time after
// which it starts no request, and a signal that stops new requests but lets the running one end
type ExtractSkillEntriesOptions = {
	skillExtractionId: string
	signal: AbortSignal
	isCheckRepair?: boolean
	startRequestsBeforeMs?: number
	stopSignal?: AbortSignal
}

/**
 * Runs a job until it ends or its time for new requests is over, after checking the stored Scan and audience again.
 * Returns whether the job needs another run, or null if another run holds the job's lease. A run that could not read
 * one section in its time throws an error.
 */
export function extractSkillEntries({
	skillExtractionId,
	signal,
	isCheckRepair = false,
	startRequestsBeforeMs,
	stopSignal,
}: ExtractSkillEntriesOptions): Promise<boolean | null> {
	return runWithJobLease({
		jobName: `skill-extraction:${skillExtractionId}`,
		runTask: async (lease) => {
			const runnableSkillJob = await loadRunnableSkillJob({ skillExtractionId, isCheckRepair })
			if (!runnableSkillJob) {
				return false
			}
			// Read the stop signal before each request, so that a stopping worker starts no other one.
			const { skillJob, ownerId } = runnableSkillJob
			const job: SkillExtraction = {
				...skillJob,
				get startRequestsBeforeMs() {
					return stopSignal?.aborted ? 0 : startRequestsBeforeMs
				},
			}
			const deadline = AbortSignal.any([signal, lease])
			try {
				// Keep proof repairs independent of new section discovery.
				if (isCheckRepair) {
					await repairSkillLines(job, ownerId, deadline, true)
					return false
				}
				return await dispatchSkillExtraction(job, ownerId, deadline)
			} catch (error) {
				// Go on in another run only if this one read a section, so that a job without progress backs off.
				if (error instanceof SkillReadDeadlineReached && job.spent > skillJob.spent) {
					return true
				}
				await releaseRefusedSkillHold(job.id, error)
				throw error
			}
		},
	})
}

// A job, and whether its run only repairs failed checks.
type LoadRunnableSkillJobOptions = { skillExtractionId: string; isCheckRepair: boolean }

// Load a job that may run now: an unfinished one, or any one for the repair of its checks.
async function loadRunnableSkillJob({ skillExtractionId, isCheckRepair }: LoadRunnableSkillJobOptions) {
	// Refuse an obsolete guide job even if another worker scheduled it before deployment.
	const [assignedSkillJob] = await loadAssignedSkillJobs(
		and(
			eq(skillExtractions.id, skillExtractionId),
			await currentSkillJobFilter(),
			isCheckRepair ? undefined : isNull(skillExtractions.doneAt),
		),
	)
	if (!assignedSkillJob || (await hasUnconvertedPersonalSources(assignedSkillJob.skillJob.topicId))) {
		return
	}
	return assignedSkillJob
}
